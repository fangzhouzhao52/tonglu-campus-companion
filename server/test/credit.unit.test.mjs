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
import { parseStartAt, receiptCreditTypes, receiptIsOnTime } from '../credit-rules.js';

const NOW = new Date('2026-12-21T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function ev(overrides = {}) {
  return {
    id: overrides.id ?? `c-${Math.random()}`,
    actionId: overrides.actionId ?? 'a1',
    type: overrides.type ?? 'complete',
    delta: overrides.delta ?? CREDIT_DELTA[overrides.type ?? 'complete'],
    createdAt: overrides.createdAt ?? NOW.toISOString(),
    at: overrides.createdAt ?? NOW.toISOString(),
    role: overrides.role ?? 'guest',
    ...(overrides.counterpartId ? { counterpartId: overrides.counterpartId } : {}),
    ...(overrides.receiptId ? { receiptId: overrides.receiptId } : {}),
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

/* ===== 共享判定链 receiptCreditTypes：前端与线上服务端调用的是同一个函数 ===== */

// 用不带时区后缀的本地时间，避免「按时 = 开始后 2 小时内」的判定随机器时区漂移
const R_NOW = new Date('2026-12-21T12:00:00');
const R_ACTION = { id: 'a1', date: '2026-12-21', time: '10:00' };

function rc(role, overrides = {}) {
  return {
    id: `rc-${role}`,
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

test('双方回执判定：单方/未成行/系统角色不记分，双方 done 记完成与按时', () => {
  assert.deepEqual(receiptCreditTypes(R_ACTION, [rc('host')], 'host', [], R_NOW), []);
  assert.deepEqual(receiptCreditTypes(R_ACTION, [rc('host'), rc('guest', { outcome: 'missed' })], 'guest', [], R_NOW), []);
  assert.deepEqual(receiptCreditTypes(R_ACTION, [rc('host'), rc('guest')], 'system', [], R_NOW), []);
  assert.deepEqual(receiptCreditTypes(R_ACTION, [rc('host'), rc('guest')], 'guest', [], R_NOW), ['complete', 'on-time']);
  // 迟到超过 2 小时：只记完成，不记按时
  const late = [rc('host'), rc('guest', { createdAt: '2026-12-21T13:00:00' })];
  assert.deepEqual(receiptCreditTypes(R_ACTION, late, 'guest', [], R_NOW), ['complete']);
});

test('同一回执不重复记分；搭档 7 天内计满 2 次后不再记完成分', () => {
  const receipts = [rc('host'), rc('guest')];
  const dup = [ev({ id: 'd1', actionId: 'a1', receiptId: 'rc-guest', counterpartId: 'user-host', createdAt: '2026-12-21T11:00:00' })];
  assert.deepEqual(receiptCreditTypes(R_ACTION, receipts, 'guest', dup, R_NOW), []);

  const paired = [
    ev({ id: 'p1', actionId: 'old-1', receiptId: 'r1', counterpartId: 'user-host', createdAt: '2026-12-19T12:00:00' }),
    ev({ id: 'p2', actionId: 'old-2', receiptId: 'r2', counterpartId: 'user-host', createdAt: '2026-12-18T12:00:00' }),
  ];
  assert.deepEqual(receiptCreditTypes(R_ACTION, receipts, 'guest', paired, R_NOW), ['on-time']);

  // 同一批记录超出 7 天窗口后不再限制完成分
  const aged = paired.map((item) => ({ ...item, createdAt: item.createdAt.replace('2026-12-1', '2026-12-0') }));
  assert.ok(receiptCreditTypes(R_ACTION, receipts, 'guest', aged, R_NOW).includes('complete'));
});

test('每日 +9 上限：额度只剩 1 分时完成分被拒、按时分放行，且不会凭空多算连续守约', () => {
  const today = '2026-12-21T09:00:00';
  const used = [
    ev({ id: 'u1', actionId: 'old-1', receiptId: 'r1', counterpartId: 'user-a', createdAt: today }),
    ev({ id: 'u2', actionId: 'old-1', type: 'on-time', delta: 1, receiptId: 'r1', counterpartId: 'user-a', createdAt: today }),
    ev({ id: 'u3', actionId: 'old-2', receiptId: 'r2', counterpartId: 'user-b', createdAt: today }),
    ev({ id: 'u4', actionId: 'old-2', type: 'on-time', delta: 1, receiptId: 'r2', counterpartId: 'user-b', createdAt: today }),
    // 历史里已有 2 次完成：若完成分被拒，连续数仍是 2，不该触发 +2 修复奖励
    ev({ id: 'u5', actionId: 'old-3', receiptId: 'r3', counterpartId: 'user-c', createdAt: '2026-12-19T09:00:00' }),
    ev({ id: 'u6', actionId: 'old-4', receiptId: 'r4', counterpartId: 'user-d', createdAt: '2026-12-18T09:00:00' }),
    ev({ id: 'u7', actionId: 'old-5', receiptId: 'r5', counterpartId: 'user-e', createdAt: '2026-12-17T09:00:00' }),
  ];
  // 当日已用 3+1+3+1 = 8 分
  assert.deepEqual(receiptCreditTypes(R_ACTION, [rc('host'), rc('guest')], 'guest', used, R_NOW), ['on-time']);
});

test('连续 3 次无违约给修复奖励，违约会中断计数，撤销事件不占额度也不计搭档次数', () => {
  const two = [
    ev({ id: 's1', actionId: 'old-1', receiptId: 'r1', counterpartId: 'user-x', createdAt: '2026-12-19T09:00:00' }),
    ev({ id: 's2', actionId: 'old-2', receiptId: 'r2', counterpartId: 'user-y', createdAt: '2026-12-18T09:00:00' }),
  ];
  assert.deepEqual(receiptCreditTypes(R_ACTION, [rc('host'), rc('guest')], 'guest', two, R_NOW), ['complete', 'on-time', 'streak-repair']);

  const broken = [
    ...two,
    ev({ id: 'n1', actionId: 'old-3', type: 'no-show', delta: -20, createdAt: '2026-12-20T09:00:00' }),
  ];
  assert.ok(!receiptCreditTypes(R_ACTION, [rc('host'), rc('guest')], 'guest', broken, R_NOW).includes('streak-repair'));

  const today = '2026-12-21T09:00:00';
  const reversedPair = [
    ev({ id: 'v1', actionId: 'old-1', receiptId: 'x1', counterpartId: 'user-host', createdAt: today, reversedAt: today }),
    ev({ id: 'v2', actionId: 'old-2', receiptId: 'x2', counterpartId: 'user-host', createdAt: today, reversedAt: today }),
  ];
  assert.ok(receiptCreditTypes(R_ACTION, [rc('host'), rc('guest')], 'guest', reversedPair, R_NOW).includes('complete'));
});

test('开始时间解析不出来时不判按时，脏数据不会白送加分', () => {
  const broken = { id: 'a2', date: '2026-02-31', time: '10:00' };
  assert.deepEqual(receiptCreditTypes(broken, [rc('host'), rc('guest')], 'guest', [], R_NOW), ['complete']);
  assert.equal(receiptIsOnTime(broken, rc('guest')), false);
  assert.equal(receiptIsOnTime({ id: 'a3', date: '', time: '' }, rc('guest')), false);
  // 回执没有 createdAt 时同样不判按时
  assert.equal(receiptIsOnTime(R_ACTION, rc('guest', { createdAt: '' })), false);
});

/* ===== parseStartAt：日期/时间解析边界，前端建卡校验与服务端按时判定共用同一份实现 ===== */

test('parseStartAt：合法输入按本地时间解析，容忍一位数小时与首尾空格', () => {
  const parsed = parseStartAt('2026-12-21', '10:30');
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 11);
  assert.equal(parsed.getDate(), 21);
  assert.equal(parsed.getHours(), 10);
  assert.equal(parsed.getMinutes(), 30);
  assert.equal(parsed.getSeconds(), 0);
  assert.equal(parsed.getMilliseconds(), 0);

  const loose = parseStartAt(' 2026-12-21 ', ' 9:05 ');
  assert.equal(loose?.getHours(), 9);
  assert.equal(loose?.getMinutes(), 5);
  assert.ok(parseStartAt('2026-12-21', '0:00'), '零点合法');
  assert.ok(parseStartAt('2026-12-21', '23:59'), '当日最后一分钟合法');
});

test('parseStartAt：不存在的日期与越界字段返回 null，不抛错也不静默进位', () => {
  assert.equal(parseStartAt('2026-02-31', '10:00'), null, '2 月没有 31 日');
  assert.equal(parseStartAt('2026-02-30', '10:00'), null, '2026 年 2 月只有 28 天');
  assert.equal(parseStartAt('2026-02-29', '10:00'), null, '2026 不是闰年');
  assert.ok(parseStartAt('2024-02-29', '10:00'), '2024 是闰年，2 月 29 日合法');
  assert.equal(parseStartAt('2100-02-29', '10:00'), null, '整百年不闰');
  assert.equal(parseStartAt('2026-04-31', '10:00'), null, '4 月没有 31 日');
  assert.equal(parseStartAt('2026-00-10', '10:00'), null, '月份 0 越界');
  assert.equal(parseStartAt('2026-13-10', '10:00'), null, '月份 13 越界');
  assert.equal(parseStartAt('2026-12-00', '10:00'), null, '日 0 越界');
  assert.equal(parseStartAt('2026-12-32', '10:00'), null, '日 32 越界');
  assert.equal(parseStartAt('2026-12-21', '24:00'), null, '小时 24 越界');
  assert.equal(parseStartAt('2026-12-21', '10:60'), null, '分钟 60 越界');
});

test('parseStartAt：格式不对或非字符串一律 null', () => {
  assert.equal(parseStartAt('2026/12/21', '10:00'), null, '不接受斜杠分隔');
  assert.equal(parseStartAt('2026-1-1', '10:00'), null, '月/日必须两位');
  assert.equal(parseStartAt('26-12-21', '10:00'), null, '年必须四位');
  assert.equal(parseStartAt('2026-12-21', '10:00:00'), null, '不接受秒');
  assert.equal(parseStartAt('2026-12-21', '上午10:00'), null);
  assert.equal(parseStartAt('2026-12-21T10:00', '10:00'), null);
  assert.equal(parseStartAt('', ''), null);
  assert.equal(parseStartAt(undefined, undefined), null);
  assert.equal(parseStartAt(null, '10:00'), null);
  assert.equal(parseStartAt('2026-12-21', null), null);
  assert.equal(parseStartAt(20261221, 1000), null, '数字类型不接受');
  assert.equal(parseStartAt(['2026-12-21'], '10:00'), null);
  assert.equal(parseStartAt({ toString: () => '2026-12-21' }, '10:00'), null, '不走隐式 toString');
});
