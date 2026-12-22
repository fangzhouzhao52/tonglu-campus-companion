/** 任务（卡片）列表 / 发布 / 修改 / 接取 */
import * as store from '../store.js';
import { ApiError, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';
import { ERRAND_CATEGORY, grantReceiptCredits, creditRecord, creditTierOf, recordHostCancel, rewardAmount } from './credit.js';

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

function createServerReceipt(value, total, role, userId) {
  const input = isPlainObject(value) ? value : {};
  const outcome = input.outcome === 'partial' || input.outcome === 'missed' ? input.outcome : 'done';
  return {
    id: newId('rc'),
    outcome,
    attendees: int(input.attendees, 1, 1, total),
    note: truncate(str(input.note).trim(), 40),
    checklist: Array.isArray(input.checklist)
      ? [...new Set(input.checklist.filter((item) => Number.isInteger(item) && item >= 0))]
      : [],
    createdAt: nowIso(),
    role,
    source: role === 'host' ? 'manual' : 'meet',
    userId,
  };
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

/**
 * 计算对外展示的 current：参与者人数 + 发布者，且不超过 total。
 * declaredCurrent 是发布者建卡时申报的起始人数（例如「我和室友一起来」），只在建卡/改卡时写入，
 * 之后不随参与者增减漂移——否则移除报名者（婉拒）后 current 会被自己抬过的值锁住，席位放不出来。
 * 老数据没有 declaredCurrent 时退回原有行为（以当前 current 为基线）。
 */
function syncCurrent(action) {
  const participants = Array.isArray(action.participants) ? action.participants : [];
  const derived = participants.length + 1;
  const declared = Number.isFinite(action.declaredCurrent)
    ? action.declaredCurrent
    : Number.isFinite(action.current) ? action.current : 1;
  action.current = Math.min(action.total, Math.max(declared, derived));
  return action;
}

function present(action) {
  syncCurrent(action);
  const receipts = Array.isArray(action.receipts) ? action.receipts : [];
  const host = receipts.find((item) => item.role === 'host');
  const guest = receipts.find((item) => item.role === 'guest');
  return {
    ...action,
    participants: Array.isArray(action.participants) ? action.participants : [],
    receipts,
    receipt: action.receipt ?? (host && guest ? host : undefined),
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

  // 分级权益：冻结/受限档位不能发布；新手期发兼职任务需先完成 1 次任务。
  if (!existing) {
    const publisher = creditRecord(ctx.user.id);
    const publisherTier = creditTierOf(publisher.score);
    if (publisherTier === 'frozen' || publisherTier === 'limited') {
      throw new ApiError(403, 'CREDIT_LIMITED', '当前信用档位暂不能发布任务');
    }
    if (fields.category === '兼职协作' && publisherTier === 'new') {
      const completed = publisher.events.some((event) => event.type === 'complete' && !event.reversedAt);
      if (!completed) throw new ApiError(403, 'NEED_COMPLETION', '新手期发布兼职任务需先完成 1 次任务');
    }
  }

  // 同 id 幂等：重复 POST 视为更新。但不允许改别人的卡。
  if (existing) {
    if (existing.ownerId !== ctx.user.id) {
      throw new ApiError(403, 'FORBIDDEN', '该任务由其他用户发布，不能覆盖');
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
    // 申报基线只在建卡时定一次，之后 current 由参与者人数派生
    declaredCurrent: Number.isFinite(fields.current) ? fields.current : 1,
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
  if (!action) throw new ApiError(404, 'NOT_FOUND', '任务不存在');
  if (action.ownerId !== ctx.user.id) throw new ApiError(403, 'FORBIDDEN', '只有发布者可以修改该任务');

  const fields = normalizeFields(patch, 'patch');
  if (Object.hasOwn(patch, 'title') && !fields.title) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'action.title 不能为空');
  }
  // 发布者显式改人数时，把它当作新的申报基线
  if (Object.hasOwn(patch, 'current') && Number.isFinite(fields.current)) {
    fields.declaredCurrent = fields.current;
  }
  Object.assign(action, fields, { updatedAt: nowIso() });
  syncCurrent(action);
  store.save();
  return { data: { action: present(action) } };
}

/**
 * 删除自己发布的任务：只有发布者可以删。
 * 已有人接取的任务被发布人删掉＝临时取消，记 host-cancel −15（无参与者不罚）。
 * 连带清理该任务的线程消息与推送提醒，避免留下指向不存在任务的孤儿数据。
 * 关联集合在 db 里可能不存在（老库 / 精简库），存在才清。
 */
export function deleteAction(ctx) {
  const db = store.data();
  const index = db.actions.findIndex((action) => action.id === ctx.params.id);
  if (index === -1) throw new ApiError(404, 'NOT_FOUND', '任务不存在');

  const action = db.actions[index];
  if (action.ownerId !== ctx.user.id) throw new ApiError(403, 'FORBIDDEN', '只有发布者可以删除该任务');

  const creditEvent = action.completed ? null : recordHostCancel(action);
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
  return { data: { deleted: true, id: action.id, creditEvent } };
}

function ensureThread(actionId) {
  const db = store.data();
  if (!Array.isArray(db.threads[actionId])) db.threads[actionId] = [];
  return db.threads[actionId];
}

export function submitReceipt(ctx) {
  const action = locate(ctx.params.id);
  if (!action) throw new ApiError(404, 'NOT_FOUND', '任务不存在');
  const isHost = action.ownerId === ctx.user.id;
  const isGuest = Array.isArray(action.participants) && action.participants.some((item) => item.userId === ctx.user.id);
  if (!isHost && !isGuest) throw new ApiError(403, 'NOT_PARTICIPANT', '只有发布者和已接取的参与者可以提交回执');

  const role = isHost ? 'host' : 'guest';
  // 受限档（40–59）接取后需发布人人工确认；未确认前不能提交回执，也就拿不到完成加分。
  const mine = Array.isArray(action.participants) ? action.participants.find((item) => item.userId === ctx.user.id) : undefined;
  if (!isHost && mine?.needsConfirm) {
    throw new ApiError(403, 'NEEDS_HOST_CONFIRM', '你的信用档位需发布人确认后才能成行，暂不能提交回执');
  }
  if (!Array.isArray(action.receipts)) action.receipts = [];
  const existing = action.receipts.find((item) => item.userId === ctx.user.id);
  if (existing) {
    return { data: { action: present(action), receipt: existing, creditEvents: [] } };
  }

  const receipt = createServerReceipt(ctx.body.receipt, action.total, role, ctx.user.id);
  action.receipts.push(receipt);
  const creditEvents = role === 'guest' ? grantReceiptCredits(action, receipt) : [];
  const host = action.receipts.find((item) => item.role === 'host');
  const guest = action.receipts.find((item) => item.role === 'guest');
  if (host && guest) {
    action.receipt = host;
    action.completed = host.outcome !== 'missed' && guest.outcome !== 'missed';
    action.completedAt = receipt.createdAt.slice(0, 10);
    action.report = host.note || guest.note || '';
    if (role === 'host') {
      // 发起人后提交时，以第一位已确认参与者生成分数；重复提交由 receiptId 去重。
      creditEvents.push(...grantReceiptCredits(action, guest));
    }
  }
  action.updatedAt = nowIso();
  store.save();
  const ownIds = new Set(creditEvents.filter((event) => event.role === role && event.counterpartId).map((event) => event.id));
  return {
    status: 201,
    data: {
      action: present(action),
      receipt,
      creditEvents: creditEvents.filter((event) => ownIds.has(event.id)),
    },
  };
}

export function joinAction(ctx) {
  const action = locate(ctx.params.id);
  if (!action) throw new ApiError(404, 'NOT_FOUND', '任务不存在');

  if (action.ownerId === ctx.user.id) {
    throw new ApiError(409, 'ALREADY_HOST', '你是该任务的发布者，无需接取');
  }

  // 分级权益拦截：冻结仅可浏览；受限需发布者人工确认；新手/良好按跑腿报酬上限校验。
  const applicant = creditRecord(ctx.user.id);
  const tier = creditTierOf(applicant.score);
  let needsConfirm = false;
  if (tier === 'frozen') {
    throw new ApiError(403, 'CREDIT_FROZEN', '信用分低于 40，账号已冻结，仅可浏览与申诉');
  }
  if (Number.isFinite(action.minCredit) && applicant.score < action.minCredit) {
    throw new ApiError(403, 'MIN_CREDIT', `发布人要求信用 ≥ ${action.minCredit}，当前 ${applicant.score} 分`);
  }
  if (action.category === ERRAND_CATEGORY) {
    const amount = rewardAmount(action.delivery?.reward);
    const cap = tier === 'good' ? 20 : tier === 'new' ? 10 : null;
    if (cap !== null && Number.isFinite(amount) && amount > cap) {
      throw new ApiError(403, 'CREDIT_TIER_LIMIT', `当前信用档位只能接 ≤ ${cap} 元的跑腿任务`);
    }
  }
  if (tier === 'limited') {
    // 受限档位：允许报名但标记 needsConfirm，需发布者人工确认后再成行。
    needsConfirm = true;
  }

  if (!Array.isArray(action.participants)) action.participants = [];
  const thread = ensureThread(action.id);
  const already = action.participants.find((item) => item.userId === ctx.user.id);
  if (already) {
    // 重复接取不重复写系统消息，直接返回现状
    return { data: { action: present(action), messages: thread } };
  }

  const at = nowIso();
  const note = truncate(str(ctx.body.message).trim(), 200);
  action.participants.push({
    userId: ctx.user.id,
    username: ctx.user.username,
    at,
    ...(needsConfirm ? { needsConfirm: true } : {}),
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
    text: needsConfirm ? `${ctx.user.username} 接取了任务（信用受限，待发布人确认）` : `${ctx.user.username} 接取了任务`,
    at,
  };
  thread.push(message);
  store.save();

  return { data: { action: present(action), messages: thread } };
}

/**
 * 发布人人工确认受限档（信用 40–59）的接取：
 * - approve !== false：清掉 needsConfirm 并记 confirmedAt，之后对方才能提交回执计分；
 * - approve === false：把该接取者从参与者里移除（婉拒），席位释放。
 * 只有发布者能调用；没有待确认标记的接取者返回 409，避免重复确认刷消息。
 */
export function confirmParticipant(ctx) {
  const action = locate(ctx.params.id);
  if (!action) throw new ApiError(404, 'NOT_FOUND', '任务不存在');
  if (action.ownerId !== ctx.user.id) throw new ApiError(403, 'FORBIDDEN', '只有发布者可以确认接取');

  const userId = truncate(str(ctx.body.userId).trim(), 128);
  if (!userId) throw new ApiError(400, 'INVALID_USER_ID', 'userId 不能为空');

  const participants = Array.isArray(action.participants) ? action.participants : [];
  const index = participants.findIndex((item) => item.userId === userId);
  if (index === -1) throw new ApiError(404, 'PARTICIPANT_NOT_FOUND', '这个人没有接取该任务');
  if (!participants[index].needsConfirm) {
    throw new ApiError(409, 'NOT_PENDING', '这次接取不需要人工确认');
  }

  const approve = ctx.body.approve !== false;
  const at = nowIso();
  const thread = ensureThread(action.id);
  const name = participants[index].username || '接取者';

  if (approve) {
    participants[index] = { ...participants[index], needsConfirm: false, confirmedAt: at };
  } else {
    participants.splice(index, 1);
  }
  action.participants = participants;
  action.updatedAt = at;
  syncCurrent(action);

  thread.push({
    id: newId('m'),
    actionId: action.id,
    kind: 'system',
    authorId: ctx.user.id,
    authorName: ctx.user.username,
    text: approve ? `发布人也确认了 ${name} 的接取（信用受限档需人工确认）` : `发布人未通过 ${name} 的接取`,
    at,
  });
  store.save();

  return { data: { action: present(action), messages: thread, approved: approve } };
}
