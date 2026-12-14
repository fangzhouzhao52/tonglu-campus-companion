import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LEGACY_STORAGE_KEY,
  STORAGE_ERROR_MESSAGE,
  STORAGE_KEY,
  clearTongluData,
  exportTongluData,
  loadActions,
  saveActions,
} from '../storage';
import { createMemoryStorage, installStorage, seedActions } from './memoryStorage';

let store: Storage;

beforeEach(() => {
  store = createMemoryStorage();
  installStorage(store);
});

afterEach(() => {
  installStorage(undefined);
});

describe('loadActions 兼容与迁移', () => {
  it('把 v1 纯数组迁移到 v2 结构并删除老 key', () => {
    store.setItem(LEGACY_STORAGE_KEY, JSON.stringify([{ id: 'legacy-1', title: '搬运行李' }]));
    const actions = loadActions(seedActions);

    expect(actions).toHaveLength(1);
    expect(actions[0].title).toBe('搬运行李');

    const raw = store.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    const payload = JSON.parse(raw as string) as { version: number; savedAt: string; actions: unknown[] };
    expect(payload.version).toBe(2);
    expect(typeof payload.savedAt).toBe('string');
    expect(payload.actions).toHaveLength(1);
    expect(store.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it('优先读取 v2 结构，不再回退老 key', () => {
    store.setItem(STORAGE_KEY, JSON.stringify({ version: 2, savedAt: '2026-12-12T00:00:00.000Z', actions: [{ id: 'v2-1', title: '新结构行动' }] }));
    store.setItem(LEGACY_STORAGE_KEY, JSON.stringify([{ id: 'legacy-1', title: '老结构行动' }]));

    const actions = loadActions(seedActions);
    expect(actions).toHaveLength(1);
    expect(actions[0].title).toBe('新结构行动');
  });

  it('v2 数据损坏时回退到种子数据', () => {
    store.setItem(STORAGE_KEY, '{ 这不是合法 JSON');
    expect(loadActions(seedActions)).toBe(seedActions);
  });

  it('v2 里所有条目都不合法时回退到种子数据', () => {
    store.setItem(STORAGE_KEY, JSON.stringify({ version: 2, savedAt: '2026-12-12T00:00:00.000Z', actions: [{}, '字符串', { id: 'x' }] }));
    expect(loadActions(seedActions)).toBe(seedActions);
  });

  it('老数据同样损坏时回退到种子数据', () => {
    store.setItem(LEGACY_STORAGE_KEY, '["坏数据"');
    expect(loadActions(seedActions)).toBe(seedActions);
  });

  it('localStorage 不可用时直接返回种子数据', () => {
    installStorage(undefined);
    expect(loadActions(seedActions)).toBe(seedActions);
  });
});

describe('saveActions', () => {
  it('写入成功返回 null 且落盘为 v2 结构', () => {
    expect(saveActions(seedActions)).toBeNull();
    const payload = JSON.parse(store.getItem(STORAGE_KEY) as string) as { version: number; actions: unknown[] };
    expect(payload.version).toBe(2);
    expect(payload.actions).toHaveLength(1);
  });

  it('setItem 抛异常时返回中文错误文案', () => {
    installStorage({
      get length() {
        return 0;
      },
      clear() {},
      getItem() {
        return null;
      },
      key() {
        return null;
      },
      removeItem() {},
      setItem() {
        throw new Error('QuotaExceededError');
      },
    } as Storage);

    const message = saveActions(seedActions);
    expect(message).toBe(STORAGE_ERROR_MESSAGE);
    expect(message).toContain('浏览器存储空间不可用');
  });

  it('localStorage 不可用时返回中文错误文案', () => {
    installStorage(undefined);
    expect(saveActions(seedActions)).toBe(STORAGE_ERROR_MESSAGE);
  });
});

describe('导出与清空', () => {
  it('exportTongluData 只收集 tonglu- 前缀的键', () => {
    store.setItem('tonglu-actions-v2', '{"version":2}');
    store.setItem('tonglu-event-run-v1:cat-mouse', '{"mode":"trail"}');
    store.setItem('unrelated-key', 'keep-me');

    const parsed = JSON.parse(exportTongluData()) as { data: Record<string, string> };
    expect(Object.keys(parsed.data).sort()).toEqual(['tonglu-actions-v2', 'tonglu-event-run-v1:cat-mouse']);
  });

  it('clearTongluData 只清空 tonglu- 前缀的键', () => {
    store.setItem('tonglu-actions-v2', '{}');
    store.setItem('unrelated-key', 'keep-me');

    clearTongluData();

    expect(store.getItem('tonglu-actions-v2')).toBeNull();
    expect(store.getItem('unrelated-key')).toBe('keep-me');
  });
});
