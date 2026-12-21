import { describe, expect, it } from 'vitest';
import { CREDIT_BASE, computeCredit, creditTier, creditTierKey, rewardAmount, receiptCreditTypes } from '../logic';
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
