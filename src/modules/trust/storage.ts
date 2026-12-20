import type { ReportRecord, ReportTarget, TrustSnapshot, TrustState } from './types';

const TRUST_KEY = 'tonglu-trust-v1';
/** 同路在本机写入的所有键共用此前缀，"我的数据"据此导出与清理。 */
export const LOCAL_DATA_PREFIX = 'tonglu-';

export function emptyTrust(): TrustSnapshot {
  return { version: 1, state: null, reports: [], blocked: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeState(value: unknown): TrustState | null {
  if (!isRecord(value)) return null;
  const { verified, school, code, at } = value;
  if (typeof verified !== 'boolean' || typeof school !== 'string' || typeof code !== 'string' || typeof at !== 'string') {
    return null;
  }
  return { verified, school, code, at };
}

function normalizeReports(value: unknown): ReportRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ReportRecord => {
    if (!isRecord(item)) return false;
    const reasons = ['harassment', 'spam', 'fraud', 'safety', 'other'];
    return (
      typeof item.id === 'string' &&
      typeof item.target === 'string' &&
      typeof item.targetTitle === 'string' &&
      typeof item.reason === 'string' &&
      reasons.includes(item.reason) &&
      typeof item.detail === 'string' &&
      typeof item.at === 'string'
    );
  });
}

function normalizeBlocked(value: unknown): ReportTarget[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ReportTarget => {
    if (!isRecord(item)) return false;
    return typeof item.id === 'string' && typeof item.title === 'string';
  });
}

/**
 * 读取本机的信任与合规数据。隐私模式、禁用存储、脏数据一律回退到空结构，
 * 调用方无需 try/catch。
 */
export function loadTrust(): TrustSnapshot {
  try {
    const raw = window.localStorage.getItem(TRUST_KEY);
    if (!raw) return emptyTrust();
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return emptyTrust();
    return {
      version: 1,
      state: normalizeState(parsed.state),
      reports: normalizeReports(parsed.reports),
      blocked: normalizeBlocked(parsed.blocked),
    };
  } catch {
    return emptyTrust();
  }
}

/** 合并写入并返回写入后的完整快照；写入失败时返回内存中的合并结果。 */
export function saveTrust(patch: Partial<Omit<TrustSnapshot, 'version'>>): TrustSnapshot {
  const next: TrustSnapshot = { ...loadTrust(), ...patch, version: 1 };
  try {
    window.localStorage.setItem(TRUST_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式下写入会抛错，此时只保留本次会话内的结果。
  }
  return next;
}

export function resetTrust(): TrustSnapshot {
  try {
    window.localStorage.removeItem(TRUST_KEY);
  } catch {
    // 忽略不可用的存储。
  }
  return emptyTrust();
}

function parseMaybeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** 导出所有 `tonglu-` 前缀键的原始内容，供用户下载为 JSON。 */
export function collectLocalData(): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && key.startsWith(LOCAL_DATA_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) entries[key] = parseMaybeJson(raw);
    });
  } catch {
    return {};
  }
  return entries;
}

/** 删除全部 `tonglu-` 前缀键；不触碰其他站点数据。返回被删除的键数量。 */
export function clearLocalData(): number {
  let removed = 0;
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && key.startsWith(LOCAL_DATA_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => {
      window.localStorage.removeItem(key);
      removed += 1;
    });
  } catch {
    return removed;
  }
  return removed;
}

export { TRUST_KEY };
