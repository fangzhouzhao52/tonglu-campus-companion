import { describe, expect, it } from 'vitest';
import {
  CREDIT_BASE,
  DAILY_POSITIVE_CAP,
  PAIR_COMPLETE_LIMIT,
  computeCredit,
  creditTier,
  creditTierKey,
  mergeCreditEventLists,
  rewardAmount,
  receiptCreditTypes,
} from '../logic';
import type { CreditEvent } from '../types';
import type { Receipt } from '../../../lib/types';

const NOW = new Date('2026-12-21T12:00:00');

function event(overrides: Partial<CreditEvent> = {}): CreditEvent {
  return {
    id: overrides.id ?? `event-${Math.random()}`,
    actionId: 'a1',
    type: 'complete',
    delta: 3,
    at: '2026-12-20T12:00:00',
    createdAt: '2026-12-20T12:00:00',
    role: 'guest',
    ...overrides,
  };
}

function receipt(role: 'host' | 'guest', overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: `receipt-${role}`,
    outcome: 'done',
    attendees: 2,
    note: '',
    checklist: [],
    createdAt: '2026-12-21T10:30:00',
    role,
    source: role === 'host' ? 'manual' : 'meet',
    userId: `user-${role}`,
    ...overrides,
  };
}

const action = { id: 'a1', date: '2026-12-21', time: '10:00' };

describe('信用基准、等级与90天窗口', () => {
  it('新用户60分，五档边界准确', () => {
    expect(CREDIT_BASE).toBe(60);
    expect(computeCredit([], NOW)).toBe(60);
    expect(creditTier(90).label).toBe('信用优秀');
    expect(creditTier(70).label).toBe('信用良好');
    expect(creditTier(60).label).toBe('新手期');
    expect(creditTier(40).label).toBe('受限');
    expect(creditTier(39).label).toBe('冻结');
  });

  it('旧违约保留记录但不计分，未来事件也不计分', () => {
    const events = [
      event({ id: 'old', type: 'no-show', delta: -20, at: '2026-09-01T12:00:00', createdAt: '2026-09-01T12:00:00' }),
      event({ id: 'recent', type: 'late-cancel', delta: -10, at: '2026-12-01T12:00:00', createdAt: '2026-12-01T12:00:00' }),
      event({ id: 'future', delta: 3, at: '2027-01-01T12:00:00', createdAt: '2027-01-01T12:00:00' }),
    ];
    expect(computeCredit(events, NOW)).toBe(50);
    expect(events).toHaveLength(3);
  });
});

describe('双方回执与连续守约奖励', () => {
  it('单方回执、非双方完成都不产生加分', () => {
    expect(receiptCreditTypes(action, [receipt('host')], 'host', [], NOW)).toEqual([]);
    expect(receiptCreditTypes(action, [receipt('host'), receipt('guest', { outcome: 'missed' })], 'guest', [], NOW)).toEqual([]);
  });

  it('双方完成后记完成+3，按时到达另记+1', () => {
    expect(receiptCreditTypes(action, [receipt('host'), receipt('guest')], 'guest', [], NOW)).toEqual(['complete', 'on-time']);
  });

  it('同一回执不重复加分，第三次连续完成追加修复奖励', () => {
    const receipts = [receipt('host'), receipt('guest')];
    expect(receiptCreditTypes(action, receipts, 'guest', [event({ receiptId: 'receipt-guest' })], NOW)).toEqual([]);
    const history = [
      event({ id: 'c1', actionId: 'old-1', receiptId: 'r1' }),
      event({ id: 'c2', actionId: 'old-2', receiptId: 'r2' }),
    ];
    expect(receiptCreditTypes(action, receipts, 'guest', history, NOW)).toEqual(['complete', 'on-time', 'streak-repair']);
  });

  it('违约会中断连续完成计数', () => {
    const history = [
      event({ id: 'c1', actionId: 'old-1' }),
      event({ id: 'n1', actionId: 'old-2', type: 'no-show', delta: -20, createdAt: '2026-12-20T13:00:00', at: '2026-12-20T13:00:00' }),
      event({ id: 'c2', actionId: 'old-3', createdAt: '2026-12-20T14:00:00', at: '2026-12-20T14:00:00' }),
    ];
    expect(receiptCreditTypes(action, [receipt('host'), receipt('guest')], 'guest', history, NOW)).not.toContain('streak-repair');
  });
});

describe('撤销事件、档位键与报酬解析', () => {
  it('已撤销的事件留档但不计分', () => {
    const events = [
      event({ id: 'good', delta: 3 }),
      event({ id: 'reversed', type: 'report-verified', delta: -30, reversedAt: '2026-12-21T11:00:00', reversalReason: '举报不成立' }),
    ];
    expect(computeCredit(events, NOW)).toBe(63);
  });

  it('档位键与服务端五档阈值一致', () => {
    expect(creditTierKey(90)).toBe('excellent');
    expect(creditTierKey(70)).toBe('good');
    expect(creditTierKey(60)).toBe('new');
    expect(creditTierKey(40)).toBe('limited');
    expect(creditTierKey(39)).toBe('frozen');
  });

  it('报酬文字解析金额，解析不出按不限额处理', () => {
    expect(rewardAmount('15元帮忙取快递')).toBe(15);
    expect(rewardAmount('¥ 8.5 奶茶钱')).toBe(8.5);
    expect(Number.isNaN(rewardAmount('有空顺手带一下'))).toBe(true);
  });
});

describe('本机路径同样受搭档频次与每日上限约束', () => {
  const receipts = [receipt('host'), receipt('guest')];

  it('同一搭档 7 天内已计满 2 次完成分后，不再记完成分（按时分仍按额度判定）', () => {
    expect(PAIR_COMPLETE_LIMIT).toBe(2);
    const history = [
      event({ id: 'p1', actionId: 'old-1', receiptId: 'r1', createdAt: '2026-12-19T12:00:00', at: '2026-12-19T12:00:00', counterpartId: 'user-host' }),
      event({ id: 'p2', actionId: 'old-2', receiptId: 'r2', createdAt: '2026-12-18T12:00:00', at: '2026-12-18T12:00:00', counterpartId: 'user-host' }),
    ];
    expect(receiptCreditTypes(action, receipts, 'guest', history, NOW)).toEqual(['on-time']);
  });

  it('超出 7 天窗口的搭档记录不再限制完成加分', () => {
    const history = [
      event({ id: 'o1', actionId: 'old-1', receiptId: 'r1', createdAt: '2026-12-13T12:00:00', at: '2026-12-13T12:00:00', counterpartId: 'user-host' }),
      event({ id: 'o2', actionId: 'old-2', receiptId: 'r2', createdAt: '2026-12-12T12:00:00', at: '2026-12-12T12:00:00', counterpartId: 'user-host' }),
    ];
    expect(receiptCreditTypes(action, receipts, 'guest', history, NOW)).toContain('complete');
  });

  it('当日额度只剩 1 分时，完成分被拒、按时分放行', () => {
    expect(DAILY_POSITIVE_CAP).toBe(9);
    const today = '2026-12-21T09:00:00';
    const history = [
      event({ id: 'd1', actionId: 'old-1', receiptId: 'r1', createdAt: today, at: today, counterpartId: 'user-x' }),
      event({ id: 'd2', actionId: 'old-1', type: 'on-time', delta: 1, receiptId: 'r1', createdAt: today, at: today, counterpartId: 'user-x' }),
      event({ id: 'd3', actionId: 'old-2', receiptId: 'r2', createdAt: today, at: today, counterpartId: 'user-y' }),
      event({ id: 'd4', actionId: 'old-2', type: 'on-time', delta: 1, receiptId: 'r2', createdAt: today, at: today, counterpartId: 'user-y' }),
    ];
    // 已用 8 分：complete(+3) 会到 11 被拒；on-time(+1) 正好到 9 放行
    expect(receiptCreditTypes(action, receipts, 'guest', history, NOW)).toEqual(['on-time']);
  });

  it('被撤销的事件不占当日额度、也不计搭档次数', () => {
    const today = '2026-12-21T09:00:00';
    const history = [
      event({ id: 'v1', actionId: 'old-1', receiptId: 'x1', createdAt: today, at: today, counterpartId: 'user-host', reversedAt: today, reversalReason: '申诉成立' }),
      event({ id: 'v2', actionId: 'old-2', receiptId: 'x2', createdAt: today, at: today, counterpartId: 'user-host', reversedAt: today }),
    ];
    expect(receiptCreditTypes(action, receipts, 'guest', history, NOW)).toContain('complete');
  });

  it('完成分被拒时不会凭空多算一次连续守约', () => {
    const today = '2026-12-21T09:00:00';
    // 当日已用 8 分，且历史里已有 2 次完成：完成分被拒后连续数仍是 2，不该触发 +2 修复奖励
    const history = [
      event({ id: 's1', actionId: 'old-1', receiptId: 'r1', createdAt: '2026-12-19T09:00:00', at: '2026-12-19T09:00:00', counterpartId: 'user-a' }),
      event({ id: 's2', actionId: 'old-2', receiptId: 'r2', createdAt: '2026-12-18T09:00:00', at: '2026-12-18T09:00:00', counterpartId: 'user-b' }),
      event({ id: 's3', actionId: 'old-3', type: 'on-time', delta: 1, receiptId: 'r3', createdAt: today, at: today, counterpartId: 'user-c' }),
      event({ id: 's4', actionId: 'old-4', receiptId: 'r4', createdAt: today, at: today, counterpartId: 'user-d' }),
      event({ id: 's5', actionId: 'old-5', receiptId: 'r5', createdAt: today, at: today, counterpartId: 'user-e' }),
      event({ id: 's6', actionId: 'old-5', type: 'on-time', delta: 1, receiptId: 'r5', createdAt: today, at: today, counterpartId: 'user-e' }),
      event({ id: 's7', actionId: 'old-6', receiptId: 'r6', createdAt: today, at: today, counterpartId: 'user-f' }),
    ];
    const types = receiptCreditTypes(action, receipts, 'guest', history, NOW);
    expect(types).not.toContain('complete');
    expect(types).not.toContain('streak-repair');
  });
});

describe('云端事件合并：同一行动+类型+角色以云端为准', () => {
  it('超时回退造成的本机重复记录被云端覆盖，不会双计', () => {
    const local = [event({ id: 'local-1', actionId: 'a1', type: 'complete', role: 'guest', delta: 3 })];
    const cloud = [event({ id: 'cloud-1', actionId: 'a1', type: 'complete', role: 'guest', delta: 3 })];
    const merged = mergeCreditEventLists(local, cloud);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe('cloud-1');
    expect(computeCredit(merged, NOW)).toBe(63);
  });

  it('不同行动、不同类型、不同角色的本机记录都保留', () => {
    const local = [
      event({ id: 'l1', actionId: 'a1', type: 'complete', role: 'guest' }),
      event({ id: 'l2', actionId: 'a2', type: 'complete', role: 'guest' }),
      event({ id: 'l3', actionId: 'a1', type: 'late-cancel', role: 'guest', delta: -10 }),
      event({ id: 'l4', actionId: 'a1', type: 'complete', role: 'host' }),
    ];
    const cloud = [event({ id: 'c1', actionId: 'a1', type: 'complete', role: 'guest' })];
    expect(mergeCreditEventLists(local, cloud).map((item) => item.id)).toEqual(['l2', 'l3', 'l4', 'c1']);
  });
});
