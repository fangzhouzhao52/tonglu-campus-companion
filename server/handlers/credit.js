/**
 * 信用分：初始 60，只统计近 90 天事件并 clamp 到 0~100；旧事件继续留档。
 * 规则数值与判定逻辑只在 server/credit-rules.js 写一份，前端构建期打包同一份，
 * 这里只做「落库 + 权限」的服务端职责。
 */
import * as store from '../store.js';
import { ApiError, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';
import {
  CREDIT_BASE,
  CREDIT_DELTA,
  CREDIT_WINDOW_MS,
  DAILY_POSITIVE_CAP,
  PAIR_COMPLETE_LIMIT,
  PAIR_WINDOW_MS,
  canGrantPositive,
  parseStartAt,
  receiptCreditTypes,
  scoreCredit,
} from '../credit-rules.js';

export {
  CREDIT_DELTA,
  CREDIT_WINDOW_MS,
  DAILY_POSITIVE_CAP,
  PAIR_COMPLETE_LIMIT,
  PAIR_WINDOW_MS,
  canGrantPositive,
};

export const CREDIT_INITIAL = CREDIT_BASE;

/** 计分（近 90 天窗口、排除已撤销事件、clamp 0~100）：实现在共享规则模块。 */
export function scoreCreditEvents(events, now = Date.now()) {
  return scoreCredit(events, now);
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

/**
 * 双方 done 回执齐全后，为发起人和该参与者分别记分；单方回执不进入这里。
 * 「记哪些分」全部交给共享规则模块判定（含同一回执去重、搭档 7 天 2 次、每日 +9 上限、
 * 连续 3 次无违约修复奖励），前端本机演示走同一个函数，两端不会各算一套。
 * 多参与者时按传入的这位参与者配对，不会把分数记到别人头上。
 */
export function grantReceiptCredits(action, guestReceipt) {
  const receipts = Array.isArray(action.receipts) ? action.receipts : [];
  const hostReceipt = receipts.find((item) => item.role === 'host');
  if (!hostReceipt || !guestReceipt || hostReceipt.outcome !== 'done' || guestReceipt.outcome !== 'done') return [];

  const createdAt = nowIso();
  const pair = [hostReceipt, guestReceipt];
  const generated = [];
  const subjects = [
    { userId: action.ownerId, role: 'host', counterpartId: guestReceipt.userId },
    { userId: guestReceipt.userId, role: 'guest', counterpartId: action.ownerId },
  ];

  for (const subject of subjects) {
    if (!subject.userId) continue;
    const types = receiptCreditTypes(action, pair, subject.role, creditRecord(subject.userId).events, createdAt);
    for (const type of types) {
      generated.push(appendCreditEvent(subject.userId, action.id, type, subject.role, {
        createdAt, counterpartId: subject.counterpartId, receiptId: guestReceipt.id,
      }));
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

/** 跑腿违规只适用于这个分类；actions.js 的报酬上限分支也引用同一常量。 */
export const ERRAND_CATEGORY = '跑腿互助';

function userExists(userId) {
  return store.data().users.some((user) => user.id === userId);
}

/**
 * 跑腿违规标记的服务端前置校验。
 *
 * 界面上这几个条件都成立才会渲染标记入口（ErrandViolationPanel），但界面校验挡不住
 * 直接调接口——所以在服务端同样判一遍：卡存在、分类是跑腿互助、开始时间可解析且已经过去。
 * 没到点就谈不上违约，时间解析不出来则无法判定，一律不扣分。
 * 发起人取消在服务端就是删卡（见 recordHostCancel），因此「卡已取消」由上面的 404 覆盖。
 */
function assertErrandMarkable(action) {
  if (!action) throw new ApiError(404, 'NOT_FOUND', '这张卡不存在，无法标记跑腿违规');
  if (action.category !== ERRAND_CATEGORY) {
    throw new ApiError(409, 'NOT_ERRAND', '只有「跑腿互助」的卡可以标记未按约送达或报酬纠纷');
  }
  const start = parseStartAt(action.date, action.time);
  if (!start) throw new ApiError(400, 'INVALID_SCHEDULE', '这张卡的开始时间无法解析，不能判定是否违约');
  if (start.getTime() > Date.now()) {
    throw new ApiError(409, 'NOT_STARTED', '还没到约定的开始时间，谈不上违约');
  }
}

/**
 * 解析一条违规扣分的归属对象。
 * - 本人违约（临时取消/爽约）记在本人名下，卡可以不存在（本机卡也能自己认账）；
 * - 跑腿违规由对方标记：未送达记在跑腿参与者名下，加价拖欠记在发起人名下，
 *   两者都要先过 assertErrandMarkable，且双方都得是已确认成行的关系；
 * - 举报核实 / 恶意举报不在这里处理，见 recordAuditViolation。
 */
function resolveViolationSubject(action, reporter, type, targetUserId) {
  if (type === 'errand-delivery') {
    assertErrandMarkable(action);
    if (action.ownerId !== reporter.id) {
      throw new ApiError(403, 'NOT_HOST', '只有发起人可以标记跑腿未按约送达');
    }
    // 客户端不一定知道参与者的 userId：不传时取第一位参与者（服务端已校验调用者是发起人）。
    const target = targetUserId
      ? action.participants?.find((item) => item.userId === targetUserId)
      : action.participants?.[0];
    if (!target) throw new ApiError(400, 'INVALID_TARGET', '这张卡还没有参与者，无法标记未按约送达');
    // 受限档报名还没被发起人确认时双方并未真正成行，不能拿「未送达」扣对方分。
    if (target.needsConfirm) {
      throw new ApiError(403, 'NEEDS_HOST_CONFIRM', '这位报名者还等你确认，确认成行后才能标记未按约送达');
    }
    return { userId: target.userId, role: 'guest' };
  }
  if (type === 'errand-payment') {
    assertErrandMarkable(action);
    const mine = action.participants?.find((item) => item.userId === reporter.id);
    if (!mine) throw new ApiError(403, 'NOT_PARTICIPANT', '只有参与者可以标记报酬纠纷');
    if (!action.ownerId) throw new ApiError(400, 'INVALID_TARGET', '这张卡没有发起人');
    if (mine.needsConfirm) {
      throw new ApiError(403, 'NEEDS_HOST_CONFIRM', '你的报名还等发起人确认，确认成行后才能标记报酬纠纷');
    }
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

  // 只回传被标记者的当前分数与本次生成的事件。
  // 早先这里连 record.events 一起返回，等于把对方完整信用流水（含第三方 counterpartId、
  // 历次扣分理由与撤销记录）交给了标记人——超出「我需要知道这次标记的结果」的范围。
  const record = creditRecord(subject.userId);
  return { status: 201, data: { score: record.score, event } };
}
