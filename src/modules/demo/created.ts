/**
 * 示例卡的「本机记账」：记住 DemoPanel 生成过哪些卡，供「清理我生成的示例卡」使用。
 *
 * 只记 id，不复制卡片本体：卡片仍然走 src/lib/storage.ts 的 loadActions / saveActions，
 * 不另造存储结构。记录上限 50 条，避免 localStorage 无限膨胀。
 *
 * 诚实边界：服务器发版清零后，这些 id 在服务器上已经不存在，清理会如实报失败，
 * 不会假装删掉了别人的卡。
 */

import type { ActionItem } from '../../lib/types';

export const CREATED_KEY = 'tonglu-demo-v1:created';

/** 最多记多少条 id（只保留最近的）。 */
export const CREATED_LIMIT = 50;

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

/** 归一化：只留非空字符串、去重、截到最近 CREATED_LIMIT 条。 */
function normalize(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  for (const item of ids) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (id) seen.add(id);
  }
  return Array.from(seen).slice(-CREATED_LIMIT);
}

/** 读取本机记录的示例卡 id；读不到或数据损坏时返回空数组。 */
export function readCreated(): string[] {
  const store = getStorage();
  if (!store) return [];
  try {
    return normalize(JSON.parse(store.getItem(CREATED_KEY) ?? 'null'));
  } catch {
    return [];
  }
}

/** 写入并返回实际生效的 id 列表；写入失败（隐私模式/配额）时仍返回该列表，界面不因此失真。 */
export function writeCreated(ids: string[]): string[] {
  const next = normalize(ids);
  const store = getStorage();
  if (store) {
    try {
      store.setItem(CREATED_KEY, JSON.stringify(next));
    } catch {
      // 写不进去就只在内存里生效，下次打开面板会读不到记录。
    }
  }
  return next;
}

/** 追加新生成的示例卡 id（去重 + 只保留最近 CREATED_LIMIT 条）。 */
export function appendCreated(ids: string[]): string[] {
  return writeCreated([...readCreated(), ...ids]);
}

/**
 * 纯函数：把已从服务器删掉的 id 同时从「本机记录」与「本机行动卡」里摘掉。
 * 不改入参，返回新数组，方便单测。
 *
 * @param ids 本机记录的示例卡 id（tonglu-demo-v1:created）
 * @param actions 本机行动卡（loadActions 读出来的那一份）
 * @param removedIds 本次已成功从服务器删除的 id
 */
export function pruneCreated(
  ids: string[],
  actions: ActionItem[],
  removedIds: string[],
): { ids: string[]; actions: ActionItem[] } {
  const removed = new Set(removedIds);
  return {
    ids: ids.filter((id) => !removed.has(id)),
    actions: actions.filter((action) => !removed.has(action.id)),
  };
}
