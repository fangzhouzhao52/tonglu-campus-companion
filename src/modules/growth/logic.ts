import type { ActionItem, Category, Receipt } from '../../lib/types';

export type CategoryBar = { name: Category; count: number; percent: number };

export type GrowthBadge = {
  id: string;
  name: string;
  description: string;
  earned: boolean;
  progress: string;
};

export type GrowthStats = {
  /** 留下回执的次数，含完成一部分 */
  completed: number;
  doneCount: number;
  partialCount: number;
  missedCount: number;
  hostCount: number;
  guestCount: number;
  categoryBars: CategoryBar[];
  topCategory?: { name: Category; count: number };
  month: {
    key: string;
    label: string;
    total: number;
    empty: boolean;
    longestNote?: { text: string; actionTitle: string };
    nextTry?: { title: string; date: string };
  };
  badges: GrowthBadge[];
};

export type ReceiptEntry = { action: ActionItem; receipt: Receipt };

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function receiptEntries(actions: ActionItem[]): ReceiptEntry[] {
  return actions
    .filter((action): action is ActionItem & { receipt: Receipt } => Boolean(action.receipt))
    .map((action) => ({ action, receipt: action.receipt }))
    .sort((a, b) => b.receipt.createdAt.localeCompare(a.receipt.createdAt));
}

function receivedInMonth(entry: ReceiptEntry, key: string) {
  const date = new Date(entry.receipt.createdAt);
  return !Number.isNaN(date.getTime()) && monthKey(date) === key;
}

function longestDoneStreak(entries: ReceiptEntry[]) {
  const ordered = [...entries].sort((a, b) => a.receipt.createdAt.localeCompare(b.receipt.createdAt));
  let best = 0;
  let current = 0;
  for (const entry of ordered) {
    if (entry.receipt.outcome === 'missed') {
      current = 0;
      continue;
    }
    current += 1;
    best = Math.max(best, current);
  }
  return best;
}

function checklistCleared(entry: ReceiptEntry) {
  const total = entry.action.checklist.length;
  return total > 0 && entry.receipt.checklist.length >= total;
}

function categoryBars(entries: ReceiptEntry[]): CategoryBar[] {
  const counts = new Map<Category, number>();
  for (const entry of entries) {
    if (entry.receipt.outcome === 'missed') continue;
    counts.set(entry.action.category, (counts.get(entry.action.category) ?? 0) + 1);
  }
  const max = Math.max(1, ...counts.values());
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count, percent: Math.round((count / max) * 100) }));
}

/**
 * 成长册只读回执与行动卡本身，不引入新的埋点数据。
 * 「下个月想试但还没做的一件」优先取还没留回执的近期卡片。
 */
export function buildGrowth(actions: ActionItem[], now: Date = new Date()): GrowthStats {
  const entries = receiptEntries(actions);
  const key = monthKey(now);
  const monthly = entries.filter((entry) => receivedInMonth(entry, key));
  const closed = entries.filter((entry) => entry.receipt.outcome !== 'missed');
  const doneCount = entries.filter((entry) => entry.receipt.outcome === 'done').length;
  const partialCount = entries.filter((entry) => entry.receipt.outcome === 'partial').length;
  const missedCount = entries.filter((entry) => entry.receipt.outcome === 'missed').length;
  const bars = categoryBars(entries);
  const longest = monthly
    .filter((entry) => entry.receipt.note)
    .sort((a, b) => b.receipt.note.length - a.receipt.note.length)[0];
  const pending = actions
    .filter((action) => !action.receipt && !action.cancelledAt)
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))[0];
  const checklistCount = entries.filter(checklistCleared).length;
  const quietCount = closed.filter((entry) => entry.action.category === '安静陪伴').length;
  const streak = longestDoneStreak(entries);
  const monthLabel = `${now.getMonth() + 1} 月`;

  return {
    completed: closed.length,
    doneCount,
    partialCount,
    missedCount,
    hostCount: entries.filter((entry) => entry.receipt.role === 'host').length,
    guestCount: entries.filter((entry) => entry.receipt.role === 'guest').length,
    categoryBars: bars,
    topCategory: bars[0] ? { name: bars[0].name, count: bars[0].count } : undefined,
    month: {
      key,
      label: monthLabel,
      total: monthly.length,
      empty: monthly.length === 0,
      longestNote: longest ? { text: longest.receipt.note, actionTitle: longest.action.title } : undefined,
      nextTry: pending ? { title: pending.title, date: pending.date } : undefined,
    },
    badges: [
      {
        id: 'first-step',
        name: '第一次出发',
        description: '完成第 1 次同行',
        earned: closed.length >= 1,
        progress: `${Math.min(closed.length, 1)}/1`,
      },
      {
        id: 'keep-word',
        name: '说到就到',
        description: '连续 4 次留下完成回执',
        earned: streak >= 4,
        progress: `${Math.min(streak, 4)}/4`,
      },
      {
        id: 'quiet-companion',
        name: '安静地陪着',
        description: '安静陪伴类完成 5 次',
        earned: quietCount >= 5,
        progress: `${Math.min(quietCount, 5)}/5`,
      },
      {
        id: 'checklist-clear',
        name: '把清单用完了',
        description: '清单 100% 勾选 3 次',
        earned: checklistCount >= 3,
        progress: `${Math.min(checklistCount, 3)}/3`,
      },
    ],
  };
}
