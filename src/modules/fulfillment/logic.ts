import type { CreditEvent, CreditEventType, FulfillAction } from './types';

export const CREDIT_BASE = 100;
export const RESCHEDULE_CUTOFF_MINUTES = 120;
export const REMINDER_LEAD_MINUTES = 30;

const MINUTE_MS = 60_000;

// 规则写在代码里，界面直接引用同一份数字，避免文案和计算不一致。
export const CREDIT_RULES: Record<CreditEventType, number> = {
  complete: 2,
  'no-show': -20,
  'late-cancel': -10,
  'on-time': 1,
};

export const CREDIT_RULE_LABELS: Record<CreditEventType, string> = {
  complete: '完成一次同路',
  'no-show': '爽约（没有到场）',
  'late-cancel': '临时取消（距开始不足 2 小时）',
  'on-time': '按时到达',
};

/** 解析 YYYY-MM-DD + HH:mm，失败返回 null（不抛错）。 */
export function parseStartAt(date: string, time: string): Date | null {
  if (typeof date !== 'string' || typeof time !== 'string') return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);

  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  if (hours > 23 || minutes > 59) return null;

  const result = new Date(year, month - 1, day, hours, minutes, 0, 0);
  // 回读校验，挡掉 2026-02-31 这类不存在的日期。
  if (result.getFullYear() !== year || result.getMonth() !== month - 1 || result.getDate() !== day) return null;
  return result;
}

export function actionStartAt(action: FulfillAction): Date | null {
  return parseStartAt(action.date, action.time);
}

export function computeCredit(events: CreditEvent[]): number {
  const total = (events ?? []).reduce((sum, event) => {
    const delta = typeof event?.delta === 'number' && Number.isFinite(event.delta) ? event.delta : 0;
    return sum + delta;
  }, CREDIT_BASE);
  return Math.max(0, Math.min(100, Math.round(total)));
}

export function creditTier(score: number): { label: string; tone: 'good' | 'warn' | 'risk' } {
  if (score >= 90) return { label: '信用良好', tone: 'good' };
  if (score >= 70) return { label: '需要留意', tone: 'warn' };
  return { label: '受限', tone: 'risk' };
}

export function canReschedule(action: FulfillAction, now: Date = new Date()): { ok: boolean; reason?: string } {
  if (action.completed) return { ok: false, reason: '这次同路已完成，不需要再改期。' };
  if (action.joinStatus === 'cancelled') return { ok: false, reason: '这次同路已经取消，不能再改期。' };

  const start = actionStartAt(action);
  if (!start) return { ok: false, reason: '时间信息读不出来（需要 YYYY-MM-DD 和 HH:mm），暂时不能改期。' };

  const minutes = Math.round((start.getTime() - now.getTime()) / MINUTE_MS);
  if (minutes <= 0) return { ok: false, reason: '开始时间已经过去，不能再改期。' };
  if (minutes < RESCHEDULE_CUTOFF_MINUTES) {
    return { ok: false, reason: `距开始不足 2 小时（还剩 ${minutes} 分钟），不能改期。` };
  }
  return { ok: true };
}

export function cancelPolicy(action: FulfillAction, now: Date = new Date()): { ok: boolean; penalty: number; reason?: string } {
  if (action.completed) return { ok: false, penalty: 0, reason: '这次同路已完成，不需要取消。' };
  if (action.joinStatus === 'cancelled') return { ok: false, penalty: 0, reason: '这次同路已经取消过了。' };

  const start = actionStartAt(action);
  if (!start) return { ok: false, penalty: 0, reason: '时间信息读不出来（需要 YYYY-MM-DD 和 HH:mm），无法判断取消规则。' };

  const minutes = Math.round((start.getTime() - now.getTime()) / MINUTE_MS);
  if (minutes <= 0) {
    return { ok: false, penalty: 0, reason: '开始时间已过，不能取消；请用「标记爽约」记录这次没发生。' };
  }
  if (minutes < RESCHEDULE_CUTOFF_MINUTES) {
    const penalty = Math.abs(CREDIT_RULES['late-cancel']);
    return { ok: true, penalty, reason: `距开始不足 2 小时（还剩 ${minutes} 分钟）取消，信用分 -${penalty}。` };
  }
  return { ok: true, penalty: 0, reason: '距开始还有 2 小时以上，现在取消不扣信用分。' };
}

export function nextReminderAt(date: string, time: string): Date | null {
  const start = parseStartAt(date, time);
  if (!start) return null;
  return new Date(start.getTime() - REMINDER_LEAD_MINUTES * MINUTE_MS);
}

/** 持久化提醒的结构：at 为触发时间，fired 表示是否已经触发过。 */
export type ReminderRecord = { at: string; fired: boolean };

/** 拆分后的一条提醒，带上对应的行动 id。 */
export type ReminderItem = { actionId: string; at: string };

/**
 * 把持久化的提醒拆成「还没到点」和「已经错过」两组：
 * - upcoming：触发时间在未来，页面存活时用定时器负责弹出；
 * - missed：触发时间已过且未标记 fired，用于页面重开后的补提醒。
 * 时间解析失败或已标记 fired 的记录两边都不出现。
 */
export function splitReminders(
  reminders: Record<string, ReminderRecord | string> | null | undefined,
  now: Date = new Date(),
): { upcoming: ReminderItem[]; missed: ReminderItem[] } {
  const nowMs = now.getTime();
  const upcoming: ReminderItem[] = [];
  const missed: ReminderItem[] = [];

  if (!reminders) return { upcoming, missed };

  for (const [actionId, value] of Object.entries(reminders)) {
    // 兼容旧数据：提醒曾经被存成纯 ISO 字符串
    const record: ReminderRecord = typeof value === 'string' ? { at: value, fired: false } : value;
    if (typeof record.at !== 'string' || record.fired) continue;

    const time = new Date(record.at).getTime();
    if (Number.isNaN(time)) continue;

    const item: ReminderItem = { actionId, at: record.at };
    if (time > nowMs) upcoming.push(item);
    else missed.push(item);
  }

  const byAt = (a: ReminderItem, b: ReminderItem) => new Date(a.at).getTime() - new Date(b.at).getTime();
  return { upcoming: upcoming.sort(byAt), missed: missed.sort(byAt) };
}

export function formatRelative(iso: string, now: Date = new Date()): string {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return '时间未知';

  const diff = now.getTime() - target.getTime();
  const future = diff < 0;
  const abs = Math.abs(diff);
  const minutes = Math.floor(abs / MINUTE_MS);

  if (minutes < 1) return future ? '马上' : '刚刚';
  if (minutes < 60) return future ? `${minutes} 分钟后` : `${minutes} 分钟前`;
  if (minutes < 60 * 24) return future ? `${Math.floor(minutes / 60)} 小时后` : `${Math.floor(minutes / 60)} 小时前`;
  if (minutes < 60 * 24 * 30) return future ? `${Math.floor(minutes / 1440)} 天后` : `${Math.floor(minutes / 1440)} 天前`;

  const month = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  return `${target.getFullYear()}-${month}-${day}`;
}

/** 把剩余毫秒转成中文倒计时文案。 */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return '已经开始';
  const minutes = Math.floor(ms / MINUTE_MS);
  if (minutes < 60) return `还剩 ${Math.max(1, minutes)} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `还剩 ${hours} 小时 ${minutes % 60} 分`;
  return `还剩 ${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}
