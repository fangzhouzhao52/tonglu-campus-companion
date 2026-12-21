/** 信用分：初始 60，只统计近 90 天事件并 clamp 到 0~100；旧事件继续留档。 */
import * as store from '../store.js';
import { ApiError, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';

export const CREDIT_DELTA = {
  complete: 3,
  'on-time': 1,
  'late-cancel': -10,
  'no-show': -20,
  'streak-repair': 2,
  'errand-delivery': -15,
  'errand-payment': -25,
  'host-cancel': -15,
  'report-verified': -30,
  'false-report': -10,
};

export const CREDIT_INITIAL = 60;
export const CREDIT_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
export const DAILY_POSITIVE_CAP = 9;
export const PAIR_COMPLETE_LIMIT = 2;
export const PAIR_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// 校园业务按中国标准时间划分自然日，避免部署机器时区影响上限。
const CREDIT_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;

function eventTime(event) {
  const time = Date.parse(event?.createdAt || event?.at || '');
  return Number.isFinite(time) ? time : 0;
}

export function scoreCreditEvents(events, now = Date.now()) {
  const cutoff = now - CREDIT_WINDOW_MS;
  const total = (Array.isArray(events) ? events : []).reduce((sum, event) => {
    const at = eventTime(event);
    if (!at || at < cutoff || at > now || event.reversedAt) return sum;
    return sum + (Number.isFinite(event?.delta) ? event.delta : 0);
  }, CREDIT_INITIAL);
  return Math.min(100, Math.max(0, Math.round(total)));
}

/** 同一搭档 7 天最多两次完成加分；所有正向事件共用每日 +9 上限。 */
export function canGrantPositive(events, type, counterpartId, now = Date.now()) {
  const delta = CREDIT_DELTA[type];
  if (!Number.isFinite(delta) || delta <= 0) return false;
  const nowMs = typeof now === 'number' ? now : Date.parse(now instanceof Date ? now.toISOString() : String(now));
  const list = Array.isArray(events) ? events : [];
  const active = list.filter((event) => {
    const at = eventTime(event);
    return at > 0 && at <= nowMs && !event.reversedAt;
  });
  const day = Math.floor((nowMs + CREDIT_TIMEZONE_OFFSET_MS) / DAY_MS);
  const usedToday = active.reduce((sum, event) => {
    if (Math.floor((eventTime(event) + CREDIT_TIMEZONE_OFFSET_MS) / DAY_MS) !== day) return sum;
    return sum + (Number.isFinite(event.delta) && event.delta > 0 ? event.delta : 0);
  }, 0);
  if (usedToday + delta > DAILY_POSITIVE_CAP) return false;
  if (type === 'complete') {
    const pairCount = active.filter((event) => event.type === 'complete'
      && event.counterpartId === counterpartId && eventTime(event) >= nowMs - PAIR_WINDOW_MS).length;
    if (pairCount >= PAIR_COMPLETE_LIMIT) return false;
  }
  return true;
}

/** 信用档位，与前端 creditTier 五档保持一致。 */
export function creditTierOf(score) {
  if (score >= 90) return 'excellent';
  if (score >= 70) return 'good';
  if (score >= 60) return 'new';
  if (score >= 40) return 'limited';
  return 'frozen';
}

/** 从报酬文字里解析金额（元）；解析不出返回 NaN，调用方按「不限额」处理。 */
export function rewardAmount(text) {
  const match = String(text || '').match(/(\d+(?:\.\d+)?)\s*(?:元|块)|¥\s*(\d+(?:\.\d+)?)/);
  return match ? Number(match[1] ?? match[2]) : Number.NaN;
}

/** 发起人取消一张已有参与者的卡：记 host-cancel −15；无参与者不罚。 */
export function recordHostCancel(action) {
  if (!action?.ownerId || !Array.isArray(action.participants) || action.participants.length === 0) return null;
  return appendCreditEvent(action.ownerId, action.id, 'host-cancel', 'host', {
    counterpartId: action.participants[0]?.userId,
  });
}

export function creditRecord(userId) {
  const db = store.data();
  if (!db.credit || typeof db.credit !== 'object' || Array.isArray(db.credit)) db.credit = {};
  let record = db.credit[userId];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    record = { score: CREDIT_INITIAL, events: [] };
    db.credit[userId] = record;
  }
  if (!Array.isArray(record.events)) record.events = [];
  record.score = scoreCreditEvents(record.events);
  return record;
}

export function appendCreditEvent(userId, actionId, type, role, options = {}) {
  const record = creditRecord(userId);
  const createdAt = options.createdAt || nowIso();
  const event = {
    id: newId('c'),
    actionId,
    type,
    delta: CREDIT_DELTA[type],
    at: createdAt,
    createdAt,
    role,
    ...(options.counterpartId ? { counterpartId: options.counterpartId } : {}),
    ...(options.receiptId ? { receiptId: options.receiptId } : {}),
    ...(options.reportId ? { reportId: options.reportId } : {}),
    ...(options.reason ? { reason: options.reason } : {}),
    ...(options.reversedAt ? { reversedAt: options.reversedAt } : {}),
    ...(options.reversalReason ? { reversalReason: options.reversalReason } : {}),
  };
  record.events.push(event);
  record.score = scoreCreditEvents(record.events);
  return event;
}

function appendPositiveEvent(userId, actionId, type, role, options = {}) {
  const at = Date.parse(options.createdAt || nowIso());
  const record = creditRecord(userId);
  if (!canGrantPositive(record.events, type, options.counterpartId, at)) return null;
  return appendCreditEvent(userId, actionId, type, role, options);
}

function receiptOnTime(action, guest) {
  const start = Date.parse(`${action.date}T${action.time}:00`);
  const confirmedAt = Date.parse(guest.createdAt);
  return Number.isFinite(start) && Number.isFinite(confirmedAt) && confirmedAt <= start + 2 * 60 * 60 * 1000;
}

/** 双方 done 回执齐全后，为发起人和该参与者分别记分；单方回执不进入这里。 */
export function grantReceiptCredits(action, guestReceipt) {
  const receipts = Array.isArray(action.receipts) ? action.receipts : [];
  const hostReceipt = receipts.find((item) => item.role === 'host');
  if (!hostReceipt || !guestReceipt || hostReceipt.outcome !== 'done' || guestReceipt.outcome !== 'done') return [];
  const createdAt = nowIso();
  const generated = [];
  const subjects = [
    { userId: action.ownerId, role: 'host', counterpartId: guestReceipt.userId },
    { userId: guestReceipt.userId, role: 'guest', counterpartId: action.ownerId },
  ];

  for (const subject of subjects) {
    if (!subject.userId) continue;
    const record = creditRecord(subject.userId);
    const duplicate = record.events.some((event) => event.actionId === action.id && event.type === 'complete'
      && event.role === subject.role && (event.receiptId ? event.receiptId === guestReceipt.id : true));
    if (duplicate) continue;
    const granted = [
      appendPositiveEvent(subject.userId, action.id, 'complete', subject.role, {
        createdAt, counterpartId: subject.counterpartId, receiptId: guestReceipt.id,
      }),
    ];
    if (receiptOnTime(action, guestReceipt)) {
      granted.push(appendPositiveEvent(subject.userId, action.id, 'on-time', subject.role, {
        createdAt, counterpartId: subject.counterpartId, receiptId: guestReceipt.id,
      }));
    }

    const history = creditRecord(subject.userId).events.slice().sort((a, b) => eventTime(a) - eventTime(b));
    let lastNegative = -1;
    history.forEach((event, index) => { if (event.delta < 0) lastNegative = index; });
    const streak = history.slice(lastNegative + 1).filter((event) => event.type === 'complete').length;
    if (streak > 0 && streak % 3 === 0) {
      granted.push(appendPositiveEvent(subject.userId, action.id, 'streak-repair', subject.role, {
        createdAt, counterpartId: subject.counterpartId, receiptId: guestReceipt.id,
      }));
    }
    for (const event of granted) {
      if (event) generated.push(event);
    }
  }
  return generated;
}

export function getCredit(ctx) {
  const record = creditRecord(ctx.user.id);
  return { data: { score: record.score, events: record.events } };
}

/** 举报核实 / 恶意举报属审计级判定，只能由 EXPORT_KEY 保护的审计入口写入。 */
const AUDIT_VIOLATIONS = new Set(['report-verified', 'false-report']);

/** 由对方标记的违规：同一张卡同一类型只记一次，避免反复标记刷分。 */
const COUNTERPART_MARKED = new Set(['errand-delivery', 'errand-payment']);

function userExists(userId) {
  return store.data().users.some((user) => user.id === userId);
}

/**
 * 解析一条违规扣分的归属对象。
 * - 本人违约（临时取消/爽约）记在本人名下；
 * - 跑腿违规由对方标记：未送达记在跑腿参与者名下，加价拖欠记在发起人名下；
 * - 举报核实 / 恶意举报不在这里处理，见 recordAuditViolation。
 */
function resolveViolationSubject(action, reporter, type, targetUserId) {
  if (type === 'errand-delivery') {
    if (!action || action.ownerId !== reporter.id) {
      throw new ApiError(403, 'NOT_HOST', '只有发起人可以标记跑腿未按约送达');
    }
    // 客户端不一定知道参与者的 userId：不传时取第一位参与者（服务端已校验调用者是发起人）。
    const target = targetUserId
      ? action.participants?.find((item) => item.userId === targetUserId)
      : action.participants?.[0];
    if (!target) throw new ApiError(400, 'INVALID_TARGET', '这张卡还没有参与者，无法标记未按约送达');
    return { userId: target.userId, role: 'guest' };
  }
  if (type === 'errand-payment') {
    const isParticipant = action?.participants?.some((item) => item.userId === reporter.id);
    if (!isParticipant) throw new ApiError(403, 'NOT_PARTICIPANT', '只有参与者可以标记报酬纠纷');
    if (!action.ownerId) throw new ApiError(400, 'INVALID_TARGET', '这张卡没有发起人');
    return { userId: action.ownerId, role: 'host' };
  }
  // late-cancel / no-show / host-cancel 记在本人名下
  const role = action?.ownerId === reporter.id ? 'host'
    : action?.participants?.some((item) => item.userId === reporter.id) ? 'guest' : 'system';
  return { userId: reporter.id, role };
}

/** 申诉成立后撤销一条扣分：标记 reversedAt，计分自动排除；不删除留档。 */
export function reverseCreditEvent(eventId, reason) {
  const db = store.data();
  for (const record of Object.values(db.credit || {})) {
    if (!Array.isArray(record.events)) continue;
    const event = record.events.find((item) => item.id === eventId);
    if (event) {
      event.reversedAt = nowIso();
      event.reversalReason = truncate(String(reason || '申诉成立，撤销扣分'), 120);
      record.score = scoreCreditEvents(record.events);
      return event;
    }
  }
  return null;
}

/**
 * 审计级违规判定：举报核实 −30 / 恶意虚假举报 −10。
 * 这两类需要人工判定，普通用户接口一律拒绝，只能由 EXPORT_KEY 保护的审计入口调用。
 */
export function recordAuditViolation({ userId, actionId, type, reason, reportId }) {
  if (!AUDIT_VIOLATIONS.has(type)) {
    throw new ApiError(400, 'INVALID_TYPE', 'type 只能是 report-verified / false-report');
  }
  const target = truncate(String(actionId || '').trim(), 128);
  if (!target) throw new ApiError(400, 'INVALID_ACTION_ID', 'actionId 不能为空');
  if (!userId || !userExists(userId)) throw new ApiError(400, 'INVALID_TARGET', '被判定用户不存在');
  return appendCreditEvent(userId, target, type, 'system', {
    ...(reportId ? { reportId } : {}),
    ...(reason ? { reason: truncate(String(reason), 200) } : {}),
  });
}

export function addCreditEvent(ctx) {
  const actionId = truncate(typeof ctx.body.actionId === 'string' ? ctx.body.actionId : '', 128).trim();
  if (!actionId) throw new ApiError(400, 'INVALID_ACTION_ID', 'actionId 不能为空');

  const type = typeof ctx.body.type === 'string' ? ctx.body.type.trim() : '';
  if (type === 'complete' || type === 'on-time' || type === 'streak-repair') {
    throw new ApiError(409, 'RECEIPT_REQUIRED', '完成、按时与守约奖励只能由双方回执或系统规则生成');
  }
  if (AUDIT_VIOLATIONS.has(type)) {
    throw new ApiError(403, 'AUDIT_REQUIRED', '举报核实与恶意举报需人工判定，只能由审计入口写入');
  }
  if (!Object.hasOwn(CREDIT_DELTA, type)) {
    throw new ApiError(400, 'INVALID_TYPE', 'type 只能是违约/违规类型');
  }

  const targetUserId = typeof ctx.body.targetUserId === 'string' ? ctx.body.targetUserId.trim() : '';
  const reason = truncate(typeof ctx.body.reason === 'string' ? ctx.body.reason.trim() : '', 200);
  const action = store.data().actions.find((item) => item.id === actionId);
  const subject = resolveViolationSubject(action, ctx.user, type, targetUserId);

  // 对方标记类违规同一张卡只记一次：反复标记不能把对方扣到 0 分。
  if (COUNTERPART_MARKED.has(type)) {
    const already = creditRecord(subject.userId).events.some(
      (item) => item.actionId === actionId && item.type === type && !item.reversedAt,
    );
    if (already) throw new ApiError(409, 'ALREADY_MARKED', '这张卡的该类违规已记录过，不能重复扣分');
  }

  const event = appendCreditEvent(subject.userId, actionId, type, subject.role, {
    counterpartId: subject.userId === ctx.user.id ? undefined : ctx.user.id,
    ...(reason ? { reason } : {}),
  });
  store.save();

  const record = creditRecord(subject.userId);
  return { status: 201, data: { score: record.score, event, events: record.events } };
}
