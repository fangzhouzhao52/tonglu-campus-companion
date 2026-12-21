import type { ActionItem, Receipt, ReceiptOutcome } from '../../lib/types';

export type ActionStatus =
  | 'recruiting'
  | 'full'
  | 'checkin'
  | 'ongoing'
  | 'confirm'
  | 'closed'
  | 'cancelled'
  | 'expired';

export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  recruiting: '报名中',
  full: '已约满',
  checkin: '待签到',
  ongoing: '进行中',
  confirm: '待确认',
  closed: '已完结',
  cancelled: '已取消',
  expired: '已归档',
};

export const RECEIPT_OUTCOME_LABELS: Record<ReceiptOutcome, string> = {
  done: '完成了',
  partial: '完成了一部分',
  missed: '没成行',
};

const HOUR = 60 * 60 * 1000;
const CHECKIN_WINDOW = 2 * HOUR;
const CONFIRM_WINDOW = 24 * HOUR;

/** 行动卡开始时间；日期或时间不合法时返回 null。 */
export function actionStartAt(action: Pick<ActionItem, 'date' | 'time'>): Date | null {
  const start = new Date(`${action.date}T${action.time}:00`);
  return Number.isNaN(start.getTime()) ? null : start;
}

/**
 * 状态由回执与时间共同推导，不再单独维护布尔值。
 * 回执存在即视为「已完结」，具体文案由 receipt.outcome 决定。
 */
export function actionStatus(
  action: Pick<ActionItem, 'date' | 'time' | 'current' | 'total' | 'receipt' | 'cancelledAt'>,
  now: Date = new Date(),
): ActionStatus {
  if (action.cancelledAt) return 'cancelled';
  if (action.receipt) return 'closed';
  const start = actionStartAt(action);
  if (!start) return 'recruiting';
  const time = now.getTime();
  const startTime = start.getTime();
  if (time < startTime - CHECKIN_WINDOW) return action.current >= action.total ? 'full' : 'recruiting';
  if (time < startTime) return 'checkin';
  if (time < startTime + CHECKIN_WINDOW) return 'ongoing';
  if (time < startTime + CONFIRM_WINDOW) return 'confirm';
  return 'expired';
}

export function statusLabel(action: Pick<ActionItem, 'date' | 'time' | 'current' | 'total' | 'receipt' | 'cancelledAt'>, now?: Date) {
  const status = actionStatus(action, now);
  if (status === 'closed' && action.receipt) return RECEIPT_OUTCOME_LABELS[action.receipt.outcome];
  return ACTION_STATUS_LABELS[status];
}

export type ReceiptInput = {
  outcome: ReceiptOutcome;
  attendees: number;
  note: string;
  checklist?: number[];
  role: 'host' | 'guest';
  source: 'meet' | 'manual' | 'legacy';
  createdAt?: string;
  userId?: string;
};

function clampAttendees(value: number, total: number) {
  const safeTotal = Number.isFinite(total) ? Math.max(1, Math.round(total)) : 1;
  const safeValue = Number.isFinite(value) ? Math.round(value) : 1;
  return Math.min(safeTotal, Math.max(1, safeValue));
}

export function createReceipt(input: ReceiptInput, total: number): Receipt {
  return {
    id: `rc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    outcome: input.outcome,
    attendees: clampAttendees(input.attendees, total),
    note: input.note.trim().slice(0, 40),
    checklist: [...new Set((input.checklist ?? []).filter((index) => Number.isInteger(index) && index >= 0))],
    createdAt: input.createdAt ?? new Date().toISOString(),
    role: input.role,
    source: input.source,
    userId: input.userId,
  };
}

export function sanitizeReceipt(raw: unknown, total: number): Receipt | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Record<string, unknown>;
  const outcome: ReceiptOutcome = item.outcome === 'done' || item.outcome === 'partial' || item.outcome === 'missed'
    ? item.outcome
    : 'done';
  const createdAt = typeof item.createdAt === 'string' && !Number.isNaN(new Date(item.createdAt).getTime())
    ? item.createdAt
    : new Date().toISOString();
  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `rc-legacy-${createdAt}`,
    outcome,
    attendees: clampAttendees(typeof item.attendees === 'number' ? item.attendees : total, total),
    note: typeof item.note === 'string' ? item.note.trim().slice(0, 40) : '',
    checklist: Array.isArray(item.checklist)
      ? [...new Set(item.checklist.filter((index): index is number => Number.isInteger(index) && index >= 0))]
      : [],
    createdAt,
    role: item.role === 'host' ? 'host' : 'guest',
    source: item.source === 'meet' || item.source === 'manual' ? item.source : 'legacy',
    userId: typeof item.userId === 'string' && item.userId ? item.userId : undefined,
  };
}

/**
 * 旧数据里只有 completed/report 两个字段，迁移时补一张「已完成」回执，
 * 保证上线后成长册与战报仍能读到历史记录。
 */
export function receiptFromLegacy(
  action: Pick<ActionItem, 'id' | 'total' | 'current' | 'completed' | 'report' | 'completedAt' | 'userCreated'>,
): Receipt | undefined {
  if (!action.completed) return undefined;
  const createdAt = action.completedAt ? new Date(`${action.completedAt}T12:00:00`).toISOString() : new Date().toISOString();
  return {
    id: `rc-legacy-${action.id}`,
    outcome: 'done',
    attendees: clampAttendees(action.current, action.total),
    note: (action.report ?? '').trim().slice(0, 40),
    checklist: [],
    createdAt,
    role: action.userCreated ? 'host' : 'guest',
    source: 'legacy',
  };
}

/** 战报标题：按回执结果给一句可读的动作，不使用感受形容词。 */
export function receiptHeadline(receipt: Receipt) {
  if (receipt.outcome === 'done') return `今天，${receipt.attendees} 个人一起把这件事办了`;
  if (receipt.outcome === 'partial') return '今天办了一部分，剩下的下次继续';
  return '这次没成行，先把它记下来';
}

export function receiptDate(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '今天';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** 供复制、分享用的纯文本战报。 */
export function receiptText(action: Pick<ActionItem, 'title' | 'date' | 'time' | 'location'>, receipt: Receipt) {
  const lines = [
    '【同路战报】',
    action.title,
    `${receiptDate(receipt.createdAt)} · ${action.location}`,
    `${receipt.attendees} 人到场 · ${RECEIPT_OUTCOME_LABELS[receipt.outcome]}`,
  ];
  if (receipt.note) lines.push(`“${receipt.note}”`);
  lines.push('—— 同路·校园同行');
  return lines.join('\n');
}
