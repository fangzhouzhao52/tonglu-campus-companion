import type { ActionItem, Receipt } from '../../lib/types';
import type { CreditEvent, CreditEventType, CreditRole, FulfillAction } from './types';

export const CREDIT_BASE = 60;
export const RESCHEDULE_CUTOFF_MINUTES = 120;
export const REMINDER_LEAD_MINUTES = 30;

const MINUTE_MS = 60_000;

// 规则写在代码里，界面直接引用同一份数字，避免文案和计算不一致。
export const CREDIT_RULES: Record<CreditEventType, number> = {
  complete: 3,
  'on-time': 1,
  'streak-repair': 2,
  'late-cancel': -10,
  'no-show': -20,
  'host-cancel': -15,
  'errand-delivery': -15,
  'errand-payment': -25,
  'report-verified': -30,
  'false-report': -10,
};

export const CREDIT_RULE_LABELS: Record<CreditEventType, string> = {
  complete: '双方确认完成一次同路',
  'on-time': '双方确认按时到达',
  'streak-repair': '连续 3 次无违约修复奖励',
  'late-cancel': '临时取消（距开始不足 2 小时）',
  'no-show': '爽约（没有到场）',
  'host-cancel': '发起人取消已有参与者的卡',
  'errand-delivery': '跑腿未按约送达',
  'errand-payment': '临时加价或拖欠报酬',
  'report-verified': '举报核实成立',
  'false-report': '恶意虚假举报',
};

export const CREDIT_WINDOW_DAYS = 90;
const DAY_MS = 24 * 60 * MINUTE_MS;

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

export function creditEventTime(event: Pick<CreditEvent, 'createdAt' | 'at'>): number {
  const value = event.createdAt || event.at;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

export function computeCredit(events: CreditEvent[], now: Date = new Date()): number {
  const nowMs = now.getTime();
  const cutoff = nowMs - CREDIT_WINDOW_DAYS * DAY_MS;
  const total = (events ?? []).reduce((sum, event) => {
    const at = creditEventTime(event);
    if (event.reversedAt || !at || at < cutoff || at > nowMs) return sum;
    const delta = typeof event?.delta === 'number' && Number.isFinite(event.delta) ? event.delta : 0;
    return sum + delta;
  }, CREDIT_BASE);
  return Math.max(0, Math.min(100, Math.round(total)));
}

type ReceiptCredit = Pick<Receipt, 'id' | 'role' | 'outcome' | 'createdAt' | 'userId'>;

export function confirmedReceiptPair(receipts: ReceiptCredit[] | undefined): { host: ReceiptCredit; guest: ReceiptCredit } | null {
  const host = (receipts ?? []).find((receipt) => receipt.role === 'host');
  const guest = (receipts ?? []).find((receipt) => receipt.role === 'guest');
  return host && guest ? { host, guest } : null;
}

/** 按时以参与者的碰头回执为准：不晚于开始后的两小时。 */
export function receiptIsOnTime(action: Pick<ActionItem, 'date' | 'time'>, guest: ReceiptCredit): boolean {
  const start = parseStartAt(action.date, action.time);
  const confirmedAt = new Date(guest.createdAt).getTime();
  return Boolean(start && !Number.isNaN(confirmedAt) && confirmedAt <= start.getTime() + 2 * 60 * MINUTE_MS);
}

/** 双方均确认完成后，为当前角色生成应有的事件类型；已有同回执记录时不重复加分。 */
export function receiptCreditTypes(
  action: Pick<ActionItem, 'id' | 'date' | 'time'>,
  receipts: ReceiptCredit[] | undefined,
  role: CreditRole,
  existingEvents: CreditEvent[],
  now: Date = new Date(),
): CreditEventType[] {
  if (role !== 'host' && role !== 'guest') return [];
  const pair = confirmedReceiptPair(receipts);
  if (!pair || pair.host.outcome !== 'done' || pair.guest.outcome !== 'done') return [];
  const already = existingEvents.some((event) => event.actionId === action.id && event.type === 'complete' && event.role === role
    && (event.receiptId ? event.receiptId === pair.guest.id : true));
  if (already) return [];

  const types: CreditEventType[] = ['complete'];
  if (receiptIsOnTime(action, pair.guest)) types.push('on-time');

  const nowMs = now.getTime();
  const history = existingEvents
    .filter((event) => creditEventTime(event) <= nowMs)
    .sort((a, b) => creditEventTime(a) - creditEventTime(b));
  let lastNegative = -1;
  history.forEach((event, index) => { if (event.delta < 0) lastNegative = index; });
  const completedSinceNegative = history.slice(lastNegative + 1).filter((event) => event.type === 'complete').length + 1;
  if (completedSinceNegative > 0 && completedSinceNegative % 3 === 0) types.push('streak-repair');
  return types;
}

export function creditTier(score: number): { label: string; tone: 'good' | 'warn' | 'risk' } {
  if (score >= 90) return { label: '信用优秀', tone: 'good' };
  if (score >= 70) return { label: '信用良好', tone: 'good' };
  if (score >= 60) return { label: '新手期', tone: 'warn' };
  if (score >= 40) return { label: '受限', tone: 'risk' };
  return { label: '冻结', tone: 'risk' };
}

/** 档位键，与服务端 creditTierOf 五档一致，用于本地申请前拦截。 */
export function creditTierKey(score: number): 'excellent' | 'good' | 'new' | 'limited' | 'frozen' {
  if (score >= 90) return 'excellent';
  if (score >= 70) return 'good';
  if (score >= 60) return 'new';
  if (score >= 40) return 'limited';
  return 'frozen';
}

/** 从报酬文字解析金额（元）；解析不出返回 NaN，按「不限额」处理。 */
export function rewardAmount(text: string | undefined): number {
  const match = String(text ?? '').match(/(\d+(?:\.\d+)?)\s*(?:元|块)|¥\s*(\d+(?:\.\d+)?)/);
  return match ? Number(match[1] ?? match[2]) : Number.NaN;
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
