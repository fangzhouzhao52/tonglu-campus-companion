/**
 * 信用规则的唯一实现（纯函数 + 常量，不依赖 Node 或浏览器 API）。
 *
 * 为什么放在 server/ 目录下：后端是零构建直跑（node server/index.js），只能 import .js；
 * 前端在构建期把这份文件打包进 bundle（类型见同目录 credit-rules.d.ts）。
 * 放这里可以让部署产物不变——server/ 整目录已经在发布包里，不需要额外挂载共享目录。
 *
 * 规则只写一份：界面文案、本机演示与服务端记分都引用同一批数字，避免三处各算一套。
 */

export const CREDIT_BASE = 60;
export const CREDIT_MAX = 100;
export const CREDIT_WINDOW_DAYS = 90;
/** 同一搭档组合在窗口内最多计几次完成加分。 */
export const PAIR_COMPLETE_LIMIT = 2;
export const PAIR_WINDOW_DAYS = 7;
/** 每天（按中国标准时间划分自然日）最多能拿多少正向加分。 */
export const DAILY_POSITIVE_CAP = 9;
/** 按时判定：参与者回执不晚于开始后 2 小时。 */
export const ON_TIME_GRACE_MINUTES = 120;
/** 连续无违约多少次给一次修复奖励。 */
export const STREAK_REPAIR_COUNT = 3;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// 部署机器时区不该影响「今天拿了多少分」，统一按 UTC+8 划分自然日。
const TIMEZONE_OFFSET_MS = 8 * 60 * MINUTE_MS;

export const CREDIT_WINDOW_MS = CREDIT_WINDOW_DAYS * DAY_MS;
export const PAIR_WINDOW_MS = PAIR_WINDOW_DAYS * DAY_MS;

export const CREDIT_DELTA = {
  complete: 3,
  'on-time': 1,
  'streak-repair': 2,
  'late-cancel': -10,
  'no-show': -20,
  'host-cancel': -15,
  'errand-delivery': -15,
  'errand-payment': -25,
  'report-verified': -30,
  'false-report': -10,
};

/** 事件时间：优先 createdAt，回退旧字段 at；解析不出返回 0。 */
export function eventTime(event) {
  const time = Date.parse(event?.createdAt || event?.at || '');
  return Number.isFinite(time) ? time : 0;
}

function toMs(now) {
  if (now instanceof Date) return now.getTime();
  const parsed = typeof now === 'number' ? now : Date.parse(String(now ?? ''));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

/**
 * 按近 90 天滚动窗口计分：窗口外与未来的事件不计分，被撤销（reversedAt）的事件不计分，
 * 结果 clamp 到 0~100。旧记录继续留档，只是不再影响分数。
 */
export function scoreCredit(events, now = Date.now()) {
  const nowMs = toMs(now);
  const cutoff = nowMs - CREDIT_WINDOW_MS;
  const total = (Array.isArray(events) ? events : []).reduce((sum, event) => {
    const at = eventTime(event);
    if (!at || at < cutoff || at > nowMs || event?.reversedAt) return sum;
    return sum + (Number.isFinite(event?.delta) ? event.delta : 0);
  }, CREDIT_BASE);
  return Math.min(CREDIT_MAX, Math.max(0, Math.round(total)));
}

/**
 * 正向加分能不能记：
 * - 当日已用额度 + 本次 delta 不能超过 DAILY_POSITIVE_CAP；
 * - complete 还受「同一搭档 PAIR_WINDOW_DAYS 天内最多 PAIR_COMPLETE_LIMIT 次」限制。
 * 被撤销的事件不占额度、不计搭档次数。
 */
export function canGrantPositive(events, type, counterpartId, now = Date.now()) {
  const delta = CREDIT_DELTA[type];
  if (!Number.isFinite(delta) || delta <= 0) return false;

  const nowMs = toMs(now);
  const active = (Array.isArray(events) ? events : []).filter((event) => {
    const at = eventTime(event);
    return at > 0 && at <= nowMs && !event?.reversedAt;
  });

  const day = Math.floor((nowMs + TIMEZONE_OFFSET_MS) / DAY_MS);
  const usedToday = active.reduce((sum, event) => {
    if (Math.floor((eventTime(event) + TIMEZONE_OFFSET_MS) / DAY_MS) !== day) return sum;
    return sum + (Number.isFinite(event.delta) && event.delta > 0 ? event.delta : 0);
  }, 0);
  if (usedToday + delta > DAILY_POSITIVE_CAP) return false;

  if (type === 'complete') {
    const pairCount = active.filter((event) => event.type === 'complete'
      && event.counterpartId === counterpartId
      && eventTime(event) >= nowMs - PAIR_WINDOW_MS).length;
    if (pairCount >= PAIR_COMPLETE_LIMIT) return false;
  }
  return true;
}

/** 解析 YYYY-MM-DD + HH:mm，失败返回 null（不抛错），并挡掉 2026-02-31 这类不存在的日期。 */
export function parseStartAt(date, time) {
  if (typeof date !== 'string' || typeof time !== 'string') return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);

  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  if (hours > 23 || minutes > 59) return null;

  const result = new Date(year, month - 1, day, hours, minutes, 0, 0);
  if (result.getFullYear() !== year || result.getMonth() !== month - 1 || result.getDate() !== day) return null;
  return result;
}

/** 双方回执齐了才返回配对；单方回执返回 null。 */
export function confirmedReceiptPair(receipts) {
  const list = Array.isArray(receipts) ? receipts : [];
  const host = list.find((receipt) => receipt?.role === 'host');
  const guest = list.find((receipt) => receipt?.role === 'guest');
  return host && guest ? { host, guest } : null;
}

/** 按时以参与者的碰头回执为准：不晚于开始后 ON_TIME_GRACE_MINUTES。 */
export function receiptIsOnTime(action, guest) {
  const start = parseStartAt(action?.date, action?.time);
  const confirmedAt = Date.parse(guest?.createdAt ?? '');
  return Boolean(start) && Number.isFinite(confirmedAt)
    && confirmedAt <= start.getTime() + ON_TIME_GRACE_MINUTES * MINUTE_MS;
}

/**
 * 双方都确认完成后，某个角色这次应该记哪些正向事件。
 * 依次判定：同一回执不重复记分 → complete（受搭档与每日上限）→ on-time → 连续无违约修复奖励。
 * 判定时会把「本次将要记的分」模拟进事件列表，因此修复奖励只在完成分真的记下时才可能触发，
 * 本机与云端调用同一个函数，结果必然一致。
 */
export function receiptCreditTypes(action, receipts, role, existingEvents, now = new Date()) {
  if (role !== 'host' && role !== 'guest') return [];
  const pair = confirmedReceiptPair(receipts);
  if (!pair || pair.host.outcome !== 'done' || pair.guest.outcome !== 'done') return [];

  const nowMs = toMs(now);
  const events = (Array.isArray(existingEvents) ? existingEvents : []).slice();
  const already = events.some((event) => event?.actionId === action?.id && event.type === 'complete'
    && event.role === role && (event.receiptId ? event.receiptId === pair.guest.id : true));
  if (already) return [];

  const counterpartId = role === 'host' ? pair.guest.userId : pair.host.userId;
  const types = [];
  const grant = (type) => {
    if (!canGrantPositive(events, type, counterpartId, nowMs)) return false;
    const at = new Date(nowMs).toISOString();
    events.push({
      id: `pending-${type}`,
      actionId: action.id,
      type,
      delta: CREDIT_DELTA[type],
      at,
      createdAt: at,
      role,
      counterpartId,
      receiptId: pair.guest.id,
    });
    types.push(type);
    return true;
  };

  grant('complete');
  if (receiptIsOnTime(action, pair.guest)) grant('on-time');

  const history = events.slice().sort((a, b) => eventTime(a) - eventTime(b));
  let lastNegative = -1;
  history.forEach((event, index) => { if (event.delta < 0) lastNegative = index; });
  const streak = history.slice(lastNegative + 1).filter((event) => event.type === 'complete').length;
  if (streak > 0 && streak % STREAK_REPAIR_COUNT === 0) grant('streak-repair');

  return types;
}
