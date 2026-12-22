/**
 * 管理员级导出 / 恢复（不是用户级接口）。
 *
 * - 用环境变量 EXPORT_KEY 保护，未配置时两个接口一律 403 EXPORT_DISABLED。
 * - 导出只包含「公开可恢复的业务数据」：actions / reports / creditEvents。
 *   绝不导出 users、口令 hash/salt、token。
 * - 恢复是合并式的：按 id 幂等，不删任何现有数据。
 */
import crypto from 'node:crypto';

import * as store from '../store.js';
import { ApiError } from '../http.js';
import { nowIso } from '../ids.js';
import { CREDIT_DELTA, CREDIT_INITIAL, scoreCreditEvents, recordAuditViolation, reverseCreditEvent as reverseCredit } from './credit.js';
import { REPORT_NOTE } from './reports.js';
import { APPEAL_NOTE, appealList, resolveAppealRecord } from './appeals.js';

export const EXPORT_KEY = process.env.EXPORT_KEY || '';
export const EXPORT_ENABLED = EXPORT_KEY.trim().length > 0;

export const EXPORT_VERSION = 1;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeEqual(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireExportKey(ctx) {
  if (!EXPORT_ENABLED) {
    throw new ApiError(403, 'EXPORT_DISABLED', '未配置 EXPORT_KEY，导出/恢复接口已关闭');
  }
  const header = ctx.req.headers['x-export-key'];
  const provided = Array.isArray(header) ? header[0] : header;
  if (typeof provided !== 'string' || !safeEqual(provided, EXPORT_KEY)) {
    throw new ApiError(403, 'FORBIDDEN', 'x-export-key 不正确');
  }
}

function readArray(value) {
  return Array.isArray(value) ? value : [];
}

/** 把 db.credit 摊平成事件数组（带上 userId，方便恢复时知道归谁） */
function collectCreditEvents(db) {
  const events = [];
  if (!isPlainObject(db.credit)) return events;
  for (const [userId, record] of Object.entries(db.credit)) {
    if (!isPlainObject(record) || !Array.isArray(record.events)) continue;
    for (const event of record.events) {
      if (!isPlainObject(event)) continue;
      events.push({ ...event, userId });
    }
  }
  return events;
}

export function exportData(ctx) {
  requireExportKey(ctx);
  const db = store.data();

  // 注意：这里刻意只挑这三类，users / tokens / 口令哈希一律不出库
  return {
    data: {
      version: EXPORT_VERSION,
      exportedAt: nowIso(),
      instanceId: db.meta.instanceId,
      actions: db.actions,
      reports: db.reports,
      appeals: appealList(),
      creditEvents: collectCreditEvents(db),
    },
  };
}

function cleanRestoredAction(incoming, knownUserIds) {
  const action = { ...incoming };
  action.id = String(incoming.id).trim();
  if (typeof action.title !== 'string') action.title = '';
  if (!Array.isArray(action.participants)) action.participants = [];
  if (!Number.isFinite(Number(action.total))) action.total = 2;
  if (!Number.isFinite(Number(action.current))) action.current = 1;
  if (typeof action.createdAt !== 'string' || !action.createdAt) action.createdAt = nowIso();
  if (typeof action.updatedAt !== 'string' || !action.updatedAt) action.updatedAt = action.createdAt;
  if (typeof action.serverId !== 'string' || !action.serverId) {
    action.serverId = `a_${crypto.randomBytes(8).toString('hex')}`;
  }

  // 发布者不在用户表里：ownerId 置空，保留原有 host 信息，表示「历史卡片」
  const ownerId = typeof incoming.ownerId === 'string' ? incoming.ownerId : '';
  if (ownerId && knownUserIds.has(ownerId)) {
    action.ownerId = ownerId;
  } else {
    action.ownerId = null;
    if (!isPlainObject(action.host)) {
      action.host = { name: '发布者已不在库中', initials: '?', meta: '历史卡片' };
    }
  }
  return action;
}

function mergeActions(rawList, db, knownUserIds) {
  let restored = 0;
  let skipped = 0;

  for (const raw of rawList) {
    if (!isPlainObject(raw)) {
      skipped += 1;
      continue;
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) {
      skipped += 1;
      continue;
    }

    const index = db.actions.findIndex((item) => item.id === id);
    if (index === -1) {
      db.actions.push(cleanRestoredAction({ ...raw, id }, knownUserIds));
      restored += 1;
      continue;
    }

    const existing = db.actions[index];
    const existingAt = Date.parse(existing.updatedAt) || 0;
    const incomingAt = Date.parse(raw.updatedAt) || 0;
    if (incomingAt <= existingAt) {
      // 现有数据不比备份旧：保留现有，不倒退
      skipped += 1;
      continue;
    }
    db.actions[index] = cleanRestoredAction({ ...raw, id }, knownUserIds);
    restored += 1;
  }

  return { restored, skipped };
}

function mergeReports(rawList, db) {
  let restored = 0;
  let skipped = 0;

  for (const raw of rawList) {
    if (!isPlainObject(raw)) {
      skipped += 1;
      continue;
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || db.reports.some((item) => item.id === id)) {
      skipped += 1;
      continue;
    }
    db.reports.push({
      ...raw,
      id,
      target: typeof raw.target === 'string' ? raw.target : '',
      targetTitle: typeof raw.targetTitle === 'string' ? raw.targetTitle : '',
      reason: typeof raw.reason === 'string' ? raw.reason : 'other',
      detail: typeof raw.detail === 'string' ? raw.detail : '',
      reporterId: typeof raw.reporterId === 'string' ? raw.reporterId : '',
      at: typeof raw.at === 'string' && raw.at ? raw.at : nowIso(),
      note: typeof raw.note === 'string' ? raw.note : REPORT_NOTE,
    });
    restored += 1;
  }

  return { restored, skipped };
}

const APPEAL_STATUSES = new Set(['pending', 'approved', 'rejected']);

/** 申诉按 id 幂等合并；delta 只是展示用的副本，计分永远按 CREDIT_DELTA 重算，不信任外部数值。 */
function mergeAppeals(rawList, db, knownUserIds) {
  let restored = 0;
  let skipped = 0;
  if (!Array.isArray(db.appeals)) db.appeals = [];

  for (const raw of rawList) {
    if (!isPlainObject(raw)) {
      skipped += 1;
      continue;
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const userId = typeof raw.userId === 'string' ? raw.userId : '';
    const eventId = typeof raw.eventId === 'string' ? raw.eventId.trim() : '';
    if (!id || !eventId || !knownUserIds.has(userId) || db.appeals.some((item) => item.id === id)) {
      skipped += 1;
      continue;
    }
    db.appeals.push({
      id,
      userId,
      eventId,
      actionId: typeof raw.actionId === 'string' ? raw.actionId : '',
      type: typeof raw.type === 'string' ? raw.type : '',
      delta: Number.isFinite(Number(raw.delta)) ? Number(raw.delta) : 0,
      reason: typeof raw.reason === 'string' ? raw.reason : '',
      status: APPEAL_STATUSES.has(raw.status) ? raw.status : 'pending',
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : nowIso(),
      note: APPEAL_NOTE,
      ...(typeof raw.resolvedAt === 'string' ? { resolvedAt: raw.resolvedAt } : {}),
      ...(typeof raw.resolution === 'string' ? { resolution: raw.resolution } : {}),
    });
    restored += 1;
  }

  return { restored, skipped };
}

function creditRecordOf(db, userId) {
  if (!isPlainObject(db.credit)) db.credit = {};
  let record = db.credit[userId];
  if (!isPlainObject(record)) {
    record = { score: CREDIT_INITIAL, events: [] };
    db.credit[userId] = record;
  }
  if (!Array.isArray(record.events)) record.events = [];
  return record;
}

function mergeCreditEvents(rawList, db, knownUserIds) {
  let restored = 0;
  let skipped = 0;
  const touched = new Set();

  for (const raw of rawList) {
    if (!isPlainObject(raw)) {
      skipped += 1;
      continue;
    }
    const userId = typeof raw.userId === 'string' ? raw.userId : '';
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const type = typeof raw.type === 'string' ? raw.type : '';
    // 只接受已知用户 + 已知事件类型；delta 一律按类型重算，不信任外部传入的数值
    if (!id || !userId || !knownUserIds.has(userId) || !Object.hasOwn(CREDIT_DELTA, type)) {
      skipped += 1;
      continue;
    }

    const record = creditRecordOf(db, userId);
    if (record.events.some((event) => event.id === id)) {
      skipped += 1;
      continue;
    }
    const createdAt = typeof raw.createdAt === 'string' && raw.createdAt
      ? raw.createdAt
      : typeof raw.at === 'string' && raw.at ? raw.at : nowIso();
    record.events.push({
      id,
      actionId: typeof raw.actionId === 'string' ? raw.actionId : '',
      type,
      delta: CREDIT_DELTA[type],
      at: createdAt,
      createdAt,
      role: raw.role === 'host' || raw.role === 'guest' ? raw.role : 'system',
      ...(typeof raw.counterpartId === 'string' ? { counterpartId: raw.counterpartId } : {}),
      ...(typeof raw.receiptId === 'string' ? { receiptId: raw.receiptId } : {}),
      ...(typeof raw.reversedAt === 'string' ? { reversedAt: raw.reversedAt } : {}),
      ...(typeof raw.reversalReason === 'string' ? { reversalReason: raw.reversalReason } : {}),
    });
    touched.add(userId);
    restored += 1;
  }

  // 受影响用户按近 90 天窗口重算；过期事件仍保留在导出备份中。
  for (const userId of touched) {
    const record = creditRecordOf(db, userId);
    record.events.sort((a, b) => (Date.parse(a.createdAt || a.at) || 0) - (Date.parse(b.createdAt || b.at) || 0));
    record.score = scoreCreditEvents(record.events);
  }

  return { restored, skipped };
}

export function restoreData(ctx) {
  requireExportKey(ctx);

  const body = ctx.body;
  const hasAny =
    Array.isArray(body.actions) || Array.isArray(body.reports)
    || Array.isArray(body.appeals) || Array.isArray(body.creditEvents);
  if (!hasAny) {
    throw new ApiError(400, 'INVALID_BODY', '至少提供 actions / reports / appeals / creditEvents 之一（数组）');
  }

  const db = store.data();
  const knownUserIds = new Set(db.users.map((user) => user.id));

  const actions = mergeActions(readArray(body.actions), db, knownUserIds);
  const reports = mergeReports(readArray(body.reports), db);
  const appeals = mergeAppeals(readArray(body.appeals), db, knownUserIds);
  const creditEvents = mergeCreditEvents(readArray(body.creditEvents), db, knownUserIds);

  store.save();

  return {
    data: {
      restored: {
        actions: actions.restored,
        reports: reports.restored,
        appeals: appeals.restored,
        creditEvents: creditEvents.restored,
      },
      skipped: actions.skipped + reports.skipped + appeals.skipped + creditEvents.skipped,
      skippedDetail: {
        actions: actions.skipped,
        reports: reports.skipped,
        appeals: appeals.skipped,
        creditEvents: creditEvents.skipped,
      },
    },
  };
}

/**
 * 申诉成立后的撤销扣分（审计级操作，与导出/恢复同一把 EXPORT_KEY）。
 * 演示环境没有人工审核后台：这里只提供撤销钩子，事件标记 reversedAt 后计分自动排除，留档不删除。
 */
export function reverseCreditEvent(ctx) {
  requireExportKey(ctx);
  const eventId = typeof ctx.body.eventId === 'string' ? ctx.body.eventId.trim() : '';
  if (!eventId) throw new ApiError(400, 'INVALID_EVENT_ID', 'eventId 不能为空');
  const reason = typeof ctx.body.reason === 'string' ? ctx.body.reason : '';
  const event = reverseCredit(eventId, reason);
  if (!event) throw new ApiError(404, 'EVENT_NOT_FOUND', '信用事件不存在');
  store.save();
  return { data: { event } };
}

/**
 * 举报核实 −30 / 恶意虚假举报 −10（审计级，与导出/恢复同一把 EXPORT_KEY）。
 * 演示环境没有人工审核后台：判定结果只能由运营方通过这个入口写入，普通用户接口一律 403。
 */
export function recordCreditViolation(ctx) {
  requireExportKey(ctx);
  const userId = typeof ctx.body.userId === 'string' ? ctx.body.userId.trim() : '';
  const type = typeof ctx.body.type === 'string' ? ctx.body.type.trim() : '';
  const actionId = typeof ctx.body.actionId === 'string' ? ctx.body.actionId.trim() : '';
  const reportId = typeof ctx.body.reportId === 'string' ? ctx.body.reportId.trim() : '';
  const reason = typeof ctx.body.reason === 'string' ? ctx.body.reason.trim() : '';
  const event = recordAuditViolation({ userId, actionId, type, reason, reportId });
  store.save();
  const record = store.data().credit[userId];
  return { status: 201, data: { event, score: record ? scoreCreditEvents(record.events) : CREDIT_INITIAL } };
}

/**
 * 审计侧查看申诉队列（与导出/恢复同一把 EXPORT_KEY）。
 * ?status=pending|approved|rejected 可过滤，默认全部；新的在前。
 */
export function listAppeals(ctx) {
  requireExportKey(ctx);
  const status = ctx.query?.get?.('status') || '';
  const allowed = new Set(['pending', 'approved', 'rejected']);
  if (status && !allowed.has(status)) {
    throw new ApiError(400, 'INVALID_STATUS', 'status 只能是 pending / approved / rejected');
  }
  const all = appealList()
    .filter((item) => !status || item.status === status)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { data: { appeals: all, pending: appealList().filter((item) => item.status === 'pending').length, note: APPEAL_NOTE } };
}

/**
 * 审计侧结案一条申诉：approve !== false 时顺带撤销对应扣分并回传撤销后的分数，
 * approve === false 时只记录驳回理由。分数不会被自动改动——必须有人在这里做判断。
 */
export function resolveAppeal(ctx) {
  requireExportKey(ctx);
  const approve = ctx.body.approve !== false;
  const resolution = typeof ctx.body.resolution === 'string' ? ctx.body.resolution.trim() : '';
  const appeal = resolveAppealRecord(ctx.params.id, approve, resolution);
  if (!appeal) throw new ApiError(404, 'APPEAL_NOT_FOUND', '申诉不存在');

  let score = null;
  if (appeal.status === 'approved') {
    const record = store.data().credit?.[appeal.userId];
    score = record ? scoreCreditEvents(record.events) : CREDIT_INITIAL;
  }
  return { data: { appeal, score } };
}
