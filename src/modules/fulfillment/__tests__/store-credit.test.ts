import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FULFILLMENT_STORAGE_KEY } from '../store';
import { CREDIT_RULES, computeCredit } from '../logic';
import type { Receipt } from '../../../lib/types';
import type { CreditEventType } from '../types';
import { createMemoryStorage, installStorage } from '../../../lib/__tests__/memoryStorage';

/**
 * store 层的信用落盘：appendCredit（本机违约/违规直接记分）与
 * appendReceiptCredits（双方回执齐了才记分）。纯规则的边界在 credit.test.ts 里，
 * 这里只管「写没写进去、写了什么、会不会重复写」。
 *
 * store 有模块级缓存，每个用例都要 resetModules + 全新 localStorage。
 */
let storage: Storage;

beforeEach(() => {
  storage = createMemoryStorage();
  installStorage(storage);
  vi.resetModules();
});

afterEach(() => {
  installStorage(undefined);
});

async function loadStore() {
  return import('../store');
}

/** 在 import store 之前写入初始状态：store 首次 read() 会缓存，之后改 storage 不生效。 */
function seedEvents(events: unknown[]): void {
  storage.setItem(FULFILLMENT_STORAGE_KEY, JSON.stringify({ version: 1, threads: {}, events, schedules: {}, reminders: {} }));
}

function persistedEvents(): unknown[] {
  const raw = storage.getItem(FULFILLMENT_STORAGE_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw) as { events?: unknown[] };
  return parsed.events ?? [];
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 回执判定用的是真实当前时间（appendReceiptCredits 内部取 new Date()），
 * 所以行动开始时间要相对「现在」构造，否则用例会随运行日期漂移。
 */
function startFromNow(offsetMinutes: number) {
  const at = new Date(Date.now() + offsetMinutes * 60_000);
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

/** 构造一条 daysAgo 天前的本机事件（0 表示今天），用于验证防刷上限对历史记录同样生效。 */
function pastEvent(id: string, actionId: string, type: CreditEventType, daysAgo: number, counterpartId = 'user-host') {
  const at = new Date(Date.now() - daysAgo * 24 * 60 * 60_000).toISOString();
  return {
    id,
    actionId,
    type,
    delta: CREDIT_RULES[type],
    at,
    createdAt: at,
    role: 'guest',
    counterpartId,
    receiptId: `rc-${id}`,
  };
}

function receipt(role: 'host' | 'guest', overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: `rc-${role}`,
    outcome: 'done',
    attendees: 2,
    note: '',
    checklist: [],
    createdAt: new Date().toISOString(),
    role,
    source: role === 'host' ? 'manual' : 'meet',
    userId: `user-${role}`,
    ...overrides,
  };
}

describe('appendCredit：本机直接记分', () => {
  it('写入事件带 id、delta 取自共享规则、默认 role=system，并真的落盘', async () => {
    const store = await loadStore();

    const state = store.appendCredit('a1', 'no-show');
    expect(state.events).toHaveLength(1);

    const event = state.events[0];
    expect(event.id).toMatch(/^credit-/);
    expect(event.actionId).toBe('a1');
    expect(event.type).toBe('no-show');
    expect(event.delta).toBe(CREDIT_RULES['no-show']);
    expect(event.role).toBe('system');
    expect(Date.parse(event.createdAt)).not.toBeNaN();
    expect(event.at).toBe(event.createdAt);

    // 不只是内存态：localStorage 里也有，刷新页面不会丢
    expect(persistedEvents()).toHaveLength(1);
    expect(computeCredit(state.events, new Date())).toBe(40);
  });

  it('actionId 为空时什么都不写，返回原状态', async () => {
    const store = await loadStore();
    const before = store.loadFulfillment();

    const after = store.appendCredit('', 'no-show');
    expect(after).toBe(before);
    expect(after.events).toHaveLength(0);
    expect(persistedEvents()).toHaveLength(0);
  });

  it('显式传入 role / counterpartId / receiptId / createdAt 会原样保留', async () => {
    const store = await loadStore();
    const createdAt = '2026-12-21T10:00:00.000Z';

    const state = store.appendCredit('a1', 'late-cancel', {
      role: 'guest',
      counterpartId: 'user-host',
      receiptId: 'rc-guest',
      createdAt,
    });
    expect(state.events[0]).toMatchObject({
      role: 'guest',
      counterpartId: 'user-host',
      receiptId: 'rc-guest',
      createdAt,
      at: createdAt,
    });
  });

  it('多条事件按顺序追加，且每次都是新的 id', async () => {
    const store = await loadStore();

    store.appendCredit('a1', 'late-cancel');
    const state = store.appendCredit('a2', 'no-show');
    expect(state.events.map((event) => event.type)).toEqual(['late-cancel', 'no-show']);
    expect(new Set(state.events.map((event) => event.id)).size).toBe(2);
  });

  it('写入会通知订阅者', async () => {
    const store = await loadStore();
    const listener = vi.fn();
    store.subscribeFulfillment(listener);

    store.appendCredit('a1', 'no-show');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].events).toHaveLength(1);
  });
});

describe('appendReceiptCredits：双方回执齐了才记分', () => {
  it('单方回执不加分，返回同一个状态对象', async () => {
    const store = await loadStore();
    const before = store.loadFulfillment();
    const action = { id: 'a1', ...startFromNow(-60) };

    const after = store.appendReceiptCredits(action, [receipt('host')], 'host');
    expect(after).toBe(before);
    expect(after.events).toHaveLength(0);
    expect(persistedEvents()).toHaveLength(0);
  });

  it('有一方未成行（missed）时双方都不加分', async () => {
    const store = await loadStore();
    const action = { id: 'a1', ...startFromNow(-60) };

    const state = store.appendReceiptCredits(
      action,
      [receipt('host'), receipt('guest', { outcome: 'missed' })],
      'guest',
    );
    expect(state.events).toHaveLength(0);
  });

  it('双方 done：发起人与参与者各记完成+按时，counterpartId 是对方，receiptId 是参与者回执', async () => {
    const store = await loadStore();
    // 开始时间在 1 小时前，回执刚刚提交 → 落在 2 小时按时窗口内
    const action = { id: 'a1', ...startFromNow(-60) };
    const receipts = [receipt('host'), receipt('guest')];

    const hostState = store.appendReceiptCredits(action, receipts, 'host');
    expect(hostState.events.map((event) => event.type)).toEqual(['complete', 'on-time']);
    expect(hostState.events.every((event) => event.role === 'host')).toBe(true);
    expect(hostState.events.every((event) => event.counterpartId === 'user-guest')).toBe(true);
    expect(hostState.events.every((event) => event.receiptId === 'rc-guest')).toBe(true);
    expect(hostState.events.every((event) => event.actionId === 'a1')).toBe(true);

    const guestState = store.appendReceiptCredits(action, receipts, 'guest');
    expect(guestState.events).toHaveLength(4);
    const guestEvents = guestState.events.slice(2);
    expect(guestEvents.map((event) => event.type)).toEqual(['complete', 'on-time']);
    expect(guestEvents.every((event) => event.role === 'guest')).toBe(true);
    expect(guestEvents.every((event) => event.counterpartId === 'user-host')).toBe(true);

    // 60 + 3 + 1 + 3 + 1，两人各得 4 分
    expect(computeCredit(hostState.events.filter((event) => event.role === 'host'), new Date())).toBe(64);
    expect(computeCredit(guestState.events.filter((event) => event.role === 'guest'), new Date())).toBe(64);
    expect(persistedEvents()).toHaveLength(4);
  });

  it('同一份回执重复提交是幂等的，不会把完成分刷两遍', async () => {
    const store = await loadStore();
    const action = { id: 'a1', ...startFromNow(-60) };
    const receipts = [receipt('host'), receipt('guest')];

    const first = store.appendReceiptCredits(action, receipts, 'guest');
    expect(first.events.map((event) => event.type)).toEqual(['complete', 'on-time']);

    const second = store.appendReceiptCredits(action, receipts, 'guest');
    expect(second).toBe(first);
    expect(second.events).toHaveLength(2);
    expect(persistedEvents()).toHaveLength(2);
  });

  it('迟到超过 2 小时只记完成分，不记按时分', async () => {
    const store = await loadStore();
    // 开始时间在 5 小时前，回执现在才交 → 超出按时窗口
    const action = { id: 'a1', ...startFromNow(-300) };
    const receipts = [receipt('host'), receipt('guest')];

    const state = store.appendReceiptCredits(action, receipts, 'guest');
    expect(state.events.map((event) => event.type)).toEqual(['complete']);
  });

  it('开始时间解析不出来时不判按时，脏数据不会白送加分', async () => {
    const store = await loadStore();
    const action = { id: 'a1', date: '2026-02-31', time: '10:00' };

    const state = store.appendReceiptCredits(action, [receipt('host'), receipt('guest')], 'guest');
    expect(state.events.map((event) => event.type)).toEqual(['complete']);
  });

  it('非 host/guest 角色不记分', async () => {
    const store = await loadStore();
    const action = { id: 'a1', ...startFromNow(-60) };
    const before = store.loadFulfillment();

    // 'system' 是合法角色，但回执记分只认 host/guest，其它角色一律不记
    const after = store.appendReceiptCredits(action, [receipt('host'), receipt('guest')], 'system');
    expect(after).toBe(before);
    expect(after.events).toHaveLength(0);
  });

  it('本机已记满同搭档 2 次完成分后，第 3 次不再记完成分（7 天搭档窗口）', async () => {
    // 前两次成行在 5、6 天前：落在搭档窗口内，但不占今天的加分额度
    seedEvents([pastEvent('p1', 'old-1', 'complete', 5), pastEvent('p2', 'old-2', 'complete', 6)]);
    const store = await loadStore();
    const action = { id: 'a1', ...startFromNow(-60) };

    const state = store.appendReceiptCredits(action, [receipt('host'), receipt('guest')], 'guest');
    expect(state.events.slice(2).map((event) => event.type)).toEqual(['on-time']);
    // 60 + 3 + 3 + 1
    expect(computeCredit(state.events, new Date())).toBe(67);
  });

  it('搭档记录超出 7 天窗口后不再限制完成分', async () => {
    seedEvents([pastEvent('p1', 'old-1', 'complete', 8), pastEvent('p2', 'old-2', 'complete', 9)]);
    const store = await loadStore();
    const action = { id: 'a1', ...startFromNow(-60) };

    const state = store.appendReceiptCredits(action, [receipt('host'), receipt('guest')], 'guest');
    // 两次历史完成 + 本次完成 = 连续 3 次无违约，规则会顺带补一次修复奖励
    expect(state.events.slice(2).map((event) => event.type)).toEqual(['complete', 'on-time', 'streak-repair']);
  });

  it('当日 +9 额度用满后，store 层也不会再记完成分', async () => {
    // 今天已用 3+1+3+1 = 8 分（不同搭档，避开 7 天窗口限制）
    seedEvents([
      pastEvent('t1', 'old-1', 'complete', 0, 'user-a'),
      pastEvent('t2', 'old-1', 'on-time', 0, 'user-a'),
      pastEvent('t3', 'old-2', 'complete', 0, 'user-b'),
      pastEvent('t4', 'old-2', 'on-time', 0, 'user-b'),
    ]);
    const store = await loadStore();
    const action = { id: 'a1', ...startFromNow(-60) };

    const state = store.appendReceiptCredits(action, [receipt('host'), receipt('guest')], 'guest');
    expect(state.events.slice(4).map((event) => event.type)).toEqual(['on-time']);
    // 60 + 3 + 1 + 3 + 1 + 1
    expect(computeCredit(state.events, new Date())).toBe(69);
  });
});
