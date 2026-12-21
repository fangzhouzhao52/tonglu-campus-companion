/**
 * 云端同步层（客户端）：
 * - 纯逻辑：mergeActions / computeSince / stampOf，可单独测试，不碰网络。
 * - 副作用：pushActions / syncNow，通过 src/lib/storage.ts 的既有函数读写行动卡。
 * - 轻量 store + React hook：useSyncState，提供连接、断开、手动与定时同步。
 *
 * 数据一致性说明：ActionItem 本身没有时间戳字段，而 storage.ts 的 sanitizeAction 会丢弃未知字段，
 * 因此同步时间戳单独存在 `tonglu-remote-v1:stamps`（id → ISO）。行动卡本体仍然只经由
 * loadActions / saveActions 写入 `tonglu-actions-v2`，不另拼 key。
 *
 * 已知边界：由于本机没有「本地修改时间」，已同步行动卡在本机被改动后，其时间戳仍等于上次同步的时间，
 * 合并时（时间戳相同保留远端）会被服务器版本覆盖。要彻底解决需要给 ActionItem 增加 updatedAt 并在
 * 仓库层写入时间戳，那属于 src/lib/types.ts 与 src/lib/backend.ts 的改动，不在同步层职责内。
 *
 * 服务端被重置的自愈：平台每次发新版本都会重建产物目录（dist/data/db.json 归零）。同步前比对
 * `tonglu-remote-v1:instance` 与 /api/health 的 instanceId，一旦变化就把本机 `tonglu-remote-v1:mine`
 * 里记录过的卡片强制回传，相当于每个浏览器都是全量副本。同时把每份成功同步的快照留存在
 * `tonglu-backup-v1`（最多 5 份），用于浏览器数据被清后的人工恢复。
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { loadActions, saveActions } from '../storage';
import { mergeCreditEvents } from '../../modules/fulfillment/store';
import type { ActionItem } from '../types';
import * as api from './api';
import type { AuthPayload, OAuthProvider, RemoteAction, RestoreResult } from './api';
import { RemoteError, describeRemoteError } from './client';
import { getRemoteBase, setRemoteBase } from './config';
import { clearSession, getSession, setLastUsername, setSession } from './token';
import type { RemoteSession } from './token';

export type SyncAction = RemoteAction;
export type SyncStatus = 'idle' | 'syncing' | 'ok' | 'error' | 'reauth';
export type ConnectMode = 'login' | 'register';

export type AuthenticateInput =
  | { method: 'password'; mode: ConnectMode; username: string; password: string }
  | { method: 'email'; mode: ConnectMode; email: string; password: string; nickname?: string }
  | { method: 'phone'; phone: string; code: string; challengeId: string; nickname?: string }
  | { method: 'oauth'; provider: OAuthProvider };

export type SyncFailure = {
  id: string;
  title: string;
  reason: string;
};

export type SyncResult = {
  pulled: number;
  pushed: number;
  failed: SyncFailure[];
  score?: number;
  /** 是否检测到服务端被重置，并从本机副本回传了数据。 */
  recovered: boolean;
  /** 本次同步对应的服务端实例标识（服务端未返回时为空）。 */
  instanceId?: string;
  /** 自愈回传成功的行动卡条数。 */
  restoredCount?: number;
  /** 鉴权失效（服务端重置后旧 token 必然过期）：需要用户用同一个用户名重新注册或登录。 */
  needsReauth?: boolean;
  /** 需要重新登录时，本机还有多少张已上传过的卡等着回传。 */
  pendingMineCount?: number;
};

export type SyncState = {
  session: RemoteSession | null;
  status: SyncStatus;
  lastSyncAt: string | null;
  pendingCount: number;
  /** 本机仍有上传记录、等待回传的卡片数（重新登录后会自动推上去）。 */
  pendingMineCount: number;
  error: string | null;
};

export type SyncController = SyncState & {
  authenticate: (input: AuthenticateInput) => Promise<void>;
  /** 原用户名入口的兼容封装，与 authenticate 共用同一远端会话。 */
  connect: (username: string, password: string, mode: ConnectMode) => Promise<void>;
  disconnect: () => void;
  /** 触发一次同步；返回本次结果（失败时返回 null，错误写在 state.error 里）。 */
  sync: () => Promise<SyncResult | null>;
};

export type SelectPushableOptions = {
  /** 服务端疑似被重置时，把 mine 里的卡片强制回传（即使已有同步时间戳）。 */
  force?: boolean;
  /** 本账号上传成功过的 id；默认从 localStorage 读取。 */
  mine?: string[];
};

export type BackupSnapshot = {
  at: string;
  actions: ActionItem[];
};

export type PushResult = {
  pushed: number;
  saved: RemoteAction[];
  failed: SyncFailure[];
};

const SINCE_KEY = 'tonglu-remote-v1:since';
const STAMPS_KEY = 'tonglu-remote-v1:stamps';
const LAST_SYNC_KEY = 'tonglu-remote-v1:last';
const INSTANCE_KEY = 'tonglu-remote-v1:instance';
const MINE_KEY = 'tonglu-remote-v1:mine';
const BACKUP_KEY = 'tonglu-backup-v1';
const BACKUP_LIMIT = 5;
const AUTO_SYNC_INTERVAL_MS = 60_000;

/* ---------- 基础存储（仅在 localStorage 可用时工作，全部 try/catch） ---------- */

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function readRaw(key: string): string | null {
  const store = getStorage();
  if (!store) return null;
  try {
    const value = store.getItem(key);
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.setItem(key, value);
  } catch {
    // 隐私模式或配额不足：同步仍继续，只是下次需要重新拉取增量。
  }
}

function removeRaw(key: string): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // 忽略清理失败。
  }
}

type StampMap = Record<string, string>;

function readStamps(): StampMap {
  const raw = readRaw(STAMPS_KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const stamps: StampMap = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && !Number.isNaN(new Date(value).getTime())) stamps[id] = value;
    }
    return stamps;
  } catch {
    return {};
  }
}

function writeStamps(stamps: StampMap): void {
  writeRaw(STAMPS_KEY, JSON.stringify(stamps));
}

export function getSince(): string {
  return readRaw(SINCE_KEY) ?? '';
}

export function setSince(value: string): void {
  if (value) writeRaw(SINCE_KEY, value);
  else removeRaw(SINCE_KEY);
}

/** 上次成功同步时看到的服务端实例标识。 */
export function getInstanceId(): string {
  return readRaw(INSTANCE_KEY)?.trim() ?? '';
}

export function setInstanceId(instanceId: string): void {
  const normalized = instanceId.trim();
  if (normalized) writeRaw(INSTANCE_KEY, normalized);
  else removeRaw(INSTANCE_KEY);
}

/** 本账号上传成功过的行动卡 id：服务端被重置后据此决定哪些卡需要回传。 */
export function readMine(): string[] {
  const raw = readRaw(MINE_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const ids = parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return Array.from(new Set(ids.map((id) => id.trim())));
  } catch {
    return [];
  }
}

export function addMine(ids: string[]): void {
  const next = new Set(readMine());
  for (const id of ids) {
    const normalized = id.trim();
    if (normalized) next.add(normalized);
  }
  writeRaw(MINE_KEY, JSON.stringify(Array.from(next)));
}

/* ---------- 本地备份轮转（最多 5 份） ---------- */

export function listBackups(): BackupSnapshot[] {
  const raw = readRaw(BACKUP_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const backups: BackupSnapshot[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      if (typeof record.at !== 'string' || !Array.isArray(record.actions)) continue;
      backups.push({ at: record.at, actions: record.actions as ActionItem[] });
    }
    return backups;
  } catch {
    return [];
  }
}

export function latestBackup(): BackupSnapshot | null {
  const backups = listBackups();
  return backups.length ? backups[backups.length - 1] : null;
}

/** 追加一份同步快照；超出 5 份丢最旧的。写入失败（隐私模式/配额）静默忽略。 */
export function appendBackup(actions: ActionItem[]): void {
  const backups = listBackups();
  backups.push({ at: new Date().toISOString(), actions });
  writeRaw(BACKUP_KEY, JSON.stringify(backups.slice(-BACKUP_LIMIT)));
}

/** 从恢复接口返回里读出行动卡条数：服务端可能放在 restored 里，也可能平铺在顶层。 */
export function restoredActionCount(result: RestoreResult): number {
  const nested = result.restored?.actions;
  if (typeof nested === 'number') return nested;
  return typeof result.actions === 'number' ? result.actions : 0;
}

/* ---------- 纯逻辑 ---------- */

/** 取行动卡的同步时间戳（毫秒）。缺失 updatedAt 时用 createdAt，都缺失视为 0。 */
export function stampOf(action: SyncAction): number {
  const raw = action.updatedAt ?? action.createdAt;
  if (!raw) return 0;
  const time = new Date(raw).getTime();
  return Number.isFinite(time) ? time : 0;
}

function stampIso(action: SyncAction): string | null {
  const stamp = stampOf(action);
  return stamp > 0 ? new Date(stamp).toISOString() : null;
}

/** 增量同步的 since：取这一批数据的最大时间戳；没有可用时间戳时返回空串（下次全量拉取）。 */
export function computeSince(actions: SyncAction[]): string {
  let max = 0;
  for (const action of actions) {
    const stamp = stampOf(action);
    if (stamp > max) max = stamp;
  }
  return max > 0 ? new Date(max).toISOString() : '';
}

/**
 * 是否需要从本机副本回传（服务端是否被重置）：
 * - 记录过实例标识且与当前不同 → 服务端换了实例（新产物目录 / 数据目录被重建），需要自愈。
 * - 没有记录过实例标识，但本账号在本机有上传记录（mineCount > 0）→ 视为重置后的首次同步。
 * - 首次使用（都没记录）或服务端没返回 instanceId → 不误判。
 */
export function shouldRecover(prevInstanceId: string, nextInstanceId: string, mineCount: number): boolean {
  const next = nextInstanceId.trim();
  if (!next) return false;
  const prev = prevInstanceId.trim();
  if (!prev) return mineCount > 0;
  return prev !== next;
}

/** 服务端在「会话失效」时可能给出的错误码（平台发版重置后旧 token 必然撞上这些）。 */
const AUTH_FAILURE_CODES = new Set([
  'BAD_CREDENTIALS',
  'UNAUTHORIZED',
  'UNAUTHENTICATED',
  'AUTH_REQUIRED',
  'TOKEN_INVALID',
  'INVALID_TOKEN',
  'TOKEN_EXPIRED',
  'SESSION_EXPIRED',
  'NO_TOKEN',
]);

/**
 * 是否属于「会话失效，需要用同一个用户名重新注册/登录」：
 * HTTP 401，或服务端明确返回的鉴权错误码。纯函数，方便单测。
 */
export function classifyAuthFailure(error: unknown): boolean {
  if (!(error instanceof RemoteError)) return false;
  if (error.status === 401) return true;
  const code = (error.code ?? '').trim().toUpperCase();
  return code ? AUTH_FAILURE_CODES.has(code) : false;
}

/** 鉴权失效后的状态补丁（纯函数）：清会话、置 reauth、记下待回传条数，绝不碰本地行动卡与 mine。 */
export function reauthState(mineCount: number): Pick<SyncState, 'session' | 'status' | 'error' | 'pendingMineCount'> {
  return { session: null, status: 'reauth', error: null, pendingMineCount: Math.max(0, Math.trunc(mineCount)) };
}

/**
 * 按 id 合并本机与远端行动卡：
 * - 同一 id：updatedAt 大者胜（相同则保留远端，天然收敛）。
 * - 本地有、远端无：保留本地；只有本机发布的行动卡（userCreated）才进入 toPush。
 * - 远端有、本地无：直接进入 merged。
 * - 本地时间戳比远端新：保留本地，同样进入 toPush。
 * 演示种子卡（非本机发布）永远不上传，避免污染共享广场。
 */
export function mergeActions(local: SyncAction[], remote: SyncAction[]): { merged: SyncAction[]; toPush: SyncAction[] } {
  const localMap = new Map<string, SyncAction>();
  for (const action of local) localMap.set(action.id, action);
  const remoteMap = new Map<string, SyncAction>();
  for (const action of remote) remoteMap.set(action.id, action);

  const merged: SyncAction[] = [];
  const toPush: SyncAction[] = [];

  for (const [id, remoteAction] of remoteMap) {
    const localAction = localMap.get(id);
    if (!localAction) {
      merged.push(remoteAction);
      continue;
    }
    if (stampOf(localAction) > stampOf(remoteAction)) {
      merged.push(localAction);
      if (localAction.userCreated) toPush.push(localAction);
      continue;
    }
    merged.push(remoteAction);
  }

  for (const [id, localAction] of localMap) {
    if (remoteMap.has(id)) continue;
    merged.push(localAction);
    if (localAction.userCreated) toPush.push(localAction);
  }

  merged.sort((a, b) => stampOf(b) - stampOf(a) || a.id.localeCompare(b.id));
  return { merged, toPush };
}

/** 把本机行动卡补上同步时间戳（时间戳来自 stamps 旁路存储）。 */
function withStamps(actions: ActionItem[]): SyncAction[] {
  const stamps = readStamps();
  return actions.map((action) => (stamps[action.id] ? { ...action, updatedAt: stamps[action.id] } : action));
}

/** 从未同步过的本机行动卡数量（只统计本机发布的卡），用于「待上传」提示。 */
function countPending(): number {
  const stamps = readStamps();
  return loadActions([]).filter((action) => action.userCreated && !stamps[action.id]).length;
}

/* ---------- 副作用 ---------- */

/**
 * 只上传服务器还不知道的卡片：已有同步时间戳说明服务端已存在这张卡，
 * 再推一次会被服务端以 403（非发布者）拒绝，也会造成无意义的请求。
 * options.force（服务端被重置后）时，mine 里的卡片即使已有时间戳也重新上传。
 */
export function selectPushable(
  actions: SyncAction[],
  stamps: Record<string, string>,
  options: SelectPushableOptions = {},
): SyncAction[] {
  const mine = new Set(options.mine ?? readMine());
  return actions.filter((action) => {
    if (!stamps[action.id]) return true;
    return Boolean(options.force) && mine.has(action.id);
  });
}

/** 逐条上传行动卡；失败项随结果返回，不中断其余条目。成功的 id 记入 mine。 */
export async function pushActions(actions: SyncAction[], token: string = getSession()?.token ?? ''): Promise<PushResult> {
  if (!token) {
    throw new RemoteError('尚未登录，无法上传本机行动卡', { kind: 'auth', code: 'NO_SESSION' });
  }
  const result: PushResult = { pushed: 0, saved: [], failed: [] };
  for (const action of actions) {
    try {
      const saved = await api.saveAction(token, action);
      result.pushed += 1;
      result.saved.push(saved);
    } catch (error) {
      result.failed.push({
        id: action.id,
        title: action.title,
        reason: describeRemoteError(error),
      });
    }
  }
  if (result.saved.length) addMine(result.saved.map((action) => action.id));
  return result;
}

/**
 * 同步主流程（内部）：确认服务端实例 → 拉增量 → 合并 → 上传本地待推项 → 写回本机 → 留一份本地备份。
 * 若检测到服务端实例变化，则清空增量游标并强制回传 mine 里的卡片（自愈）。
 */
async function performSync(session: RemoteSession): Promise<SyncResult> {
  // 先确认会话是否还有效：服务端被重置后用户表也没了，旧 token 会一直 401，
  // 而列表接口是公开的，401 只会在上传时才暴露，容易被当成普通失败。
  try {
    await api.me(session.token);
  } catch (error) {
    if (classifyAuthFailure(error)) {
      clearSession();
      return { pulled: 0, pushed: 0, failed: [], recovered: false, needsReauth: true, pendingMineCount: readMine().length };
    }
    throw error;
  }

  // 再确认服务端实例：平台每次发版都会重建产物目录，只能靠 instanceId 变化识别「数据被清零」。
  const health = await api.health();
  const mine = readMine();
  const recovered = shouldRecover(getInstanceId(), health.instanceId, mine.length);
  if (recovered) {
    // 旧实例的增量游标对新实例没有意义，清空后做全量拉取。
    setSince('');
  }

  const local = withStamps(loadActions([]));
  const remote = await api.listActions(session.token, getSince() || undefined);
  const { merged, toPush } = mergeActions(local, remote);

  const localMap = new Map(local.map((action) => [action.id, action]));
  const pulled = remote.filter((remoteAction) => {
    const localAction = localMap.get(remoteAction.id);
    return !localAction || stampOf(remoteAction) > stampOf(localAction);
  }).length;

  const pushable = selectPushable(toPush, readStamps(), { force: recovered, mine });
  const pushResult = await pushActions(pushable, session.token);

  const storageError = saveActions(merged);
  if (storageError) {
    throw new RemoteError(storageError, { kind: 'http', code: 'LOCAL_WRITE_FAILED' });
  }
  // 通知页面重新读取本机数据，否则同步进来的卡片不会立刻出现在广场里。
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('tonglu:actions-synced'));
  }

  const stamps = readStamps();
  for (const action of merged) {
    const iso = stampIso(action) ?? stamps[action.id];
    if (iso) stamps[action.id] = iso;
  }
  for (const saved of pushResult.saved) {
    stamps[saved.id] = stampIso(saved) ?? new Date().toISOString();
  }
  writeStamps(stamps);

  const nextSince = computeSince([...remote, ...pushResult.saved]);
  if (nextSince) setSince(nextSince);
  writeRaw(LAST_SYNC_KEY, new Date().toISOString());
  appendBackup(merged);
  // 同步全部成功后才记下实例标识，失败时下次仍会走自愈回传。
  setInstanceId(health.instanceId);

  let score: number | undefined;
  try {
    const credit = await api.getCredit(session.token);
    mergeCreditEvents(credit.events);
    score = credit.score;
  } catch {
    // 信用分只是附加展示：接口不可用不影响同步结果，进度与错误仍在返回值里。
  }

  return {
    pulled,
    pushed: pushResult.pushed,
    failed: pushResult.failed,
    score,
    recovered,
    instanceId: health.instanceId || undefined,
    restoredCount: recovered ? pushResult.pushed : 0,
  };
}

/**
 * 一次完整同步（对外入口）。鉴权失效（服务端被重置导致旧 token 过期）时不抛异常：
 * 清掉失效会话、保留本机行动卡与 mine，并返回 needsReauth 让界面引导用同一用户名重新注册。
 */
export async function syncNow(): Promise<SyncResult> {
  const session = getSession();
  if (!session) {
    throw new RemoteError('尚未登录云端账号', { kind: 'auth', code: 'NO_SESSION' });
  }
  try {
    return await performSync(session);
  } catch (error) {
    if (!classifyAuthFailure(error)) throw error;
    clearSession();
    return {
      pulled: 0,
      pushed: 0,
      failed: [],
      recovered: false,
      needsReauth: true,
      pendingMineCount: readMine().length,
    };
  }
}

/* ---------- 轻量 store ---------- */

function createInitialState(): SyncState {
  const session = getSession();
  if (session && !getRemoteBase()) setRemoteBase(session.base);
  return {
    session,
    status: session ? 'ok' : 'idle',
    lastSyncAt: readRaw(LAST_SYNC_KEY),
    pendingCount: countPending(),
    pendingMineCount: readMine().length,
    error: null,
  };
}

let state: SyncState = createInitialState();
const listeners = new Set<() => void>();

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function subscribeSyncState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSyncState(): SyncState {
  return state;
}

async function runSync(): Promise<SyncResult | null> {
  if (!getSession()) {
    const mineCount = readMine().length;
    // 没有会话但本机仍有上传记录：说明服务端重置过、旧账号已不存在，保持 reauth 提示而不是静默变回「未连接」。
    setState({
      status: mineCount > 0 ? 'reauth' : 'idle',
      session: null,
      error: null,
      pendingCount: countPending(),
      pendingMineCount: mineCount,
    });
    return null;
  }
  setState({ status: 'syncing', error: null });
  try {
    const result = await syncNow();
    if (result.needsReauth) {
      // syncNow 已经清掉失效会话；这里只更新轻量 store 的状态，本地行动卡与 mine 原样保留。
      setState({ ...reauthState(result.pendingMineCount ?? readMine().length), pendingCount: countPending() });
      return result;
    }
    setState({
      status: 'ok',
      error: null,
      lastSyncAt: readRaw(LAST_SYNC_KEY) ?? new Date().toISOString(),
      pendingCount: countPending(),
      pendingMineCount: readMine().length,
    });
    return result;
  } catch (error) {
    setState({ status: 'error', error: describeRemoteError(error), pendingCount: countPending() });
    return null;
  }
}

export function useSyncState(): SyncController {
  const snapshot = useSyncExternalStore(subscribeSyncState, getSyncState, getSyncState);

  const sync = useCallback(async () => runSync(), []);

  const authenticate = useCallback(async (input: AuthenticateInput) => {
    const base = getRemoteBase();
    if (!base) {
      setState({ status: 'error', error: describeRemoteError(new RemoteError('缺少服务器地址', { kind: 'network', code: 'NO_BASE' })) });
      return;
    }

    if (input.method === 'password') {
      if (!input.username.trim()) {
        setState({ status: 'error', error: '请填写用户名。' });
        return;
      }
      if (input.password.length < 6) {
        setState({ status: 'error', error: '口令至少 6 位。' });
        return;
      }
    }
    if (input.method === 'email') {
      const email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 64) {
        setState({ status: 'error', error: '请输入有效的邮箱地址。' });
        return;
      }
      if (!input.password || (input.mode === 'register' && input.password.length < 8)) {
        setState({ status: 'error', error: input.mode === 'register' ? '邮箱注册密码至少 8 位。' : '请输入密码。' });
        return;
      }
    }
    if (input.method === 'phone') {
      if (!/^1[3-9]\d{9}$/.test(input.phone.replace(/\D/g, ''))) {
        setState({ status: 'error', error: '请输入 11 位中国大陆手机号。' });
        return;
      }
      if (!input.challengeId || !/^\d{6}$/.test(input.code.replace(/\D/g, ''))) {
        setState({ status: 'error', error: '请先获取验证码，并填写 6 位数字。' });
        return;
      }
    }

    setState({ status: 'syncing', error: null });
    try {
      let payload: AuthPayload;
      switch (input.method) {
        case 'password':
          payload = input.mode === 'register'
            ? await api.register(input.username.trim(), input.password)
            : await api.login(input.username.trim(), input.password);
          break;
        case 'email':
          payload = input.mode === 'register'
            ? await api.registerWithEmail(input.email.trim().toLowerCase(), input.password, input.nickname?.trim())
            : await api.loginWithEmail(input.email.trim().toLowerCase(), input.password);
          break;
        case 'phone':
          payload = await api.loginWithPhone(
            input.phone.replace(/\D/g, ''),
            input.code.replace(/\D/g, ''),
            input.challengeId,
            input.nickname?.trim(),
          );
          break;
        case 'oauth':
          payload = await api.loginWithProvider(input.provider);
          break;
      }

      setSession({
        base,
        token: payload.token,
        user: {
          id: payload.user.id,
          username: payload.user.username,
          nickname: payload.user.nickname,
          channel: payload.user.channel,
          phone: payload.user.phone,
          email: payload.user.email,
          provider: payload.user.provider,
        },
      });
      // 记住用户名：服务端被重置后，界面能把它回填进账号输入框，用户用同一个名字重建账号。
      setLastUsername(payload.user.username);
      setState({
        session: getSession(),
        status: 'ok',
        error: null,
        pendingCount: countPending(),
        pendingMineCount: readMine().length,
      });
    } catch (error) {
      setState({ status: 'error', error: describeRemoteError(error, base), pendingCount: countPending() });
      return;
    }
    await runSync();
  }, []);

  const connect = useCallback(async (username: string, password: string, mode: ConnectMode) => {
    await authenticate({ method: 'password', mode, username, password });
  }, [authenticate]);

  const disconnect = useCallback(() => {
    clearSession();
    setState({
      session: null,
      status: 'idle',
      error: null,
      lastSyncAt: null,
      pendingCount: countPending(),
      pendingMineCount: readMine().length,
    });
  }, []);

  useEffect(() => {
    if (!snapshot.session) return undefined;
    const autoSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void runSync();
    };
    const timer = setInterval(autoSync, AUTO_SYNC_INTERVAL_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', autoSync);
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', autoSync);
    };
  }, [snapshot.session]);

  return {
    session: snapshot.session,
    status: snapshot.status,
    lastSyncAt: snapshot.lastSyncAt,
    pendingCount: snapshot.pendingCount,
    pendingMineCount: snapshot.pendingMineCount,
    error: snapshot.error,
    authenticate,
    connect,
    disconnect,
    sync,
  };
}

export { describeRemoteError };
