/**
 * AI 能力：一句话成卡、推荐理由解读、发布草稿补全。
 * 统一走 OpenAI 兼容的 chat/completions 接口（DeepSeek、通义兼容模式等均可）。
 *
 * 诚实边界：
 * - 只有配置了 AI_API_KEY 才会真的调用大模型；未配置/调用失败一律返回 source:'unavailable'，
 *   前端回退到规则结果并如实标注，绝不把规则冒充成 AI。
 * - AI 不改变排序：同路指数与筛选仍由规则计算，模型只生成可解释文案。
 * - 只向模型发送脱敏后的卡片字段，不发送手机号、token、会话私信。
 */
import crypto from 'node:crypto';
import { ApiError, charLength } from '../http.js';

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
      '你是校园同行平台的表单助手。把用户的一句话拆成行动卡草稿，只输出 JSON 对象：' +
        'title(4-36字，保留原话核心事项), description(10-200字行动说明，不提问、不解释规则), ' +
        `category(必须是 ${CATEGORIES.join('/')} 之一), date(YYYY-MM-DD), time(HH:mm 24小时制), ` +
        'total(2-9的整数,含发起人,未提及给2), location(原话中的校园地点,没提到给空字符串)。' +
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
      JSON.stringify({ intent: intent || '（用户未填写具体意图，按卡片本身解释）', candidates }),
      '你是校园同行平台的推荐解释助手。根据候选行动卡的结构化字段，为每张卡写一句 20-60 字的中文推荐理由：' +
        '说明它为什么值得现在加入，可以引用时间、地点、报名进度、同路指数分数和 routeLabel 里的同向/偏离信息；' +
        '如果 intent 与某张卡在语义上相关（例如“准备期末”对应“自习/刷题”），可以点出这种关联，但不要编造卡片没有的事实，' +
        '不要写联系方式，不要夸大，不要改变分数含义。只输出 JSON：{"reasons":[{"id":"卡片id","reason":"..."}]}，每张卡一条。',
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
