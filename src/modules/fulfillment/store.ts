import { CREDIT_RULES, confirmedReceiptPair, mergeCreditEventLists, receiptCreditTypes } from './logic';
import type { ReminderRecord, ReminderItem } from './logic';
import type { ActionItem, Receipt } from '../../lib/types';
import type { CreditEvent, CreditEventType, CreditRole, MessageKind, SchedulePatch, ThreadMessage } from './types';

export const FULFILLMENT_STORAGE_KEY = 'tonglu-fulfillment-v1';

export type FulfillmentState = {
  version: 1;
  threads: Record<string, ThreadMessage[]>;
  events: CreditEvent[];
  schedules: Record<string, SchedulePatch>;
  // 提醒按行动 id 存放：{ at: 触发时间 ISO, fired: 是否已触发 }
  reminders: Record<string, ReminderRecord>;
};

type Listener = (state: FulfillmentState) => void;

const listeners = new Set<Listener>();
let cache: FulfillmentState | null = null;

function emptyState(): FulfillmentState {
  return { version: 1, threads: {}, events: [], schedules: {}, reminders: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMessage(value: unknown): value is ThreadMessage {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && typeof value.actionId === 'string' && typeof value.text === 'string' && typeof value.at === 'string' && (value.kind === 'system' || value.kind === 'me');
}

function normalizeCreditEvent(value: unknown): CreditEvent | null {
  if (!isRecord(value)) return null;
  const types: CreditEventType[] = [
    'complete', 'no-show', 'late-cancel', 'on-time', 'streak-repair',
    'errand-delivery', 'errand-payment', 'host-cancel', 'report-verified', 'false-report',
  ];
  const at = typeof value.at === 'string' ? value.at : typeof value.createdAt === 'string' ? value.createdAt : '';
  if (typeof value.id !== 'string' || typeof value.actionId !== 'string' || typeof value.delta !== 'number' || !at || !types.includes(value.type as CreditEventType)) return null;
  const role: CreditRole = value.role === 'host' || value.role === 'guest' ? value.role : 'system';
  return {
    id: value.id,
    actionId: value.actionId,
    type: value.type as CreditEventType,
    delta: value.delta,
    at,
    createdAt: typeof value.createdAt === 'string' && value.createdAt ? value.createdAt : at,
    role,
    counterpartId: typeof value.counterpartId === 'string' ? value.counterpartId : undefined,
    receiptId: typeof value.receiptId === 'string' ? value.receiptId : undefined,
    reason: typeof value.reason === 'string' ? value.reason : undefined,
    reversedAt: typeof value.reversedAt === 'string' ? value.reversedAt : undefined,
    reversalReason: typeof value.reversalReason === 'string' ? value.reversalReason : undefined,
  };
}

function isSchedulePatch(value: unknown): value is SchedulePatch {
  if (!isRecord(value)) return false;
  return typeof value.date === 'string' && typeof value.time === 'string' && typeof value.at === 'string';
}

/** 兼容旧的纯字符串提醒（老版本把 reminders 存成 Record<string, ISO 字符串>）。 */
function normalizeReminder(value: unknown): ReminderRecord | null {
  if (typeof value === 'string') {
    return value ? { at: value, fired: false } : null;
  }
  if (!isRecord(value)) return null;
  if (typeof value.at !== 'string' || !value.at) return null;
  return { at: value.at, fired: value.fired === true };
}

function normalize(raw: unknown): FulfillmentState {
  const next = emptyState();
  if (!isRecord(raw)) return next;

  if (isRecord(raw.threads)) {
    for (const [actionId, list] of Object.entries(raw.threads)) {
      if (!Array.isArray(list)) continue;
      const messages = list.filter(isMessage);
      if (messages.length) next.threads[actionId] = messages;
    }
  }
  if (Array.isArray(raw.events)) next.events = raw.events.map(normalizeCreditEvent).filter((event): event is CreditEvent => event !== null);
  if (isRecord(raw.schedules)) {
    for (const [actionId, patch] of Object.entries(raw.schedules)) {
      if (isSchedulePatch(patch)) next.schedules[actionId] = patch;
    }
  }
  if (isRecord(raw.reminders)) {
    for (const [actionId, value] of Object.entries(raw.reminders)) {
      const record = normalizeReminder(value);
      if (record) next.reminders[actionId] = record;
    }
  }
  return next;
}

function read(): FulfillmentState {
  if (cache) return cache;
  cache = emptyState();
  try {
    const raw = localStorage.getItem(FULFILLMENT_STORAGE_KEY);
    if (raw) cache = normalize(JSON.parse(raw));
  } catch {
    // 存储被禁用或数据损坏时退回内存态，不影响页面渲染。
    cache = emptyState();
  }
  return cache;
}

function emit(state: FulfillmentState) {
  listeners.forEach((listener) => listener(state));
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function loadFulfillment(): FulfillmentState {
  return read();
}

export function saveFulfillment(state: FulfillmentState): FulfillmentState {
  cache = state;
  try {
    localStorage.setItem(FULFILLMENT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 写入失败时只保留内存副本，界面会提示「仅本机/仅当前页面」。
  }
  emit(state);
  return state;
}

export function subscribeFulfillment(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function appendMessage(actionId: string, kind: MessageKind, text: string): FulfillmentState {
  const state = read();
  const trimmed = text.trim();
  if (!actionId || !trimmed) return state;

  const message: ThreadMessage = {
    id: makeId('msg'),
    actionId,
    kind,
    text: trimmed,
    at: new Date().toISOString(),
  };
  return saveFulfillment({
    ...state,
    threads: { ...state.threads, [actionId]: [...(state.threads[actionId] ?? []), message] },
  });
}

export function appendCredit(
  actionId: string,
  type: CreditEventType,
  options: { role?: CreditRole; createdAt?: string; counterpartId?: string; receiptId?: string } = {},
): FulfillmentState {
  const state = read();
  if (!actionId) return state;

  const createdAt = options.createdAt ?? new Date().toISOString();
  const event: CreditEvent = {
    id: makeId('credit'),
    actionId,
    type,
    delta: CREDIT_RULES[type],
    at: createdAt,
    createdAt,
    role: options.role ?? 'system',
    counterpartId: options.counterpartId,
    receiptId: options.receiptId,
  };
  return saveFulfillment({ ...state, events: [...state.events, event] });
}

/** 双方回执都确认完成后才加分；同一参与者的同一回执只记一次。 */
export function appendReceiptCredits(
  action: Pick<ActionItem, 'id' | 'date' | 'time'>,
  receipts: Receipt[],
  role: CreditRole,
): FulfillmentState {
  let state = read();
  const pair = confirmedReceiptPair(receipts);
  const types = receiptCreditTypes(action, receipts, role, state.events);
  if (!pair || !types.length) return state;
  const counterpartId = role === 'host' ? pair.guest.userId : pair.host.userId;
  const createdAt = new Date().toISOString();
  const events = types.map((type) => ({
    id: makeId('credit'),
    actionId: action.id,
    type,
    delta: CREDIT_RULES[type],
    at: createdAt,
    createdAt,
    role,
    counterpartId,
    receiptId: pair.guest.id,
  }));
  state = saveFulfillment({ ...state, events: [...state.events, ...events] });
  return state;
}

/**
 * 合并云端事件：先按 id 去重，再让云端覆盖本机的同「行动 + 类型 + 角色」记录。
 * 云端回执请求超时但服务端已写入时，本机也留了一份；只按 id 去重会把同一次完成算两遍。
 */
export function mergeCreditEvents(incoming: unknown[]): FulfillmentState {
  const state = read();
  const normalized = incoming.map(normalizeCreditEvent).filter((event): event is CreditEvent => event !== null);
  const ids = new Set(state.events.map((event) => event.id));
  const additions = normalized.filter((event) => !ids.has(event.id));
  if (!additions.length) return state;
  const events = mergeCreditEventLists(state.events, additions);
  if (events.length === state.events.length && events.every((event, index) => event === state.events[index])) return state;
  return saveFulfillment({ ...state, events });
}

export function setSchedule(actionId: string, patch: SchedulePatch): FulfillmentState {
  const state = read();
  if (!actionId) return state;
  return saveFulfillment({ ...state, schedules: { ...state.schedules, [actionId]: patch } });
}

/** at 传 null 表示清除该行动的提醒排期（保留旧签名，等价于 clearReminder）。 */
export function setReminder(actionId: string, at: string | null): FulfillmentState {
  if (!at) return clearReminder(actionId);
  return scheduleReminder(actionId, at);
}

/**
 * 排期一条提醒并写进本地存储。
 * 同一行动重复排期会覆盖时间；但「已触发且时间没变」的记录保持不变，
 * 避免每次打开页面都把已经提醒过的条目标回未触发，反复补提醒。
 */
export function scheduleReminder(actionId: string, atISO: string): FulfillmentState {
  const state = read();
  if (!actionId || typeof atISO !== 'string' || !atISO) return state;

  const existing = state.reminders[actionId];
  if (existing && existing.at === atISO) return state;

  return saveFulfillment({
    ...state,
    reminders: { ...state.reminders, [actionId]: { at: atISO, fired: false } },
  });
}

/** 读取全部提醒记录（返回副本，避免调用方误改内存态）。 */
export function listReminders(): Record<string, ReminderRecord> {
  return { ...read().reminders };
}

/** 清除某个行动的提醒排期。 */
export function clearReminder(actionId: string): FulfillmentState {
  const state = read();
  if (!actionId || !state.reminders[actionId]) return state;

  const reminders = { ...state.reminders };
  delete reminders[actionId];
  return saveFulfillment({ ...state, reminders });
}

/** 列出「已到点但还没标记触发」的提醒，按时间从早到晚排序。 */
export function listDueReminders(now: Date = new Date()): ReminderItem[] {
  const nowMs = now.getTime();
  const due: ReminderItem[] = [];

  for (const [actionId, record] of Object.entries(read().reminders)) {
    if (record.fired) continue;
    const time = new Date(record.at).getTime();
    if (Number.isNaN(time) || time > nowMs) continue;
    due.push({ actionId, at: record.at });
  }

  return due.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

/** 把某条提醒标记为已触发，之后不会再出现在「错过的提醒」里。 */
export function markReminderFired(actionId: string): FulfillmentState {
  const state = read();
  const existing = actionId ? state.reminders[actionId] : undefined;
  if (!existing || existing.fired) return state;

  return saveFulfillment({
    ...state,
    reminders: { ...state.reminders, [actionId]: { at: existing.at, fired: true } },
  });
}
