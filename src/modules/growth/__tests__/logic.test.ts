import { describe, expect, it } from 'vitest';
import type { ActionItem, Receipt } from '../../../lib/types';
import { buildGrowth, receiptEntries } from '../logic';

function action(overrides: Partial<ActionItem> & { id: string; category: ActionItem['category'] }): ActionItem {
  return {
    id: overrides.id,
    title: overrides.title ?? `行动 ${overrides.id}`,
    description: '',
    category: overrides.category,
    date: overrides.date ?? '2026-12-10',
    time: overrides.time ?? '19:00',
    location: '图书馆',
    meetingPoint: '一层大厅',
    current: 2,
    total: 3,
    host: { name: '林同学', initials: '林', meta: '' },
    mode: '一起办',
    tags: [],
    steps: [],
    checklist: overrides.checklist ?? ['校园卡', '水杯'],
    accent: 'lime',
    joinStatus: 'none',
    receipt: overrides.receipt,
  };
}

function receipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: overrides.id ?? `rc-${Math.random().toString(36).slice(2, 6)}`,
    outcome: overrides.outcome ?? 'done',
    attendees: overrides.attendees ?? 2,
    note: overrides.note ?? '',
    checklist: overrides.checklist ?? [],
    createdAt: overrides.createdAt ?? '2026-12-12T10:00:00.000Z',
    role: overrides.role ?? 'guest',
    source: overrides.source ?? 'meet',
  };
}

describe('buildGrowth', () => {
  it('没有回执时给出空成长册', () => {
    const growth = buildGrowth([action({ id: 'a', category: '学习成长' })], new Date('2026-12-14T10:00:00'));
    expect(growth.completed).toBe(0);
    expect(growth.month.empty).toBe(true);
    expect(growth.badges.every((badge) => !badge.earned)).toBe(true);
    expect(growth.month.nextTry?.title).toBe('行动 a');
  });

  it('按回执统计完成分布与徽章', () => {
    const actions = [
      action({ id: 'a', category: '安静陪伴', receipt: receipt({ note: '安静地读完一章', checklist: [0, 1] }) }),
      action({ id: 'b', category: '安静陪伴', receipt: receipt({ outcome: 'partial' }) }),
      action({ id: 'c', category: '办事同行', receipt: receipt({ outcome: 'missed', createdAt: '2026-12-13T10:00:00.000Z' }) }),
    ];
    const growth = buildGrowth(actions, new Date('2026-12-13T12:00:00'));
    expect(growth.completed).toBe(2);
    expect(growth.doneCount).toBe(1);
    expect(growth.partialCount).toBe(1);
    expect(growth.missedCount).toBe(1);
    expect(growth.topCategory).toEqual({ name: '安静陪伴', count: 2 });
    expect(growth.categoryBars[0].percent).toBe(100);
    expect(growth.month.total).toBe(3);
    expect(growth.month.longestNote?.text).toBe('安静地读完一章');
    expect(growth.badges.find((badge) => badge.id === 'first-step')?.earned).toBe(true);
    expect(growth.badges.find((badge) => badge.id === 'checklist-clear')?.earned).toBe(false);
  });

  it('连续回执中断后重新计数', () => {
    const actions = [
      action({ id: 'a', category: '运动游戏', receipt: receipt({ id: 'r1', createdAt: '2026-12-01T10:00:00.000Z' }) }),
      action({ id: 'b', category: '运动游戏', receipt: receipt({ id: 'r2', createdAt: '2026-12-02T10:00:00.000Z' }) }),
      action({ id: 'c', category: '运动游戏', receipt: receipt({ id: 'r3', outcome: 'missed', createdAt: '2026-12-03T10:00:00.000Z' }) }),
      action({ id: 'd', category: '运动游戏', receipt: receipt({ id: 'r4', createdAt: '2026-12-04T10:00:00.000Z' }) }),
      action({ id: 'e', category: '运动游戏', receipt: receipt({ id: 'r5', createdAt: '2026-12-05T10:00:00.000Z' }) }),
      action({ id: 'f', category: '运动游戏', receipt: receipt({ id: 'r6', createdAt: '2026-12-06T10:00:00.000Z' }) }),
      action({ id: 'g', category: '运动游戏', receipt: receipt({ id: 'r7', createdAt: '2026-12-07T10:00:00.000Z' }) }),
    ];
    const growth = buildGrowth(actions, new Date('2026-12-07T12:00:00'));
    expect(growth.badges.find((badge) => badge.id === 'keep-word')?.earned).toBe(true);
  });

  it('只按回执时间划分月份', () => {
    const actions = [
      action({ id: 'a', category: '学习成长', receipt: receipt({ createdAt: '2026-11-30T10:00:00.000Z' }) }),
      action({ id: 'b', category: '学习成长', receipt: receipt({ createdAt: '2026-12-01T10:00:00.000Z' }) }),
    ];
    const growth = buildGrowth(actions, new Date('2026-12-02T10:00:00'));
    expect(growth.month.total).toBe(1);
    expect(receiptEntries(actions)).toHaveLength(2);
  });
});
