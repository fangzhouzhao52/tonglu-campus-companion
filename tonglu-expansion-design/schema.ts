/**
 * 同路 · 衍生模块数据与状态草案
 * ------------------------------------------------------------------
 * 用途：配套「tonglu-expansion-design.html」的落地参考，本轮不参与构建。
 * 原则：
 *   1. 首版 src/App.tsx 中的 ActionItem 字段一个都不改名、不删除；
 *   2. 所有新增字段均为可选，旧 localStorage 数据无需改动即可读取；
 *   3. 完成回执（CompletionReceipt）是所有衍生模块唯一的事实源。
 *
 * 说明：首版没有导出类型，这里按现有实现原样镜像一份，接入时请以
 *      src/App.tsx:34-58 为准，避免两份定义漂移。
 */

export type Category = '办事同行' | '学习成长' | '运动游戏' | '安静陪伴';
export type Accent = 'lime' | 'peach' | 'blue' | 'lavender';
export type JoinStatus = 'none' | 'requested' | 'host';

/** 首版已有形态（镜像，勿单独修改） */
export type LegacyActionItem = {
  id: string;
  title: string;
  description: string;
  category: Category;
  date: string;
  time: string;
  location: string;
  meetingPoint: string;
  current: number;
  total: number;
  host: { name: string; initials: string; meta: string };
  mode: string;
  tags: string[];
  steps: string[];
  checklist: string[];
  accent: Accent;
  joinStatus: JoinStatus;
  userCreated?: boolean;
};

/** 补齐生命周期后的卡片整体状态 */
export type ActionStatus =
  | 'open' // 招募中
  | 'confirmed' // 人数已满，等待成行
  | 'live' // 已到约定时间
  | 'done' // 已提交完成回执
  | 'no_show' // 到点无人到场
  | 'cancelled' // 发起人取消
  | 'closed' // 发起人手动关闭 / 自动过期
  | 'archived'; // 归档，只读

/** 卡片增量：全部可选，不影响首版逻辑 */
export type ActionItem = LegacyActionItem & {
  status?: ActionStatus;
  /** 来源活动，用于「活动 → 卡」回流展示 */
  eventId?: string;
  template?: 'go_together' | 'see_together' | 'ask_together';
  /** 行前清单的实际勾选结果，替代首版组件内临时 state */
  checklistDone?: string[];
  seriesId?: string;
  sessionId?: string;
};

/* ------------------------------------------------------------------ */
/* 1. 完成回执：唯一事实源                                             */
/* ------------------------------------------------------------------ */

export type ReceiptOutcome = 'done' | 'no_show' | 'postponed' | 'cancelled';

export type CompletionReceipt = {
  id: string;
  actionId: string;
  hostId: string;
  outcome: ReceiptOutcome;
  /** 实际发生时间（ISO） */
  happenedAt: string;
  /** 实际到场人数，含发起人 */
  attendeeCount: number;
  /** 勾选过的清单项原文，便于跨卡片统计 */
  checklistDone: string[];
  /** 一句话感受，可空；始终默认私密 */
  note?: string;
  source: 'solo' | 'series' | 'event';
  visibility: 'private' | 'public';
  createdAt: string;
  /** 24 小时后锁定，禁止反复修改 */
  lockedAt?: string;
};

/** 回执填写流程（前端四步，可中途退出） */
export type ReceiptDraft = {
  step: 'outcome' | 'attendance' | 'checklist' | 'note';
  outcome?: ReceiptOutcome;
  attendeeCount?: number;
  checklistDone: string[];
  note: string;
};

/* ------------------------------------------------------------------ */
/* 2. 成长册：全部由回执派生，不单独存储                              */
/* ------------------------------------------------------------------ */

export type GrowthStats = {
  completedCount: number;
  companionCount: number; // 去重后的同行人数
  keepRate: number; // done / (done + no_show)，无数据时返回 1
  currentStreakWeeks: number;
};

export type GrowthEntry = {
  receipt: CompletionReceipt;
  action: ActionItem;
  monthKey: string; // 2026-12
};

/* ------------------------------------------------------------------ */
/* 3. 线下行动局：模板 → 场次 → 席位                                  */
/* ------------------------------------------------------------------ */

export type SeriesStatus = 'active' | 'paused' | 'ended';

export type ActionSeries = {
  id: string;
  title: string;
  category: Category;
  hostId: string;
  hostName: string;
  location: string;
  meetingPoint: string;
  weekday: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  defaultTime: string;
  capacity: number; // 硬上限 12
  steps: string[];
  checklist: string[];
  status: SeriesStatus;
  accent: Accent;
};

export type SessionStatus = 'draft' | 'open' | 'full' | 'live' | 'closed' | 'cancelled';
export type SeatStatus = 'applied' | 'confirmed' | 'waitlist' | 'checked_in' | 'no_show';

export type Seat = {
  userId: string;
  displayName: string;
  status: SeatStatus;
  appliedAt: string;
  checkedInAt?: string;
};

export type ActionSession = {
  id: string;
  seriesId: string;
  date: string;
  time: string;
  status: SessionStatus;
  /** 4 位签到码，每期重新生成 */
  checkinCode: string;
  seats: Seat[];
  receiptGeneratedAt?: string;
};

/* ------------------------------------------------------------------ */
/* 4. 活动：只做信息源，不做报名                                       */
/* ------------------------------------------------------------------ */

export type EventStatus = 'upcoming' | 'ongoing' | 'ended';

export type CampusEvent = {
  id: string;
  title: string;
  organizer: string;
  startAt: string;
  endAt: string;
  location: string;
  summary: string;
  sourceUrl?: string;
  status: EventStatus;
};

/* ------------------------------------------------------------------ */
/* 5. 讨论：单层、模板化、可采纳                                       */
/* ------------------------------------------------------------------ */

export type ThreadScope = 'action' | 'series' | 'topic';
export type ThreadStatus = 'open' | 'answered' | 'closed';

export type Thread = {
  id: string;
  scope: ThreadScope;
  refId: string;
  question: string;
  templateKey?: string;
  status: ThreadStatus;
  answerCount: number;
  acceptedPostId?: string;
  createdAt: string;
};

export type Post = {
  id: string;
  threadId: string;
  authorId: string;
  body: string;
  createdAt: string;
};

export type Report = {
  id: string;
  targetType: 'thread' | 'post';
  targetId: string;
  reason: '交易' | '代办' | '联系方式诱导' | '不当内容';
  status: 'pending' | 'handled';
  createdAt: string;
};

/* ------------------------------------------------------------------ */
/* 6. 排行榜：只排守约，只显示区间                                     */
/* ------------------------------------------------------------------ */

export type CreditKind = 'done' | 'on_time' | 'late_cancel' | 'no_show' | 'thanked';

export type CreditEvent = {
  id: string;
  userId: string;
  kind: CreditKind;
  delta: number;
  actionId?: string;
  receiptId?: string;
  createdAt: string;
  appealStatus?: 'none' | 'pending' | 'accepted';
};

export type CreditBand = '新同行' | '常同行' | '可靠同行' | '老路友';

export type CreditProfile = {
  userId: string;
  /** 内部使用，任何界面都不展示具体分数 */
  score: number;
  band: CreditBand;
  optOut: boolean;
  seasonId: string;
};

/* ------------------------------------------------------------------ */
/* 7. 存储与迁移                                                       */
/* ------------------------------------------------------------------ */

export const LEGACY_ACTIONS_KEY = 'tonglu-actions-v1';
export const ACTIONS_KEY = 'tonglu-actions-v2';
export const RECEIPTS_KEY = 'tonglu-receipts-v1';
export const SERIES_KEY = 'tonglu-series-v1';
export const SETTINGS_KEY = 'tonglu-settings-v1';

export type StorageV2 = {
  version: 2;
  actions: ActionItem[];
  receipts: CompletionReceipt[];
  series: ActionSeries[];
  sessions: ActionSession[];
  threads: Thread[];
  creditEvents: CreditEvent[];
  /** 演示数据与真实数据分离，退出演示时只清这一部分 */
  demoSeedIds: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * 从 v1 迁移：只补默认值，不改写用户已发布内容。
 * 旧数据缺少 status 时按 open 处理，缺少 checklistDone 时为空数组。
 */
export function migrateV1(raw: unknown): ActionItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((item) => {
    const action = item as unknown as LegacyActionItem;
    return {
      ...action,
      status: (action as ActionItem).status ?? 'open',
      checklistDone: (action as ActionItem).checklistDone ?? []
    };
  });
}

/** 读取顺序：v2 → v1 迁移 → 演示数据。任何一步失败都退回演示数据。 */
export function loadActionsSafely(demo: ActionItem[]): ActionItem[] {
  try {
    const v2 = localStorage.getItem(ACTIONS_KEY);
    if (v2) {
      const parsed = JSON.parse(v2);
      if (Array.isArray(parsed) && parsed.length) return parsed as ActionItem[];
    }
    const v1 = localStorage.getItem(LEGACY_ACTIONS_KEY);
    if (v1) {
      const migrated = migrateV1(JSON.parse(v1));
      if (migrated.length) return migrated;
    }
  } catch {
    // 本地存储不可用时继续使用演示数据
  }
  return demo;
}

/* ------------------------------------------------------------------ */
/* 8. 派生选择器（不落盘，运行时计算）                                 */
/* ------------------------------------------------------------------ */

export function deriveGrowthStats(receipts: CompletionReceipt[]): GrowthStats {
  const done = receipts.filter((item) => item.outcome === 'done');
  const noShow = receipts.filter((item) => item.outcome === 'no_show');
  const companions = done.reduce((sum, item) => sum + Math.max(0, item.attendeeCount - 1), 0);
  const denominator = done.length + noShow.length;
  return {
    completedCount: done.length,
    companionCount: companions,
    keepRate: denominator === 0 ? 1 : done.length / denominator,
    currentStreakWeeks: 0 // 需按 happenedAt 归周计算，首期不实现
  };
}

/** 由回执生成信用事件；同一 actionId 只生成一次，避免重复计分 */
export function receiptToCreditEvents(receipt: CompletionReceipt): CreditEvent[] {
  if (receipt.outcome === 'done') {
    return [
      {
        id: `credit-${receipt.id}-done`,
        userId: receipt.hostId,
        kind: 'done',
        delta: 10,
        actionId: receipt.actionId,
        receiptId: receipt.id,
        createdAt: receipt.createdAt,
        appealStatus: 'none'
      }
    ];
  }
  if (receipt.outcome === 'no_show') {
    return [
      {
        id: `credit-${receipt.id}-no-show`,
        userId: receipt.hostId,
        kind: 'no_show',
        delta: -15,
        actionId: receipt.actionId,
        receiptId: receipt.id,
        createdAt: receipt.createdAt,
        appealStatus: 'none'
      }
    ];
  }
  return [];
}

export function bandOf(completedCount: number): CreditBand {
  if (completedCount >= 20) return '老路友';
  if (completedCount >= 9) return '可靠同行';
  if (completedCount >= 3) return '常同行';
  return '新同行';
}

/* ------------------------------------------------------------------ */
/* 9. 卡片状态流转（供 reducer 使用）                                  */
/* ------------------------------------------------------------------ */

export type ActionEvent =
  | { type: 'CONFIRM' }
  | { type: 'CLOSE'; reason: 'manual' | 'expired' }
  | { type: 'START' }
  | { type: 'COMPLETE'; receipt: CompletionReceipt }
  | { type: 'CANCEL' }
  | { type: 'LOCK' };

const ALLOWED: Record<ActionStatus, ActionStatus[]> = {
  open: ['confirmed', 'closed', 'cancelled', 'live', 'archived'],
  confirmed: ['live', 'cancelled', 'done', 'no_show', 'archived'],
  live: ['done', 'no_show'],
  done: ['archived'],
  no_show: ['archived'],
  cancelled: ['archived'],
  closed: ['archived'],
  archived: []
};

export function canTransition(from: ActionStatus, to: ActionStatus): boolean {
  return ALLOWED[from].includes(to);
}

export function nextStatus(current: ActionStatus, event: ActionEvent): ActionStatus {
  switch (event.type) {
    case 'CONFIRM':
      return canTransition(current, 'confirmed') ? 'confirmed' : current;
    case 'CLOSE':
      return canTransition(current, 'closed') ? 'closed' : current;
    case 'START':
      return canTransition(current, 'live') ? 'live' : current;
    case 'COMPLETE':
      return event.receipt.outcome === 'done' ? 'done' : 'no_show';
    case 'CANCEL':
      return canTransition(current, 'cancelled') ? 'cancelled' : current;
    case 'LOCK':
      return 'archived';
    default:
      return current;
  }
}
