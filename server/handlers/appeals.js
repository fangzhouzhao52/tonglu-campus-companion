/**
 * 信用扣分申诉（用户侧）。
 *
 * 为什么要有：违约标记由对方发起、不要求任何证据，被扣分的人此前只能等运营方用
 * EXPORT_KEY 调 POST /api/admin/credit/reverse 才能撤销——产品里没有任何入口，
 * 而界面上已经写着「被标记者可以申诉」。这里把提交与查看补成真实接口。
 *
 * 处理仍留在审计侧（见 admin.js 的 listAppeals / resolveAppeal），没有自动通过。
 *
 * 诚实说明：申诉会真实入库、可被审计入口批准或驳回，但本项目没有值班人工，
 * 所以响应固定带 note，明说「需运营方人工处理，不会自动通过」。
 */
import * as store from '../store.js';
import { ApiError, charLength, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';
import { creditRecord, reverseCreditEvent } from './credit.js';

export const APPEAL_NOTE = '已提交，需运营方人工处理，不会自动通过';

/** 申诉理由上限，与举报的 detail 保持一致。 */
const MAX_REASON_CHARS = 500;

/** 申诉集合（老库没有这个字段时补上）。 */
export function appealList() {
  const db = store.data();
  if (!Array.isArray(db.appeals)) db.appeals = [];
  return db.appeals;
}

function byNewest(list) {
  return list.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/**
 * 提交一条申诉。只能针对自己名下的、还没被撤销的扣分事件；
 * 同一条扣分只受理一次，驳回后不重复开单（运营方仍可直接用审计入口撤销）。
 */
export function createAppeal(ctx) {
  const eventId = truncate(typeof ctx.body.eventId === 'string' ? ctx.body.eventId : '', 128).trim();
  if (!eventId) throw new ApiError(400, 'INVALID_EVENT_ID', 'eventId 不能为空');

  const reason = truncate(typeof ctx.body.reason === 'string' ? ctx.body.reason : '', MAX_REASON_CHARS + 1).trim();
  if (!reason) throw new ApiError(400, 'INVALID_REASON', '请说明申诉理由，运营方据此判断');
  if (charLength(reason) > MAX_REASON_CHARS) {
    throw new ApiError(400, 'INVALID_REASON', `申诉理由最多 ${MAX_REASON_CHARS} 字`);
  }

  // 只能申诉自己名下的事件：别人的扣分既查不到，也不该由外人代申诉
  const record = creditRecord(ctx.user.id);
  const event = record.events.find((item) => item.id === eventId);
  if (!event) throw new ApiError(404, 'EVENT_NOT_FOUND', '这条信用事件不在你的名下');
  if (!(event.delta < 0)) throw new ApiError(400, 'NOT_APPEALABLE', '加分事件不需要申诉');
  if (event.reversedAt) throw new ApiError(409, 'ALREADY_REVERSED', '这条扣分已经撤销，分数已经恢复');

  const list = appealList();
  const existing = list.find((item) => item.eventId === eventId && item.userId === ctx.user.id);
  if (existing) {
    const message = existing.status === 'pending'
      ? '这条扣分已经提交过申诉，正在等运营方处理'
      : existing.status === 'approved'
        ? '这条申诉已经通过，分数已恢复'
        : '这条申诉已被驳回，同一条扣分不再重复受理';
    throw new ApiError(409, 'ALREADY_APPEALED', message);
  }

  const appeal = {
    id: newId('ap'),
    userId: ctx.user.id,
    eventId,
    actionId: typeof event.actionId === 'string' ? event.actionId : '',
    type: event.type,
    delta: event.delta,
    reason,
    status: 'pending',
    createdAt: nowIso(),
    note: APPEAL_NOTE,
  };
  list.push(appeal);
  store.save();
  return { status: 201, data: { appeal, note: APPEAL_NOTE } };
}

/** 我自己的申诉记录，新的在前。 */
export function listMyAppeals(ctx) {
  return {
    data: { appeals: byNewest(appealList().filter((item) => item.userId === ctx.user.id)), note: APPEAL_NOTE },
  };
}

/**
 * 审计侧结案：approve 为真时顺带撤销对应扣分（复用 reverseCreditEvent，事件留档不删），
 * 为假时只记录驳回理由。已结案的申诉不能重复处理。
 * 返回 null 表示申诉不存在，由调用方决定抛什么错。
 */
export function resolveAppealRecord(appealId, approve, resolution) {
  const list = appealList();
  const appeal = list.find((item) => item.id === appealId);
  if (!appeal) return null;
  if (appeal.status !== 'pending') {
    throw new ApiError(409, 'ALREADY_RESOLVED', `这条申诉已结案（${appeal.status}），不能重复处理`);
  }

  if (approve) {
    const event = reverseCreditEvent(appeal.eventId, resolution || '申诉成立，撤销扣分');
    if (!event) throw new ApiError(404, 'EVENT_NOT_FOUND', '申诉对应的信用事件已不存在，无法撤销');
    appeal.status = 'approved';
    appeal.reversedEventId = event.id;
  } else {
    appeal.status = 'rejected';
  }
  appeal.resolution = truncate(String(resolution || (approve ? '申诉成立，撤销扣分' : '申诉不成立')), 200);
  appeal.resolvedAt = nowIso();
  store.save();
  return appeal;
}
