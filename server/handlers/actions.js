/** 行动（卡片）列表 / 发布 / 修改 / 申请加入 */
import * as store from '../store.js';
import { ApiError, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function strList(value, maxItems = 50, maxLen = 300) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string')
    .slice(0, maxItems)
    .map((item) => truncate(item, maxLen));
}

function int(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function normalizeHost(value, fallbackName) {
  if (isPlainObject(value)) {
    return {
      name: truncate(str(value.name, fallbackName), 40) || fallbackName,
      initials: truncate(str(value.initials), 8),
      meta: truncate(str(value.meta), 120),
    };
  }
  return { name: fallbackName, initials: fallbackName.slice(0, 1), meta: '' };
}

function normalizePoint(value) {
  if (!isPlainObject(value)) return undefined;
  const lng = Number(value.lng);
  const lat = Number(value.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return undefined;
  return { lng, lat, address: truncate(str(value.address), 200) };
}

function normalizeJob(value) {
  if (!isPlainObject(value)) return undefined;
  return {
    organization: truncate(str(value.organization), 80),
    compensation: truncate(str(value.compensation), 80),
    settlement: truncate(str(value.settlement), 80),
  };
}

/** 跑腿互助卡的送达信息：送达点文字 + 可选坐标 + 报酬说明（仅文字展示，平台不经手资金）。 */
function normalizeDelivery(value) {
  if (!isPlainObject(value)) return undefined;
  const drop = normalizePoint(value.drop);
  const dropName = truncate(str(value.dropName).trim(), 120);
  const reward = truncate(str(value.reward).trim(), 80);
  if (!dropName && !drop && !reward) return undefined;
  return { dropName, reward, ...(drop ? { drop } : {}) };
}

const FIELD_NORMALIZERS = {
  title: (v) => truncate(str(v), 120),
  description: (v) => truncate(str(v), 2000),
  category: (v) => truncate(str(v, '办事同行'), 20),
  date: (v) => truncate(str(v), 40),
  time: (v) => truncate(str(v), 40),
  location: (v) => truncate(str(v), 200),
  locationPoint: normalizePoint,
  meetingPoint: (v) => truncate(str(v), 200),
  current: (v) => int(v, 1, 1, 999),
  total: (v) => int(v, 2, 1, 999),
  // 发起人设置的参与信用门槛；未提供/为空时保持 undefined（不限）。
  minCredit: (v) => (v === undefined || v === null || v === '' ? undefined : int(v, 0, 1, 100)),
  mode: (v) => truncate(str(v), 40),
  tags: (v) => strList(v, 20, 40),
  steps: (v) => strList(v, 30, 120),
  checklist: (v) => strList(v, 30, 120),
  accent: (v) => truncate(str(v, 'lime'), 20),
  joinStatus: (v) => truncate(str(v, 'none'), 20),
  userCreated: (v) => Boolean(v),
  completed: (v) => Boolean(v),
  completedAt: (v) => truncate(str(v), 40),
  report: (v) => truncate(str(v), 2000),
};

/**
 * 只提取/矫正 ActionItem 允许客户端写入的字段。
 * mode = 'all' 时缺省字段补默认值；mode = 'patch' 时只处理 patch 里真实出现的 key。
 */
function normalizeFields(input, mode) {
  const out = {};
  for (const [key, normalize] of Object.entries(FIELD_NORMALIZERS)) {
    if (mode === 'patch' && !Object.hasOwn(input, key)) continue;
    const value = normalize(input[key]);
    if (value !== undefined) out[key] = value;
  }
  if (Object.hasOwn(input, 'host')) out.host = normalizeHost(input.host, '');
  if (Object.hasOwn(input, 'job')) {
    const job = normalizeJob(input.job);
    if (job) out.job = job;
  }
  if (Object.hasOwn(input, 'delivery')) {
    const delivery = normalizeDelivery(input.delivery);
    if (delivery) out.delivery = delivery;
  }
  return out;
}

/** 计算对外展示的 current：参与者人数 + 发布者，且不超过 total */
function syncCurrent(action) {
  const participants = Array.isArray(action.participants) ? action.participants : [];
  const derived = participants.length + 1;
  const declared = Number.isFinite(action.current) ? action.current : 1;
  action.current = Math.min(action.total, Math.max(declared, derived));
  return action;
}

function present(action) {
  syncCurrent(action);
  return {
    ...action,
    participants: Array.isArray(action.participants) ? action.participants : [],
  };
}

function locate(id) {
  return store.data().actions.find((action) => action.id === id);
}

export function listActions(ctx) {
  const sinceRaw = ctx.query.get('since');
  const sinceMs = sinceRaw ? Date.parse(sinceRaw) : NaN;

  let items = store.data().actions.slice();
  items.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  // since 非法时按“不增量”处理，避免客户端因为一个格式错误就整页空白
  if (Number.isFinite(sinceMs)) {
    items = items.filter((action) => (Date.parse(action.updatedAt) || 0) > sinceMs);
  }
  return { data: { actions: items.map(present) } };
}

export function createAction(ctx) {
  const input = isPlainObject(ctx.body.action) ? ctx.body.action : null;
  if (!input) throw new ApiError(400, 'VALIDATION_ERROR', '缺少 action 对象');

  const id = truncate(str(input.id), 128).trim();
  if (!id) throw new ApiError(400, 'VALIDATION_ERROR', 'action.id 不能为空');

  const title = truncate(str(input.title), 120).trim();
  if (!title) throw new ApiError(400, 'VALIDATION_ERROR', 'action.title 不能为空');

  const db = store.data();
  const existing = db.actions.find((action) => action.id === id);
  const timestamp = nowIso();
  const fields = normalizeFields(input, 'all');
  fields.title = title;

  // 同 id 幂等：重复 POST 视为更新。但不允许改别人的卡。
  if (existing) {
    if (existing.ownerId !== ctx.user.id) {
      throw new ApiError(403, 'FORBIDDEN', '该行动由其他用户发布，不能覆盖');
    }
    Object.assign(existing, fields, { updatedAt: timestamp });
    syncCurrent(existing);
    store.save();
    return { data: { action: present(existing) } };
  }

  const action = {
    ...fields,
    id,
    serverId: newId('a'),
    ownerId: ctx.user.id,
    ownerName: ctx.user.username,
    host: normalizeHost(input.host, ctx.user.username),
    job: normalizeJob(input.job),
    delivery: normalizeDelivery(input.delivery),
    participants: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  syncCurrent(action);
  db.actions.push(action);
  store.save();
  return { status: 201, data: { action: present(action) } };
}

export function patchAction(ctx) {
  const patch = isPlainObject(ctx.body.patch) ? ctx.body.patch : null;
  if (!patch) throw new ApiError(400, 'VALIDATION_ERROR', '缺少 patch 对象');

  const action = locate(ctx.params.id);
  if (!action) throw new ApiError(404, 'NOT_FOUND', '行动不存在');
  if (action.ownerId !== ctx.user.id) throw new ApiError(403, 'FORBIDDEN', '只有发布者可以修改该行动');

  const fields = normalizeFields(patch, 'patch');
  if (Object.hasOwn(patch, 'title') && !fields.title) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'action.title 不能为空');
  }
  Object.assign(action, fields, { updatedAt: nowIso() });
  syncCurrent(action);
  store.save();
  return { data: { action: present(action) } };
}

/**
 * 删除自己发布的行动卡：只有发布者可以删。
 * 连带清理该卡的线程消息与推送提醒，避免留下指向不存在卡片的孤儿数据。
 * 关联集合在 db 里可能不存在（老库 / 精简库），存在才清。
 */
export function deleteAction(ctx) {
  const db = store.data();
  const index = db.actions.findIndex((action) => action.id === ctx.params.id);
  if (index === -1) throw new ApiError(404, 'NOT_FOUND', '行动不存在');

  const action = db.actions[index];
  if (action.ownerId !== ctx.user.id) throw new ApiError(403, 'FORBIDDEN', '只有发布者可以删除该行动');

  db.actions.splice(index, 1);

  if (isPlainObject(db.threads) && Object.hasOwn(db.threads, action.id)) {
    delete db.threads[action.id];
  }

  if (Array.isArray(db.pushSubscriptions)) {
    for (const subscription of db.pushSubscriptions) {
      if (!isPlainObject(subscription) || !Array.isArray(subscription.reminders)) continue;
      subscription.reminders = subscription.reminders.filter(
        (reminder) => !isPlainObject(reminder) || reminder.actionId !== action.id,
      );
    }
  }

  store.save();
  return { data: { deleted: true, id: action.id } };
}

function ensureThread(actionId) {
  const db = store.data();
  if (!Array.isArray(db.threads[actionId])) db.threads[actionId] = [];
  return db.threads[actionId];
}

export function joinAction(ctx) {
  const action = locate(ctx.params.id);
  if (!action) throw new ApiError(404, 'NOT_FOUND', '行动不存在');

  if (action.ownerId === ctx.user.id) {
    throw new ApiError(409, 'ALREADY_HOST', '你是该行动的发布者，无需申请加入');
  }

  if (!Array.isArray(action.participants)) action.participants = [];
  const thread = ensureThread(action.id);
  const already = action.participants.find((item) => item.userId === ctx.user.id);
  if (already) {
    // 重复申请不重复写系统消息，直接返回现状
    return { data: { action: present(action), messages: thread } };
  }

  const at = nowIso();
  const note = truncate(str(ctx.body.message).trim(), 200);
  action.participants.push({
    userId: ctx.user.id,
    username: ctx.user.username,
    at,
    ...(note ? { note } : {}),
  });
  action.updatedAt = at;
  syncCurrent(action);

  const message = {
    id: newId('m'),
    actionId: action.id,
    kind: 'system',
    authorId: ctx.user.id,
    authorName: ctx.user.username,
    text: `${ctx.user.username} 申请加入`,
    at,
  };
  thread.push(message);
  store.save();

  return { data: { action: present(action), messages: thread } };
}
