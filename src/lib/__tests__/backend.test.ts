import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalRepository, createRepository } from '../backend';
import { STORAGE_KEY } from '../storage';
import { createMemoryStorage, installStorage, seedActions } from './memoryStorage';

let store: Storage;

beforeEach(() => {
  store = createMemoryStorage();
  installStorage(store);
});

afterEach(() => {
  installStorage(undefined);
});

describe('createRepository', () => {
  it('没有 VITE_API_BASE 时返回本地仓库', () => {
    const repository = createRepository(seedActions);
    expect(repository.kind).toBe('local');
    expect(repository.list()).toEqual(seedActions);
  });

  it('create 会把新行动放到列表最前面并写入 v2 存储', () => {
    const repository = createLocalRepository(seedActions);
    const next = repository.create({ ...seedActions[0], id: 'created-1', title: '新的同路' });

    expect(next).toHaveLength(2);
    expect(next[0].id).toBe('created-1');
    const payload = JSON.parse(store.getItem(STORAGE_KEY) as string) as { version: number; actions: unknown[] };
    expect(payload.version).toBe(2);
    expect(payload.actions).toHaveLength(2);
  });

  it('update 只改动目标行动', () => {
    const repository = createLocalRepository(seedActions);
    const next = repository.update(seedActions[0].id, { joinStatus: 'requested' });

    expect(next[0].joinStatus).toBe('requested');
    expect(next[0].title).toBe(seedActions[0].title);
    expect(next).toHaveLength(1);
  });
});
