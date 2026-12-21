/**
 * 信用规则纯函数单测：基准分、90 天窗口、五档阈值、报酬金额解析、
 * 搭档去重与每日 +9 上限。不启动服务进程，直接测 server/handlers/credit.js。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CREDIT_INITIAL,
  CREDIT_DELTA,
  scoreCreditEvents,
  creditTierOf,
  rewardAmount,
  canGrantPositive,
} from '../handlers/credit.js';

const NOW = new Date('2026-12-21T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function ev(overrides = {}) {
  return {
    id: overrides.id ?? `c-${Math.random()}`,
    actionId: 'a1',
    type: overrides.type ?? 'complete',
    delta: overrides.delta ?? CREDIT_DELTA[overrides.type ?? 'complete'],
    createdAt: overrides.createdAt ?? NOW.toISOString(),
    at: overrides.createdAt ?? NOW.toISOString(),
    role: overrides.role ?? 'guest',
    ...(overrides.counterpartId ? { counterpartId: overrides.counterpartId } : {}),
    ...(overrides.reversedAt ? { reversedAt: overrides.reversedAt } : {}),
  };
}

test('基准分 60，计分 clamp 在 0~100', () => {
  assert.equal(scoreCreditEvents([], NOW), CREDIT_INITIAL);
  const hugeNeg = [ev({ type: 'no-show', delta: -20 }), ev({ type: 'no-show', delta: -20 }), ev({ type: 'no-show', delta: -20 })];
  assert.equal(scoreCreditEvents(hugeNeg, NOW), 0);
  const hugePos = Array.from({ length: 30 }, () => ev({ type: 'complete', delta: 3 }));
  assert.equal(scoreCreditEvents(hugePos, NOW), 100);
});

test('近 90 天滚动窗口：过期与未来事件不计分，撤销事件不计分', () => {
  const old = ev({ createdAt: new Date(NOW.getTime() - 100 * DAY_MS).toISOString() });
  const recent = ev({ id: 'recent', type: 'late-cancel', delta: -10, createdAt: new Date(NOW.getTime() - 10 * DAY_MS).toISOString() });
  const future = ev({ id: 'future', createdAt: new Date(NOW.getTime() + DAY_MS).toISOString() });
  const reversed = ev({ id: 'reversed', type: 'report-verified', delta: -30, reversedAt: NOW.toISOString() });
  assert.equal(scoreCreditEvents([old, recent, future, reversed], NOW), 50);
});

test('五档阈值与前端 creditTier 一致', () => {
  assert.equal(creditTierOf(90), 'excellent');
  assert.equal(creditTierOf(89), 'good');
  assert.equal(creditTierOf(70), 'good');
  assert.equal(creditTierOf(69), 'new');
  assert.equal(creditTierOf(60), 'new');
  assert.equal(creditTierOf(59), 'limited');
  assert.equal(creditTierOf(40), 'limited');
  assert.equal(creditTierOf(39), 'frozen');
});

test('报酬文字解析金额，解析不出按不限额（NaN）处理', () => {
  assert.equal(rewardAmount('15元帮忙取快递'), 15);
  assert.equal(rewardAmount('¥ 8.5 奶茶钱'), 8.5);
  assert.equal(rewardAmount('10块钱'), 10);
  assert.ok(Number.isNaN(rewardAmount('有空顺手带一下')));
});

test('同一搭档 7 天内最多计 2 次完成加分，第三次去重', () => {
  const counterpart = 'user-other';
  const e1 = ev({ id: 'p1', counterpartId: counterpart });
  const e2 = ev({ id: 'p2', counterpartId: counterpart, createdAt: new Date(NOW.getTime() - 2 * DAY_MS).toISOString() });
  assert.equal(canGrantPositive([e1, e2], 'complete', counterpart, NOW), false);
  assert.equal(canGrantPositive([e1], 'complete', counterpart, NOW), true);
  // 超出 7 天窗口后不再计入搭档频次
  const oldPair = ev({ id: 'old', counterpartId: counterpart, createdAt: new Date(NOW.getTime() - 8 * DAY_MS).toISOString() });
  assert.equal(canGrantPositive([oldPair], 'complete', counterpart, NOW), true);
});

test('每日正向加分上限 +9：超出当日上限拒绝，撤销事件不占额度', () => {
  const today = NOW.toISOString();
  // 已用 7 分（complete 3 + on-time 1 + complete 3），再 +3 会到 10 > 9 → 拒绝
  const used = [
    ev({ id: 'u1', createdAt: today }),
    ev({ id: 'u2', type: 'on-time', createdAt: today }),
    ev({ id: 'u3', createdAt: today }),
  ];
  assert.equal(canGrantPositive(used, 'complete', 'x', NOW), false);
  // +1 到 8 ≤ 9 → 放行
  assert.equal(canGrantPositive(used, 'on-time', 'x', NOW), true);
  // 撤销事件不计入当日已用额度
  const reversed = ev({ id: 'rev', createdAt: today, reversedAt: today });
  assert.equal(canGrantPositive([reversed], 'complete', 'x', NOW), true);
});
