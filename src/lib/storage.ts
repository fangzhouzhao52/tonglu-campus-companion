import type { ActionItem } from './types';
import { sanitizeAction } from './validation';

const STORAGE_VERSION = 2;
export const STORAGE_KEY = 'tonglu-actions-v2';
export const LEGACY_STORAGE_KEY = 'tonglu-actions-v1';
export const STORAGE_ERROR_MESSAGE = '浏览器存储空间不可用，本次改动只在当前页面生效';
const TONGLU_KEY_PREFIX = 'tonglu-';

type StoredPayload = {
  version: number;
  savedAt: string;
  actions: ActionItem[];
};

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function buildPayload(actions: ActionItem[]): StoredPayload {
  return { version: STORAGE_VERSION, savedAt: new Date().toISOString(), actions };
}

function sanitizeList(value: unknown): ActionItem[] {
  if (!Array.isArray(value)) return [];
  return value.map(sanitizeAction).filter((item): item is ActionItem => item !== null);
}

function readCurrent(store: Storage): ActionItem[] {
  const saved = store.getItem(STORAGE_KEY);
  if (!saved) return [];
  const parsed: unknown = JSON.parse(saved);
  if (!parsed || typeof parsed !== 'object') return [];
  const payload = parsed as Record<string, unknown>;
  if (payload.version !== STORAGE_VERSION) return [];
  return sanitizeList(payload.actions);
}

/** 老版本（纯数组）数据迁移到 v2 结构，成功后删除老 key。 */
function migrateLegacy(store: Storage): ActionItem[] {
  const saved = store.getItem(LEGACY_STORAGE_KEY);
  if (!saved) return [];
  const actions = sanitizeList(JSON.parse(saved));
  if (!actions.length) return [];
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(buildPayload(actions)));
    store.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // 写回失败时保留老数据，下次启动再尝试迁移。
  }
  return actions;
}

export function loadActions(seed: ActionItem[]): ActionItem[] {
  const store = getStorage();
  if (!store) return seed;
  try {
    const current = readCurrent(store);
    if (current.length) return current;
  } catch {
    // v2 数据损坏，继续尝试迁移老数据或回退种子。
  }
  try {
    const migrated = migrateLegacy(store);
    if (migrated.length) return migrated;
  } catch {
    // 老数据损坏，回退种子。
  }
  return seed;
}

export function saveActions(actions: ActionItem[]): string | null {
  const store = getStorage();
  if (!store) return STORAGE_ERROR_MESSAGE;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(buildPayload(actions)));
    return null;
  } catch {
    return STORAGE_ERROR_MESSAGE;
  }
}

function tongluKeys(store: Storage): string[] {
  const keys: string[] = [];
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (key && key.startsWith(TONGLU_KEY_PREFIX)) keys.push(key);
  }
  return keys;
}

export function exportTongluData(): string {
  const data: Record<string, string> = {};
  const store = getStorage();
  if (store) {
    try {
      for (const key of tongluKeys(store)) {
        const value = store.getItem(key);
        if (value !== null) data[key] = value;
      }
    } catch {
      // 隐私模式下列举失败，导出空数据集。
    }
  }
  return JSON.stringify({ app: 'tonglu', version: STORAGE_VERSION, exportedAt: new Date().toISOString(), data }, null, 2);
}

export function clearTongluData(): void {
  const store = getStorage();
  if (!store) return;
  try {
    for (const key of tongluKeys(store)) store.removeItem(key);
  } catch {
    // 清理失败时忽略，交由页面重新加载兜底。
  }
}
