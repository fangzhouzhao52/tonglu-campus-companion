/**
 * 推送订阅接口。
 *
 * 边界（必须让前端如实告知用户）：
 * - 订阅内容只包含「行动标题 + 提醒时间 + 行动 id」，不含聊天内容、不含地址、不含用户名。
 * - endpoint 本身就是一个凭据（拿到它 + 私钥才能解密），只存在服务端 db.json 里，不对外返回。
 * - 用户在多个浏览器各自订阅 → 多条记录，按 endpoint 去重；同一 endpoint 再次上报视为「更新提醒列表」。
 */
import * as store from '../store.js';
import { ApiError } from '../http.js';
import { nowIso } from '../ids.js';
import { vapidPublicKey } from '../vapid.js';

/** 单个订阅最多保留多少条提醒（一次最多 20 条，够覆盖当前待办） */
export const MAX_REMINDERS = 20;

const MAX_ENDPOINT_LENGTH = 2048;
const MAX_TITLE_LENGTH = 80;
const MAX_ACTION_ID_LENGTH = 128;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

/** 按字符截断，避免把 emoji 切坏 */
function cut(text, max) {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

function readBase64Url(value, expectedBytes, field) {
  const text = str(value).trim();
  if (!text || !BASE64URL_PATTERN.test(text)) {
    throw new ApiError(400, 'INVALID_SUBSCRIPTION', `subscription.keys.${field} 必须是 base64url 字符串`);
  }
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.length !== expectedBytes) {
    throw new ApiError(
      400,
      'INVALID_SUBSCRIPTION',
      `subscription.keys.${field} 长度应为 ${expectedBytes} 字节，实际 ${bytes.length} 字节`,
    );
  }
  return text;
}

function readEndpoint(value) {
  const endpoint = str(value).trim();
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) {
    throw new ApiError(400, 'INVALID_SUBSCRIPTION', 'subscription.endpoint 不能为空且不超过 2048 字符');
  }
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ApiError(400, 'INVALID_SUBSCRIPTION', 'subscription.endpoint 不是合法 URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ApiError(400, 'INVALID_SUBSCRIPTION', 'subscription.endpoint 只接受 http/https');
  }
  return endpoint;
}

function readSubscription(raw) {
  if (!isPlainObject(raw)) throw new ApiError(400, 'INVALID_SUBSCRIPTION', '缺少 subscription 对象');
  const endpoint = readEndpoint(raw.endpoint);
  const keys = isPlainObject(raw.keys) ? raw.keys : {};
  return {
    endpoint,
    keys: {
      p256dh: readBase64Url(keys.p256dh, 65, 'p256dh'),
      auth: readBase64Url(keys.auth, 16, 'auth'),
    },
  };
}

/**
 * 提醒归一化：丢掉字段不全/时间无法解析的条目，最多保留 MAX_REMINDERS 条。
 * 这里不丢弃「已经过去的时间」——那交给发送环节判断（at <= now 且未发送就发），
 * 避免客户端与服务端时钟差导致提醒被永久丢弃。
 */
function readReminders(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, MAX_REMINDERS)) {
    if (!isPlainObject(item)) continue;
    const actionId = cut(str(item.actionId).trim(), MAX_ACTION_ID_LENGTH);
    const title = cut(str(item.title).trim(), MAX_TITLE_LENGTH);
    const atMs = Date.parse(str(item.at));
    if (!actionId || !title || !Number.isFinite(atMs)) continue;
    out.push({ actionId, title, at: new Date(atMs).toISOString() });
  }
  return out;
}

function subscriptions() {
  const db = store.data();
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  return db.pushSubscriptions;
}

/** GET /api/push/public-key：无需鉴权，客户端拿它做 applicationServerKey */
export function publicKey() {
  return { data: { publicKey: vapidPublicKey() } };
}

/** POST /api/push/subscribe */
export function subscribe(ctx) {
  const subscription = readSubscription(isPlainObject(ctx.body.subscription) ? ctx.body.subscription : null);
  const reminders = readReminders(ctx.body.reminders);
  const timestamp = nowIso();
  const list = subscriptions();

  const existing = list.find((item) => item.endpoint === subscription.endpoint);
  // 同 actionId + 同时间点的提醒若已经发过，保留 sentAt，避免重复推送；时间变了算新提醒。
  const previous = existing && Array.isArray(existing.reminders) ? existing.reminders : [];
  const merged = reminders.map((reminder) => {
    const sent = previous.find((item) => item.actionId === reminder.actionId && item.at === reminder.at);
    return sent && sent.sentAt ? { ...reminder, sentAt: sent.sentAt } : reminder;
  });

  if (existing) {
    existing.keys = subscription.keys;
    existing.reminders = merged;
    existing.userId = ctx.user.id;
    existing.updatedAt = timestamp;
  } else {
    list.push({
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      reminders: merged,
      userId: ctx.user.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  store.save();
  return {
    data: {
      subscribed: true,
      reminders: merged.length,
      // 明确回给客户端：只有标题与时间会被推送，便于界面如实说明
      payloadFields: ['title', 'body', 'url', 'tag'],
    },
  };
}

/** POST /api/push/unsubscribe */
export function unsubscribe(ctx) {
  const endpoint = str(ctx.body.endpoint).trim();
  if (!endpoint) throw new ApiError(400, 'INVALID_ENDPOINT', 'endpoint 不能为空');

  const list = subscriptions();
  const before = list.length;
  const next = list.filter((item) => item.endpoint !== endpoint);
  const removed = next.length !== before;
  if (removed) {
    store.data().pushSubscriptions = next;
    store.save();
  }
  return { data: { removed } };
}
