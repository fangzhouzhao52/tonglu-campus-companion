import type { CreditEvent, CreditEventType, FulfillAction } from './types';
// 规则的唯一实现在 server/credit-rules.js（纯函数，无 Node/浏览器依赖）：
// 前端在构建期打包这一份，服务端运行时直接 import，两端不可能各算一套。
import {
  CREDIT_BASE,
  CREDIT_DELTA,
  CREDIT_WINDOW_DAYS,
  DAILY_POSITIVE_CAP,
  PAIR_COMPLETE_LIMIT,
  PAIR_WINDOW_DAYS,
  canGrantPositive,
  confirmedReceiptPair,
  eventTime,
  parseStartAt,
  receiptCreditTypes,
  receiptIsOnTime,
  scoreCredit,
} from '../../../server/credit-rules.js';

export {
  CREDIT_BASE,
  CREDIT_WINDOW_DAYS,
  DAILY_POSITIVE_CAP,
  PAIR_COMPLETE_LIMIT,
  PAIR_WINDOW_DAYS,
  canGrantPositive,
  confirmedReceiptPair,
  parseStartAt,
  receiptCreditTypes,
  receiptIsOnTime,
};

export const RESCHEDULE_CUTOFF_MINUTES = 120;
export const REMINDER_LEAD_MINUTES = 30;

const MINUTE_MS = 60_000;

// 分值来自共享规则，界面文案留在这里（纯展示用）。
export const CREDIT_RULES: Record<CreditEventType, number> = CREDIT_DELTA;

export const CREDIT_RULE_LABELS: Record<CreditEventType, string> = {
  complete: '双方确认完成一次同路',
  'on-time': '双方确认按时到达',
  'streak-repair': '连续 3 次无违约修复奖励',
  'late-cancel': '临时取消（距开始不足 2 小时）',
  'no-show': '爽约（没有到场）',
  'host-cancel': '发布人取消已有人接取的任务',
  'errand-delivery': '跑腿未按约送达',
  'errand-payment': '临时加价或拖欠报酬',
  'report-verified': '举报核实成立',
  'false-report': '恶意虚假举报',
};

export function actionStartAt(action: FulfillAction): Date | null {
  return parseStartAt(action.date, action.time);
}

export function creditEventTime(event: Pick<CreditEvent, 'createdAt' | 'at'>): number {
  return eventTime(event);
}

/** 近 90 天滚动窗口计分：窗口外与未来事件不计分，被撤销的事件不计分，clamp 0~100。 */
export function computeCredit(events: CreditEvent[], now: Date = new Date()): number {
  return scoreCredit(events, now);
}

/**
 * 合并本机与云端事件：云端为准。
 * 云端回执请求超时但服务端其实已写入时，本机也会留一份事件；两者 id 不同，
 * 只按 id 去重会把同一次完成算两遍，所以同一「行动 + 类型 + 角色」的本机记录一律让位给云端。
 */
export function mergeCreditEventLists(local: CreditEvent[], incoming: CreditEvent[]): CreditEvent[] {
  const cloudKeys = new Set(incoming.map((event) => `${event.actionId}|${event.type}|${event.role}`));
  const kept = (local ?? []).filter((event) => !cloudKeys.has(`${event.actionId}|${event.type}|${event.role}`));
  return [...kept, ...incoming];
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
