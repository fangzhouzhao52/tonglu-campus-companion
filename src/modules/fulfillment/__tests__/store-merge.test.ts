import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FULFILLMENT_STORAGE_KEY } from '../store';
import { computeCredit } from '../logic';
import { createMemoryStorage, installStorage } from '../../../lib/__tests__/memoryStorage';

/**
 * store 内部有模块级缓存，每个用例都要 resetModules + 全新 localStorage，
 * 否则上一个用例写入的事件会被下一个用例读到。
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

function seedEvents(events: unknown[]): void {
  storage.setItem(FULFILLMENT_STORAGE_KEY, JSON.stringify({ version: 1, threads: {}, events, schedules: {}, reminders: {} }));
}

function cloudEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c_cloud_1',
    actionId: 'a1',
    type: 'complete',
    delta: 3,
    at: '2026-12-21T10:00:00.000Z',
    createdAt: '2026-12-21T10:00:00.000Z',
    role: 'guest',
    counterpartId: 'u_host',
    receiptId: 'rc_1',
    ...overrides,
  };
}

describe('mergeCreditEvents：云端为准，不双计', () => {
  it('本机已记过同一次完成时，云端事件覆盖本机那条', async () => {
    seedEvents([
      {
        id: 'credit-local-1',
        actionId: 'a1',
        type: 'complete',
        delta: 3,
        at: '2026-12-21T10:00:05.000Z',
        createdAt: '2026-12-21T10:00:05.000Z',
        role: 'guest',
      },
    ]);
    const store = await loadStore();

    const state = store.mergeCreditEvents([cloudEvent()]);
    expect(state.events).toHaveLength(1);
    expect(state.events[0].id).toBe('c_cloud_1');
    // 60 + 3，而不是 60 + 3 + 3
    expect(computeCredit(state.events, new Date('2026-12-21T12:00:00Z'))).toBe(63);
  });

  it('同一份云端事件重复合并是幂等的', async () => {
    seedEvents([]);
    const store = await loadStore();

    const first = store.mergeCreditEvents([cloudEvent()]);
    expect(first.events).toHaveLength(1);
    const second = store.mergeCreditEvents([cloudEvent()]);
    expect(second.events).toHaveLength(1);
    expect(second).toBe(first);
  });

  it('本机其它行动/类型/角色的记录都保留', async () => {
    seedEvents([
      { id: 'l1', actionId: 'a2', type: 'complete', delta: 3, at: '2026-12-20T10:00:00.000Z', createdAt: '2026-12-20T10:00:00.000Z', role: 'guest' },
      { id: 'l2', actionId: 'a1', type: 'late-cancel', delta: -10, at: '2026-12-20T11:00:00.000Z', createdAt: '2026-12-20T11:00:00.000Z', role: 'guest' },
      { id: 'l3', actionId: 'a1', type: 'complete', delta: 3, at: '2026-12-20T12:00:00.000Z', createdAt: '2026-12-20T12:00:00.000Z', role: 'host' },
    ]);
    const store = await loadStore();

    const state = store.mergeCreditEvents([cloudEvent()]);
    expect(state.events.map((event) => event.id)).toEqual(['l1', 'l2', 'l3', 'c_cloud_1']);
  });

  it('非法云端条目被丢弃，不影响本机记录', async () => {
    seedEvents([
      { id: 'l1', actionId: 'a2', type: 'complete', delta: 3, at: '2026-12-20T10:00:00.000Z', createdAt: '2026-12-20T10:00:00.000Z', role: 'guest' },
    ]);
    const store = await loadStore();

    const state = store.mergeCreditEvents([{ id: 'bad' }, null, '不是对象', cloudEvent({ type: 'boost' })]);
    expect(state.events.map((event) => event.id)).toEqual(['l1']);
  });
});
