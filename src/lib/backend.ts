import type { ActionItem } from './types';
import { loadActions, saveActions } from './storage';

/**
 * 为什么现在没有真后端：
 * 「同路」目前是纯前端原型，没有托管数据库，也没有服务端接口可以调用，
 * 伪造远端请求只会让演示数据看起来像真的。这里只保留一个本地实现，
 * 并把 ActionRepository 作为将来接真后端时唯一需要替换的地方。
 */

export interface ActionRepository {
  list(): ActionItem[];
  create(a: ActionItem): ActionItem[];
  update(id: string, patch: Partial<ActionItem>): ActionItem[];
  kind: 'local' | 'remote';
}

export function createLocalRepository(seed: ActionItem[]): ActionRepository {
  let actions = loadActions(seed);

  function persist(next: ActionItem[]): ActionItem[] {
    actions = next;
    saveActions(actions);
    return actions;
  }

  return {
    kind: 'local',
    list: () => actions,
    create: (a) => persist([a, ...actions]),
    update: (id, patch) => persist(actions.map((item) => (item.id === id ? { ...item, ...patch } : item))),
  };
}

export function createRepository(seed: ActionItem[]): ActionRepository {
  const env = (import.meta as ImportMeta & { readonly env?: Record<string, string | undefined> }).env;
  const apiBase = env?.VITE_API_BASE?.trim() ?? '';
  if (apiBase) {
    // 远端实现尚未接入：需要托管数据库与服务端接口，因此仍返回本地实现。
    console.warn('[同路] 检测到 VITE_API_BASE，但远端仓库尚未接入，继续使用本地存储。');
  }
  return createLocalRepository(seed);
}
