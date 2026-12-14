/** 行动会话（线程）读取与发言 */
import * as store from '../store.js';
import { ApiError, charLength, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';

/** 只有发布者与已加入的参与者可以读写线程 */
export function requireThreadAccess(actionId, user) {
  const action = store.data().actions.find((item) => item.id === actionId);
  if (!action) throw new ApiError(404, 'NOT_FOUND', '行动不存在');

  const isOwner = action.ownerId === user.id;
  const isParticipant =
    Array.isArray(action.participants) && action.participants.some((item) => item.userId === user.id);
  if (!isOwner && !isParticipant) {
    throw new ApiError(403, 'FORBIDDEN', '只有发布者或参与者可以查看该会话');
  }
  return action;
}

function threadOf(actionId) {
  const db = store.data();
  if (!Array.isArray(db.threads[actionId])) db.threads[actionId] = [];
  return db.threads[actionId];
}

export function listMessages(ctx) {
  const action = requireThreadAccess(ctx.params.actionId, ctx.user);
  return { data: { messages: threadOf(action.id) } };
}

export function postMessage(ctx) {
  const action = requireThreadAccess(ctx.params.actionId, ctx.user);

  const text = truncate(typeof ctx.body.text === 'string' ? ctx.body.text : '', 501).trim();
  const length = charLength(text);
  if (length < 1) throw new ApiError(400, 'INVALID_TEXT', '消息不能为空');
  if (length > 500) throw new ApiError(400, 'INVALID_TEXT', '消息最多 500 字');

  const message = {
    id: newId('m'),
    actionId: action.id,
    kind: 'user',
    authorId: ctx.user.id,
    authorName: ctx.user.username,
    text,
    at: nowIso(),
  };
  threadOf(action.id).push(message);
  store.save();
  return { status: 201, data: { message } };
}
