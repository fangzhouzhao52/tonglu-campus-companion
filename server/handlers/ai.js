/**
 * AI 能力：一句话成卡、一句话找卡（需求↔在架卡配对）、推荐理由解读、发布草稿补全。
 * 统一走 OpenAI 兼容的 chat/completions 接口（DeepSeek、通义兼容模式等均可）。
 *
 * 诚实边界：
 * - AI 只做两件事：把一句话变成卡（成卡/补全），把需求对到卡并解释（配对/推荐理由）。
 *   资格筛选、排序、同路指数、信用与风控全部由可解释规则决定，模型不参与。
 * - 只有配置了 AI_API_KEY 才会真的调用大模型；未配置/调用失败一律返回 source:'unavailable'，
 *   回退本地规则结果并如实标注，绝不把规则冒充成 AI。
 * - 只向模型发送脱敏后的卡片字段，不发送手机号、token、会话私信。
 */
import crypto from 'node:crypto';
import { ApiError, charLength } from '../http.js';
import * as store from '../store.js';
import { authenticate } from '../auth.js';
import { CREDIT_BASE, parseStartAt } from '../credit-rules.js';
import { ERRAND_CATEGORY, creditRecord, creditTierOf, rewardAmount } from './credit.js';

const CATEGORIES = ['学习成长', '运动游戏', '兼职协作', '安静陪伴', '办事同行', '跑腿互助'];
const CATEGORY_MODE = {
  学习成长: '一起学',
  运动游戏: '一起动',
  兼职协作: '一起干',
  安静陪伴: '一起待着',
  办事同行: '一起办',
  跑腿互助: '帮个忙',
};
const TIMEOUT_MS = 12000;
const REASON_CACHE_TTL_MS = 10 * 60 * 1000;
const reasonCache = new Map();
const matchCache = new Map();
/** 给模型的候选上限：先由规则按同路指数预排序，只把最靠前的这些卡交给 AI 做语义筛选。 */
const MATCH_CANDIDATE_LIMIT = 12;

function pad(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function cleanList(value, { max, itemMax }) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => cleanText(item, itemMax))
    .filter((item) => item.length > 0)
    .slice(0, max);
}

/** 对模型输出做白名单校验：任何字段不可信，非法值回退默认值。 */
function sanitizeDraft(raw, sourceText) {
  const category = CATEGORIES.includes(raw.category) ? raw.category : '办事同行';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw.date || '') && !Number.isNaN(Date.parse(raw.date)) ? raw.date : localDate(1);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time || '') ? raw.time : '16:30';
  const totalNumber = Number(raw.total);
  const total = Number.isInteger(totalNumber) && totalNumber >= 2 && totalNumber <= 9 ? totalNumber : 2;
  const title = cleanText(raw.title, 36);
  const description = cleanText(raw.description, 400);
  const draft = {
    title: charLength(title) >= 4 ? title : sourceText.slice(0, 36),
    description: charLength(description) >= 10 ? description : `一句话原话：${sourceText}`,
    category,
    mode: CATEGORY_MODE[category],
    date,
    time,
    total,
    location: cleanText(raw.location, 30),
  };
  // 跑腿互助卡额外提取送达点与报酬；其他分类不输出这两个字段
  if (category === '跑腿互助') {
    draft.dropLocation = cleanText(raw.dropLocation ?? raw.delivery?.dropName, 60);
    draft.reward = cleanText(raw.reward ?? raw.delivery?.reward, 20);
  }
  return draft;
}

function extractJson(content) {
  const text = String(content || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('模型未返回 JSON 对象');
  return JSON.parse(candidate.slice(start, end + 1));
}

/** 调一次模型并解析 JSON；systemPrompt 由各个能力自己提供。 */
async function callModel(userText, systemPrompt) {
  const base = (process.env.AI_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  const model = process.env.AI_MODEL || 'deepseek-chat';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 700,
        stream: false,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userText },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`模型接口 HTTP ${response.status}`);
    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    return { parsed: extractJson(content), model };
  } finally {
    clearTimeout(timer);
  }
}

/** 模型不可用时的统一回退：明确告诉前端，不允许标成 AI。 */
function unavailable(reason, error) {
  if (error) console.warn('[同路 AI] 调用失败，回退规则结果：', error.message);
  return { data: { source: 'unavailable', reason } };
}

function requireText(ctx, max = 120) {
  const text = typeof ctx.body.text === 'string' ? ctx.body.text.trim() : '';
  if (charLength(text) < 2 || charLength(text) > max) {
    throw new ApiError(400, 'INVALID_TEXT', `请输入 2-${max} 字的描述`);
  }
  return text;
}

export async function parseAction(ctx) {
  const text = requireText(ctx);
  if (!process.env.AI_API_KEY) return unavailable('NOT_CONFIGURED');

  try {
    const { parsed, model } = await callModel(
      text,
      '你是校园任务平台的表单助手。把用户的一句话拆成任务卡草稿，只输出 JSON 对象：' +
        'title(4-36字，保留原话核心事项), description(10-200字任务说明，不提问、不解释规则), ' +
        `category(必须是 ${CATEGORIES.join('/')} 之一), date(YYYY-MM-DD), time(HH:mm 24小时制), ` +
        'total(2-9的整数,含发布人,未提及给2), location(原话中的校园地点,没提到给空字符串)。' +
        '「帮我取/送/带东西」这类请人跑腿的话归为跑腿互助；此时额外输出 dropLocation(要送达的地点,原话没提到给空字符串) 与 reward(报酬或感谢方式,未提及给空字符串，仅描述不承诺代收钱款)。' +
        '所有字段必须忠实原话，不得改写成其他活动；“下午/晚上”换算成 24 小时制；' +
        '未提日期给明天，未提时间给16:30。' +
        `今天是 ${localDate()}，明天是 ${localDate(1)}，后天是 ${localDate(2)}。`,
        '“下午/晚上”要换算成 24 小时制；识别不了的日期时间分别给明天、16:30。不要输出任何多余文字。',
    );
    return { data: { source: 'ai', model, draft: sanitizeDraft(parsed, text) } };
  } catch (error) {
    return unavailable('MODEL_FAILED', error);
  }
}

function cleanCandidate(raw) {
  return {
    id: cleanText(raw?.id, 40),
    title: cleanText(raw?.title, 40),
    category: cleanText(raw?.category, 12),
    date: cleanText(raw?.date, 10),
    time: cleanText(raw?.time, 5),
    location: cleanText(raw?.location, 30),
    current: Number.isInteger(raw?.current) ? raw.current : 0,
    total: Number.isInteger(raw?.total) ? raw.total : 2,
    score: Number.isFinite(raw?.score) ? Math.round(raw.score) : 0,
    routeLabel: cleanText(raw?.routeLabel, 30),
  };
}

/**
 * 推荐理由：只对前端给出的最多 5 张候选卡生成解释，不参与排序。
 * 结果按内容哈希缓存 10 分钟，避免同一屏卡片反复计费。
 */
export async function recommendReasons(ctx) {
  const intent = cleanText(ctx.body.intent, 60);
  const list = Array.isArray(ctx.body.candidates) ? ctx.body.candidates.slice(0, 5).map(cleanCandidate) : [];
  const candidates = list.filter((item) => item.id && item.title);
  if (candidates.length === 0) throw new ApiError(400, 'INVALID_CANDIDATES', '至少需要一张有效候选卡');

  const cacheKey = crypto.createHash('sha256').update(JSON.stringify({ intent, candidates })).digest('hex');
  const cached = reasonCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return { data: cached.payload };

  if (!process.env.AI_API_KEY) return unavailable('NOT_CONFIGURED');

  try {
    const { parsed, model } = await callModel(
      JSON.stringify({ intent: intent || '（用户未填写具体意图，按任务本身解释）', candidates }),
      '你是校园任务平台的推荐解释助手。根据候选任务卡的结构化字段，为每张卡写一句 20-60 字的中文推荐理由：' +
        '说明它为什么值得现在接取，可以引用截止时间、地点、接取进度、匹配指数分数和 routeLabel 里的顺路/偏离信息；' +
        '如果 intent 与某张卡在语义上相关（例如“准备期末”对应“自习/刷题”），可以点出这种关联，但不要编造卡片没有的事实，' +
        '不要写联系方式，不要夸大，不要改变分数含义。只输出 JSON：{"reasons":[{"id":"任务id","reason":"..."}]}，每张卡一条。',
    );
    const byId = new Map(candidates.map((item) => [item.id, item]));
    const reasons = {};
    for (const item of Array.isArray(parsed.reasons) ? parsed.reasons : []) {
      const id = cleanText(item?.id, 40);
      const reason = cleanText(item?.reason, 80);
      // 只接受候选集内的 id，防止模型编造卡片
      if (byId.has(id) && charLength(reason) >= 6) reasons[id] = reason;
    }
    if (Object.keys(reasons).length === 0) return unavailable('MODEL_EMPTY');
    const payload = { source: 'ai', model, reasons };
    if (reasonCache.size > 200) reasonCache.clear();
    reasonCache.set(cacheKey, { payload, expiresAt: Date.now() + REASON_CACHE_TTL_MS });
    return { data: payload };
  } catch (error) {
    return unavailable('MODEL_FAILED', error);
  }
}

/** 发布补全：只生成行动步骤与行动清单（含安全提示），由用户点击触发，不自动覆盖已填内容。 */
export async function enrichAction(ctx) {
  const input = {
    title: cleanText(ctx.body.title, 40),
    category: cleanText(ctx.body.category, 12),
    description: cleanText(ctx.body.description, 200),
    location: cleanText(ctx.body.location, 30),
    date: cleanText(ctx.body.date, 10),
    time: cleanText(ctx.body.time, 5),
  };
  if (charLength(input.title) < 2) throw new ApiError(400, 'INVALID_TEXT', '先填写标题，再让 AI 补全');
  if (!process.env.AI_API_KEY) return unavailable('NOT_CONFIGURED');

  try {
    const { parsed, model } = await callModel(
      JSON.stringify(input),
      '你是校园同行活动的发布助手。根据卡片信息，生成：' +
        'steps(2-5条行动步骤，每条10-40字，按发生顺序，第一条通常是集合核对人员，最后一条是结束后互报平安/留一句战报)；' +
        'checklist(3-6条出发前要确认的物品或事项，每条4-30字，夜间或运动场景必须包含照明/结伴/身体不适即停止这类安全提示，' +
        '办事场景包含所需证件材料)。不要编造报酬、官方背书或联系方式。只输出 JSON：{"steps":["..."],"checklist":["..."]}。',
    );
    const steps = cleanList(parsed.steps, { max: 5, itemMax: 40 });
    const checklist = cleanList(parsed.checklist, { max: 6, itemMax: 30 });
    if (steps.length === 0 && checklist.length === 0) return unavailable('MODEL_EMPTY');
    return { data: { source: 'ai', model, draft: { steps, checklist } } };
  } catch (error) {
    return unavailable('MODEL_FAILED', error);
  }
}

/* ------------------------------------------------------------------ */
/* 一句话找卡：需求 ↔ 在架行动卡                                          */
/* 规则先筛资格（非自己发布、未满员、未结束、满足信用门槛），再按同路指数   */
/* 预排序；AI 只在候选里做语义匹配并写理由，不参与资格、排序与信用判定。   */
/* ------------------------------------------------------------------ */

/** 本地回退与分类匹配用的关键词表：只在模型不可用时使用，不冒充 AI。 */
const CATEGORY_HINTS = {
  学习成长: ['自习', '学习', '图书馆', '复习', '期末', '考试', '刷题', '背单词', '读书', '作业', '考研', '课程', '讲座', '四级', '六级'],
  运动游戏: ['跑步', '夜跑', '运动', '健身', '篮球', '足球', '羽毛球', '乒乓球', '操场', '锻炼', '骑行', '爬山', '游戏', '开黑', '球'],
  兼职协作: ['兼职', '打工', '招聘', '副业', '协作', '组队', '比赛', '竞赛', '项目', '志愿'],
  安静陪伴: ['散步', '聊天', '咖啡', '奶茶', '陪伴', '发呆', '看展', '电影', '听歌', '闲逛', '兜风'],
  办事同行: ['办事', '补办', '校园卡', '事务中心', '银行', '医院', '政务', '办证', '体检', '缴费', '排队', '取号', '材料'],
  跑腿互助: ['跑腿', '代取', '代拿', '代买', '帮我取', '帮我送', '帮我带', '带饭', '取快递', '拿快递', '送到', '顺路带'],
};

function optionalUser(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.trim()) return null;
  try {
    return authenticate(req);
  } catch {
    // 未登录/令牌失效：按访客处理，仍然只返回规则筛过的在架卡
    return null;
  }
}

/** 与 actions.js 的 syncCurrent 同口径：参与者 + 发布者，且不低于建卡时申报的基线。 */
function currentOf(action) {
  const participants = Array.isArray(action.participants) ? action.participants.length : 0;
  const declared = Number.isFinite(action.declaredCurrent)
    ? action.declaredCurrent
    : Number.isFinite(action.current) ? action.current : 1;
  const total = Number.isFinite(action.total) && action.total > 0 ? action.total : 2;
  return Math.min(total, Math.max(declared, participants + 1));
}

/** 同路指数（与前端 tongluIndex 同权重：成行度 60% + 时间合适度 40%），已结束/时间非法返回 null。 */
function ruleIndexScore(action, now) {
  const start = parseStartAt(action.date, action.time);
  if (!start || start.getTime() <= now) return null;
  const current = currentOf(action);
  const total = Number.isFinite(action.total) && action.total > 0 ? action.total : 2;
  const seat = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
  const hours = (start.getTime() - now) / 3600000;
  const time = hours <= 4 ? 100 : hours <= 12 ? 85 : hours <= 24 ? 70 : hours <= 48 ? 55 : hours <= 72 ? 40 : 25;
  return Math.round(seat * 0.6 + time * 0.4);
}

/**
 * 规则筛选：在架（未取消、未完成、未开始过期）、未满员、非自己发布、未报名过、
 * 满足发起人信用门槛；登录用户另按信用档位拦截（冻结不可加入、跑腿报酬档位上限）。
 * 访客按初始信用 60 分（新手档）估算，和登录后的新用户口径一致。
 */
function eligibleCandidates(viewer, now) {
  let creditScore = CREDIT_BASE;
  let tier = 'new';
  if (viewer) {
    creditScore = creditRecord(viewer.id).score;
    tier = creditTierOf(creditScore);
    if (tier === 'frozen') return [];
  }
  const eligible = [];
  for (const action of store.data().actions) {
    if (!action || typeof action.id !== 'string' || !action.id) continue;
    if (action.cancelledAt) continue;
    if (action.completed === true) continue;
    if (viewer && action.ownerId === viewer.id) continue;
    if (viewer && Array.isArray(action.participants) && action.participants.some((item) => item?.userId === viewer.id)) continue;
    const current = currentOf(action);
    const total = Number.isFinite(action.total) && action.total > 0 ? action.total : 2;
    if (current >= total) continue;
    const ruleScore = ruleIndexScore(action, now);
    if (ruleScore === null) continue;
    if (Number.isFinite(action.minCredit) && creditScore < action.minCredit) continue;
    if (action.category === ERRAND_CATEGORY) {
      const amount = rewardAmount(action.delivery?.reward);
      const cap = tier === 'good' ? 20 : tier === 'new' ? 10 : null;
      if (cap !== null && Number.isFinite(amount) && amount > cap) continue;
    }
    eligible.push({ action, current, total, ruleScore });
  }
  eligible.sort((a, b) => b.ruleScore - a.ruleScore || String(a.action.date).localeCompare(String(b.action.date)));
  return eligible;
}

function candidatePayload(item) {
  const action = item.action;
  return {
    id: action.id,
    title: cleanText(action.title, 60),
    description: cleanText(action.description, 100),
    category: cleanText(action.category, 12),
    mode: cleanText(action.mode, 20),
    date: cleanText(action.date, 10),
    time: cleanText(action.time, 5),
    location: cleanText(action.location, 30),
    tags: Array.isArray(action.tags)
      ? action.tags.filter((tag) => typeof tag === 'string').slice(0, 6).map((tag) => cleanText(tag, 20)).filter(Boolean)
      : [],
    current: item.current,
    total: item.total,
    score: item.ruleScore,
  };
}

/** 抽中文二元组与英文/数字词，去掉时间与口头填充词，避免“明天/下午”这类词把不相关的卡匹配上来。 */
function textUnits(text) {
  const normalized = String(text || '').toLowerCase()
    .replace(/(今天|明天|后天|昨天|今晚|明晚|上午|下午|中午|晚上|早上|傍晚|下课|放学|周末|一起|有没有|谁想|谁要|想找|找个人|找人|约个?|求|帮我?|陪我|带上我)/g, ' ');
  const units = new Set();
  for (const run of normalized.match(/[\u4e00-\u9fff]+/g) || []) {
    if (run.length === 1) units.add(run);
    for (let i = 0; i < run.length - 1; i += 1) units.add(run.slice(i, i + 2));
  }
  for (const word of normalized.match(/[a-z0-9]{2,}/g) || []) units.add(word);
  return [...units];
}

/** 模型不可用时的本地匹配：分类关键词命中 + 卡片文本二元组重合，最多 3 张。 */
function localMatchResponses(text, eligible) {
  const units = textUnits(text);
  const normalized = String(text || '').toLowerCase();
  const scored = [];
  for (const item of eligible) {
    const action = item.action;
    const haystack = [action.title, action.description, action.location, action.mode, ...(Array.isArray(action.tags) ? action.tags : [])]
      .filter((value) => typeof value === 'string')
      .join(' ')
      .toLowerCase();
    const matchedUnits = units.filter((unit) => haystack.includes(unit));
    const hits = (CATEGORY_HINTS[action.category] || []).filter((keyword) => normalized.includes(keyword));
    const localScore = hits.length * 3 + matchedUnits.length;
    if (localScore <= 0) continue;
    const parts = [];
    if (hits.length) parts.push(`你在找「${hits[0]}」，这张卡属于「${action.category}」`);
    if (matchedUnits.length) parts.push(`卡片里也提到「${matchedUnits.slice(0, 2).join('、')}」`);
    scored.push({
      localScore,
      ruleScore: item.ruleScore,
      response: {
        id: action.id,
        title: cleanText(action.title, 60),
        reason: `${parts.join('，')}，和你的描述对得上。`,
      },
    });
  }
  scored.sort((a, b) => b.localScore - a.localScore || b.ruleScore - a.ruleScore);
  return scored.slice(0, 3).map((item) => item.response);
}

/**
 * POST /api/ai/match：一句话找卡。
 * 入参 text（2-120 字），可选 Authorization（登录后排除自己的卡、按本人信用筛资格）。
 * 返回 { source, model?, reason?, matches:[{id,title,reason}] }；
 * source='unavailable' 时 matches 是本地规则匹配结果（没有模型参与），前端必须如实标注。
 */
export async function matchActions(ctx) {
  const text = requireText(ctx);
  const viewer = optionalUser(ctx.req);
  const eligible = eligibleCandidates(viewer, Date.now());
  const localMatches = localMatchResponses(text, eligible);
  if (eligible.length === 0) {
    return { data: { source: 'unavailable', reason: 'NO_ELIGIBLE', matches: [] } };
  }

  const candidates = eligible.slice(0, MATCH_CANDIDATE_LIMIT).map(candidatePayload);
  const cacheKey = crypto.createHash('sha256').update(JSON.stringify({ text, candidates })).digest('hex');
  const cached = matchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return { data: cached.payload };

  if (!process.env.AI_API_KEY) return { data: { source: 'unavailable', reason: 'NOT_CONFIGURED', matches: localMatches } };

  try {
    const { parsed, model } = await callModel(
      JSON.stringify({ need: text, candidates }),
      '你是校园任务平台的配对助手，只负责把用户的一句需求对到已通过资格筛选的在架任务上。' +
        `从 candidates 里选出语义最相关的最多 3 个任务，每个写一句 15-50 字中文理由，说明这个任务为什么能对上用户的需求；` +
        '只能使用 candidates 里真实存在的 id，不得编造任务；没有语义相关的就返回空数组，不要硬凑；' +
        '不要给人打分或预测性格/兼容性，不要写联系方式，不要编造任务里没有的事实，不要改变候选的资格与分数。' +
        '只输出 JSON：{"matches":[{"id":"候选里的任务id","reason":"..."}]}。',
    );

    // 只接受候选集内的 id 并去重；编造 id 一律丢弃
    const allowed = new Map(candidates.map((item) => [item.id, item]));
    const raw = Array.isArray(parsed.matches) ? parsed.matches : [];
    const picked = new Map();
    for (const item of raw) {
      const id = cleanText(item?.id, 40);
      const reason = cleanText(item?.reason, 80);
      if (!allowed.has(id) || picked.has(id) || charLength(reason) < 6) continue;
      picked.set(id, reason);
    }
    // 模型给了非空结果但全部不合法（编造/过短）→ 视为不可用，回退本地匹配
    if (raw.length > 0 && picked.size === 0) {
      return { data: { source: 'unavailable', reason: 'MODEL_EMPTY', matches: localMatches } };
    }

    // 最终顺序沿用规则的预排序（同路指数），AI 只决定「选哪几张」并写理由
    const matches = candidates
      .filter((item) => picked.has(item.id))
      .slice(0, 3)
      .map((item) => ({ id: item.id, title: item.title, reason: picked.get(item.id) }));

    const payload = { source: 'ai', model, matches };
    if (matchCache.size > 200) matchCache.clear();
    matchCache.set(cacheKey, { payload, expiresAt: Date.now() + REASON_CACHE_TTL_MS });
    return { data: payload };
  } catch (error) {
    if (error) console.warn('[同路 AI] 配对失败，回退本地匹配：', error.message);
    return { data: { source: 'unavailable', reason: 'MODEL_FAILED', matches: localMatches } };
  }
}
