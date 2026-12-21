/**
 * server/credit-rules.js 的类型声明：只给前端构建期用（tsc 通过它拿到类型，Vite 打包真正的 .js）。
 * 这里不写任何逻辑，逻辑只有 credit-rules.js 一份。
 */

export type SharedRole = 'host' | 'guest' | 'system';

export type CreditDeltaMap = {
  complete: number;
  'on-time': number;
  'streak-repair': number;
  'late-cancel': number;
  'no-show': number;
  'host-cancel': number;
  'errand-delivery': number;
  'errand-payment': number;
  'report-verified': number;
  'false-report': number;
};

export type SharedEventType = keyof CreditDeltaMap;

/** 结构化事件：比前端 CreditEvent 宽松，前端严格类型可直接传入。 */
export type SharedCreditEvent = {
  id?: string;
  actionId?: string;
  type: SharedEventType | string;
  delta?: number;
  at?: string;
  createdAt?: string;
  role?: SharedRole;
  counterpartId?: string;
  receiptId?: string;
  reversedAt?: string;
  reversalReason?: string;
};

export type SharedReceipt = {
  id: string;
  role: 'host' | 'guest';
  outcome: string;
  createdAt: string;
  userId?: string;
};

export type SharedAction = {
  id: string;
  date: string;
  time: string;
};

export type SharedTime = number | string | Date;

export declare const CREDIT_BASE: number;
export declare const CREDIT_MAX: number;
export declare const CREDIT_WINDOW_DAYS: number;
export declare const PAIR_COMPLETE_LIMIT: number;
export declare const PAIR_WINDOW_DAYS: number;
export declare const DAILY_POSITIVE_CAP: number;
export declare const ON_TIME_GRACE_MINUTES: number;
export declare const STREAK_REPAIR_COUNT: number;
export declare const CREDIT_WINDOW_MS: number;
export declare const PAIR_WINDOW_MS: number;
export declare const CREDIT_DELTA: CreditDeltaMap;

/** eventTime 只需要时间字段，调用方可以传任意带 at/createdAt 的对象。 */
export type SharedEventTime = {
  at?: string;
  createdAt?: string;
};

export declare function eventTime(event: SharedEventTime | null | undefined): number;
export declare function scoreCredit(
  events: readonly SharedCreditEvent[] | null | undefined,
  now?: SharedTime,
): number;
export declare function canGrantPositive(
  events: readonly SharedCreditEvent[] | null | undefined,
  type: SharedEventType,
  counterpartId: string | undefined,
  now?: SharedTime,
): boolean;
export declare function parseStartAt(date: unknown, time: unknown): Date | null;
export declare function confirmedReceiptPair(
  receipts: readonly SharedReceipt[] | null | undefined,
): { host: SharedReceipt; guest: SharedReceipt } | null;
export declare function receiptIsOnTime(action: SharedAction, guest: SharedReceipt): boolean;
export declare function receiptCreditTypes(
  action: SharedAction,
  receipts: readonly SharedReceipt[] | null | undefined,
  role: SharedRole,
  existingEvents: readonly SharedCreditEvent[] | null | undefined,
  now?: SharedTime,
): SharedEventType[];
