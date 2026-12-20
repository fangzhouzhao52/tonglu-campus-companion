/**
 * 一句话成卡的 AI 解析：调用 OpenAI 兼容的 chat/completions 接口（DeepSeek、通义兼容模式等均可）。
 * 诚实边界：
 * - 只有配置了 AI_API_KEY 才会真的调用大模型；未配置/调用失败一律返回 source:'unavailable'，
 *   由前端回退到本地规则解析并在界面上标明，绝不把规则解析冒充成 AI。
 * - 模型只负责把一句话拆成结构化草稿，地点仍需用户在地图上确认，发布前所有字段都可修改。
 */
import { ApiError, charLength } from '../http.js';

const CATEGORIES = ['学习成长', '运动游戏', '兼职协作', '安静陪伴', '办事同行'];
const CATEGORY_MODE = {
  学习成长: '一起学',
  运动游戏: '一起动',
  兼职协作: '一起干',
  安静陪伴: '一起待着',
  办事同行: '一起办',
};
const TIMEOUT_MS = 12000;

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

/** 对模型输出做白名单校验：任何字段不可信，非法值回退默认值。 */
function sanitizeDraft(raw, sourceText) {
  const category = CATEGORIES.includes(raw.category) ? raw.category : '办事同行';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw.date || '') && !Number.isNaN(Date.parse(raw.date)) ? raw.date : localDate(1);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time || '') ? raw.time : '16:30';
  const totalNumber = Number(raw.total);
  const total = Number.isInteger(totalNumber) && totalNumber >= 2 && totalNumber <= 9 ? totalNumber : 2;
  const title = cleanText(raw.title, 36);
  const description = cleanText(raw.description, 400);
  return {
    title: charLength(title) >= 4 ? title : sourceText.slice(0, 36),
    description: charLength(description) >= 10 ? description : `一句话原话：${sourceText}`,
    category,
    mode: CATEGORY_MODE[category],
    date,
    time,
    total,
    location: cleanText(raw.location, 30),
  };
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

async function callModel(text) {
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
        max_tokens: 500,
        stream: false,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '你是校园同行平台的表单助手。把用户的一句话拆成行动卡草稿，只输出 JSON 对象，字段：' +
              'title(4-36字,概括要一起做的事), description(10-200字,口语化说明,不要夸大), ' +
              `category(必须是 ${CATEGORIES.join('/')} 之一), date(YYYY-MM-DD), time(HH:mm 24小时制), ` +
              'total(2-9的整数,含发起人,未提及给2), location(30字内的校园地点,没提到给空字符串)。' +
              `今天是 ${localDate()}，明天是 ${localDate(1)}，后天是 ${localDate(2)}。` +
              '“下午/晚上”要换算成 24 小时制；识别不了的日期时间分别给明天、16:30。不要输出任何多余文字。',
          },
          { role: 'user', content: text },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`模型接口 HTTP ${response.status}`);
    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    return { draft: sanitizeDraft(extractJson(content), text), model };
  } finally {
    clearTimeout(timer);
  }
}

export async function parseAction(ctx) {
  const text = typeof ctx.body.text === 'string' ? ctx.body.text.trim() : '';
  if (charLength(text) < 2 || charLength(text) > 120) {
    throw new ApiError(400, 'INVALID_TEXT', '请输入 2-120 字的一句话');
  }

  if (!process.env.AI_API_KEY) {
    return { data: { source: 'unavailable', reason: 'NOT_CONFIGURED' } };
  }

  try {
    const { draft, model } = await callModel(text);
    return { data: { source: 'ai', model, draft } };
  } catch (error) {
    // 模型超时/报错不阻断发卡：明确告诉前端走本地规则，不当成 AI 成功
    console.warn('[同路 AI] 解析失败，回退本地规则：', error.message);
    return { data: { source: 'unavailable', reason: 'MODEL_FAILED' } };
  }
}
