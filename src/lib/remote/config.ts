/** 云端同步：服务器地址解析与持久化。 */

export const BASE_KEY = 'tonglu-remote-v1:base';

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

/**
 * 规范化服务器地址：
 * - 去掉首尾空白与末尾斜杠（统一拼接 `<base>/api/...`）
 * - 只接受 https:// 开头的地址；本机调试额外允许 http://localhost 开头
 * - 其余（http 公网、相对路径、协议头后无主机名）一律视为无效，返回 null
 */
export function normalizeBase(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const hasHost = (prefix: string) => trimmed.length > prefix.length && /^[^\s/]+/.test(trimmed.slice(prefix.length));
  if (lower.startsWith('https://') && hasHost('https://')) return trimmed;
  if (lower.startsWith('http://localhost') && hasHost('http://localhost')) return trimmed;
  return null;
}

/** 解析顺序：localStorage 覆盖值 → VITE_API_BASE → 空字符串（未配置）。 */
export function getRemoteBase(): string {
  let stored: string | null = null;
  const store = getStorage();
  if (store) {
    try {
      stored = store.getItem(BASE_KEY);
    } catch {
      stored = null;
    }
  }
  const fromStorage = normalizeBase(stored);
  if (fromStorage) return fromStorage;

  return normalizeBase(import.meta.env.VITE_API_BASE) ?? '';
}

/** 写入覆盖值；地址不合法时忽略（由调用方先用 normalizeBase 校验并提示）。传空字符串则清除覆盖值。 */
export function setRemoteBase(url: string): void {
  const store = getStorage();
  if (!store) return;
  const normalized = normalizeBase(url);
  try {
    if (!normalized) {
      store.removeItem(BASE_KEY);
      return;
    }
    store.setItem(BASE_KEY, normalized);
  } catch {
    // 隐私模式或配额不足时保留原值，不阻断页面。
  }
}
