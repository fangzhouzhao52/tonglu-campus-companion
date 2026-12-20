/** 信用分：初始 100，按事件加减并 clamp 到 0~100 */
import * as store from '../store.js';
import { ApiError, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';

export const CREDIT_DELTA = {
  complete: 2,
  'on-time': 1,
  'late-cancel': -10,
  'no-show': -20,
};

export const CREDIT_INITIAL = 100;

function creditRecord(userId) {
  const db = store.data();
  if (!db.credit || typeof db.credit !== 'object' || Array.isArray(db.credit)) db.credit = {};
  let record = db.credit[userId];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    record = { score: CREDIT_INITIAL, events: [] };
    db.credit[userId] = record;
  }
  if (!Array.isArray(record.events)) record.events = [];
  if (!Number.isFinite(record.score)) record.score = CREDIT_INITIAL;
  record.score = Math.min(100, Math.max(0, Math.round(record.score)));
  return record;
}

export function getCredit(ctx) {
  const record = creditRecord(ctx.user.id);
  return { data: { score: record.score, events: record.events } };
}

export function addCreditEvent(ctx) {
  const actionId = truncate(typeof ctx.body.actionId === 'string' ? ctx.body.actionId : '', 128).trim();
  if (!actionId) throw new ApiError(400, 'INVALID_ACTION_ID', 'actionId 不能为空');

  const type = typeof ctx.body.type === 'string' ? ctx.body.type.trim() : '';
  if (!Object.hasOwn(CREDIT_DELTA, type)) {
    throw new ApiError(400, 'INVALID_TYPE', 'type 只能是 complete / on-time / late-cancel / no-show');
  }

  const record = creditRecord(ctx.user.id);
  const delta = CREDIT_DELTA[type];
  const event = { id: newId('c'), actionId, type, delta, at: nowIso() };
  record.events.push(event);
  record.score = Math.min(100, Math.max(0, record.score + delta));
  store.save();

  return { status: 201, data: { score: record.score, event, events: record.events } };
}

/** GET /api/credit/leaderboard — 守约排行榜（前 20 名） */
export function leaderboard(ctx) {
  const db = store.data();
  const users = Array.isArray(db.users) ? db.users : [];
  const credit = db.credit && typeof db.credit === 'object' && !Array.isArray(db.credit) ? db.credit : {};

  const rows = users.map((u) => {
    const rec = credit[u.id];
    const score = rec && Number.isFinite(rec.score) ? Math.min(100, Math.max(0, Math.round(rec.score))) : CREDIT_INITIAL;
    return {
      userId: u.id,
      nickname: u.username ?? '同路用户',
      score,
      eventCount: rec && Array.isArray(rec.events) ? rec.events.length : 0,
      isMe: ctx.user && ctx.user.id === u.id,
    };
  });
  rows.sort((a, b) => b.score - a.score || b.eventCount - a.eventCount);
  const top = rows.slice(0, 20);
  const me = rows.find((r) => r.isMe);
  return { data: { top, me, total: rows.length } };
}
