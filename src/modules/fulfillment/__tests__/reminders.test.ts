import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitReminders } from '../logic';
import { FULFILLMENT_STORAGE_KEY } from '../store';
import { createMemoryStorage, installStorage } from '../../../lib/__tests__/memoryStorage';

/**
 * 每次测试都用全新的 localStorage 与全新的 store 模块实例
 * （store 内部有模块级缓存，必须 resetModules 才能读到新写入的数据）。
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

function seed(raw: unknown): void {
  storage.setItem(FULFILLMENT_STORAGE_KEY, JSON.stringify(raw));
}

describe('splitReminders', () => {
  const now = new Date('2026-12-12T12:00:00.000Z');

  it('全部未到点：只出现在 upcoming，按时间升序', () => {
    const { upcoming, missed } = splitReminders(
      {
        'act-late': { at: '2026-12-12T13:00:00.000Z', fired: false },
        'act-soon': { at: '2026-12-12T12:30:00.000Z', fired: false },
      },
      now,
    );

    expect(missed).toEqual([]);
    expect(upcoming.map((item) => item.actionId)).toEqual(['act-soon', 'act-late']);
  });

  it('已过点且未触发：出现在 missed，不再出现在 upcoming', () => {
    const { upcoming, missed } = splitReminders(
      {
        'act-past': { at: '2026-12-12T11:00:00.000Z', fired: false },
        'act-future': { at: '2026-12-12T12:40:00.000Z', fired: false },
      },
      now,
    );

    expect(upcoming.map((item) => item.actionId)).toEqual(['act-future']);
    expect(missed.map((item) => item.actionId)).toEqual(['act-past']);
    expect(missed[0].at).toBe('2026-12-12T11:00:00.000Z');
  });

  it('已触发或时间无法解析的记录两边都不出现', () => {
    const { upcoming, missed } = splitReminders(
      {
        'act-fired': { at: '2026-12-12T09:00:00.000Z', fired: true },
        'act-future-fired': { at: '2026-12-12T15:00:00.000Z', fired: true },
        'act-broken': { at: '这不是时间', fired: false },
        'act-ok': { at: '2026-12-12T12:10:00.000Z', fired: false },
      },
      now,
    );

    expect(upcoming.map((item) => item.actionId)).toEqual(['act-ok']);
    expect(missed).toEqual([]);
  });
});

describe('提醒持久化', () => {
  it('兼容旧格式 reminders: { id: ISO 字符串 } 并视为未触发', async () => {
    seed({
      version: 1,
      threads: {},
      events: [],
      schedules: {},
      reminders: { 'act-legacy': '2026-12-12T08:00:00.000Z' },
    });

    const store = await loadStore();
    expect(store.listReminders()).toEqual({
      'act-legacy': { at: '2026-12-12T08:00:00.000Z', fired: false },
    });
    // 兼容读取之后，错过的判断逻辑也要认这条老数据
    expect(store.listDueReminders(new Date('2026-12-12T09:00:00.000Z'))).toEqual([
      { actionId: 'act-legacy', at: '2026-12-12T08:00:00.000Z' },
    ]);
  });

  it('排期、列出、标记已触发与清除走同一份存储', async () => {
    const store = await loadStore();
    const at = '2026-12-12T10:30:00.000Z';

    store.scheduleReminder('act-1', at);
    expect(store.listReminders()['act-1']).toEqual({ at, fired: false });
    expect(store.listDueReminders(new Date('2026-12-12T10:00:00.000Z'))).toEqual([]);
    expect(store.listDueReminders(new Date('2026-12-12T11:00:00.000Z'))).toEqual([{ actionId: 'act-1', at }]);

    store.markReminderFired('act-1');
    expect(store.listReminders()['act-1']).toEqual({ at, fired: true });
    expect(store.listDueReminders(new Date('2026-12-12T11:00:00.000Z'))).toEqual([]);

    // 时间重新排期后应恢复为未触发
    const next = '2026-12-12T12:00:00.000Z';
    store.scheduleReminder('act-1', next);
    expect(store.listReminders()['act-1']).toEqual({ at: next, fired: false });

    store.clearReminder('act-1');
    expect(store.listReminders()).toEqual({});
  });

  it('旧接口 setReminder 仍然可用（传 null 即清除）', async () => {
    const store = await loadStore();
    const at = '2026-12-12T10:30:00.000Z';

    store.setReminder('act-2', at);
    expect(store.listReminders()['act-2']).toEqual({ at, fired: false });

    store.setReminder('act-2', null);
    expect(store.listReminders()).toEqual({});
  });

  it('写入后的数据能被重新加载出的 store 读取（结构持久化）', async () => {
    const first = await loadStore();
    first.scheduleReminder('act-3', '2026-12-12T10:30:00.000Z');

    vi.resetModules();
    const second = await loadStore();
    expect(second.listReminders()['act-3']).toEqual({ at: '2026-12-12T10:30:00.000Z', fired: false });
  });
});
