import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addMine,
  appendBackup,
  classifyAuthFailure,
  computeSince,
  getInstanceId,
  latestBackup,
  listBackups,
  mergeActions,
  readMine,
  reauthState,
  selectPushable,
  shouldRecover,
  stampOf,
  syncNow,
} from '../sync';
import type { SyncAction } from '../sync';
import { RemoteError } from '../client';
import { getSession, setSession } from '../token';
import { normalizeBase, setRemoteBase } from '../config';
import { loadActions, saveActions } from '../../storage';
import { createMemoryStorage, installStorage } from '../../__tests__/memoryStorage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function makeAction(id: string, title: string, stamp?: string, userCreated = false): SyncAction {
  return {
    id,
    title,
    description: '描述',
    category: '办事同行',
    date: '2026-12-12',
    time: '16:30',
    location: '图书馆',
    meetingPoint: '正门',
    current: 1,
    total: 3,
    host: { name: '同路人', initials: '同', meta: '本机' },
    mode: '一起办',
    tags: [],
    steps: [],
    checklist: [],
    accent: 'lime',
    joinStatus: 'none',
    userCreated,
    ...(stamp ? { updatedAt: stamp } : {}),
  };
}

describe('mergeActions 合并分支', () => {
  it('同一 id 时远端更新，保留远端版本且不需要上传', () => {
    const local = makeAction('a1', '本地旧标题', '2026-12-10T08:00:00.000Z');
    const remote = makeAction('a1', '远端新标题', '2026-12-11T08:00:00.000Z');

    const { merged, toPush } = mergeActions([local], [remote]);

    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe('远端新标题');
    expect(toPush).toHaveLength(0);
  });

  it('同一 id 时本地更新，保留本地版本并推入待上传', () => {
    const local = makeAction('a1', '本地新标题', '2026-12-12T09:00:00.000Z', true);
    const remote = makeAction('a1', '远端旧标题', '2026-12-11T08:00:00.000Z', true);

    const { merged, toPush } = mergeActions([local], [remote]);

    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe('本地新标题');
    expect(toPush.map((action) => action.id)).toEqual(['a1']);
  });

  it('本地独有的行动卡进入 merged，只有本机发布的上传', () => {
    const localOnly = makeAction('local-1', '本机新发起', '2026-12-12T10:00:00.000Z', true);
    const demoSeed = makeAction('demo-1', '演示种子卡', '2026-12-12T09:00:00.000Z', false);
    const remoteOnly = makeAction('remote-1', '别的设备发起', '2026-12-12T11:00:00.000Z', true);

    const { merged, toPush } = mergeActions([localOnly, demoSeed], [remoteOnly]);

    expect(merged.map((action) => action.id).sort()).toEqual(['demo-1', 'local-1', 'remote-1']);
    expect(toPush.map((action) => action.id)).toEqual(['local-1']);
  });

  it('演示种子卡即使本地时间戳更新也不上传，避免污染共享广场', () => {
    const localDemo = makeAction('demo-2', '本地演示卡', '2026-12-12T12:00:00.000Z', false);
    const remote = makeAction('demo-2', '远端演示卡', '2026-12-11T12:00:00.000Z', false);

    const { merged, toPush } = mergeActions([localDemo], [remote]);

    expect(merged[0].title).toBe('本地演示卡');
    expect(toPush).toHaveLength(0);
  });

  it('两侧都缺失时间戳时按 0 处理，远端版本收敛且不重复', () => {
    const local = makeAction('a1', '本地无时间戳');
    const remote = makeAction('a1', '远端无时间戳');

    const { merged, toPush } = mergeActions([local], [remote]);

    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe('远端无时间戳');
    expect(toPush).toHaveLength(0);
  });
});

describe('selectPushable 去重上传', () => {
  it('没有同步时间戳的卡片才上传，已同步过的跳过', () => {
    const fresh = makeAction('new-1', '本机新发起', undefined, true);
    const synced = makeAction('old-1', '早就同步过', '2026-12-11T08:00:00.000Z', true);

    const picked = selectPushable([fresh, synced], { 'old-1': '2026-12-11T08:00:00.000Z' });

    expect(picked.map((action) => action.id)).toEqual(['new-1']);
  });

  it('服务端重置后 force：mine 里的卡即使有时间戳也重新上传，不在 mine 的仍跳过', () => {
    const mineCard = makeAction('mine-1', '我之前上传过', '2026-12-11T08:00:00.000Z', true);
    const foreignCard = makeAction('other-1', '别人的卡', '2026-12-11T08:00:00.000Z', true);
    const stamps = {
      'mine-1': '2026-12-11T08:00:00.000Z',
      'other-1': '2026-12-11T08:00:00.000Z',
    };

    expect(selectPushable([mineCard, foreignCard], stamps, { force: false, mine: ['mine-1'] })).toHaveLength(0);
    expect(selectPushable([mineCard, foreignCard], stamps, { force: true, mine: ['mine-1'] }).map((action) => action.id))
      .toEqual(['mine-1']);
  });

  it('force 时没有时间戳的卡片照常上传', () => {
    const fresh = makeAction('new-1', '本机新发起', undefined, true);

    expect(selectPushable([fresh], {}, { force: true, mine: [] }).map((action) => action.id)).toEqual(['new-1']);
  });
});

describe('shouldRecover 服务端重置判定', () => {
  it('首次使用（没有实例记录也没有上传记录）不判为重置', () => {
    expect(shouldRecover('', 'inst-a', 0)).toBe(false);
  });

  it('没有实例记录但本机有上传记录时判为重置', () => {
    expect(shouldRecover('', 'inst-a', 3)).toBe(true);
  });

  it('实例标识变化判为重置，未变化不判重置', () => {
    expect(shouldRecover('inst-a', 'inst-b', 2)).toBe(true);
    expect(shouldRecover('inst-a', 'inst-a', 2)).toBe(false);
  });

  it('服务端没有返回实例标识时不误判', () => {
    expect(shouldRecover('inst-a', '', 5)).toBe(false);
  });
});

describe('本地备份轮转', () => {
  let store: Storage;

  beforeEach(() => {
    store = createMemoryStorage();
    installStorage(store);
  });

  afterEach(() => {
    installStorage(undefined);
  });

  it('最多保留 5 份快照，超出丢最旧的', () => {
    for (let index = 1; index <= 7; index += 1) {
      appendBackup([makeAction(`keep-${index}`, `第 ${index} 次同步`)]);
    }

    const backups = listBackups();
    expect(backups).toHaveLength(5);
    expect(backups[0].actions[0].id).toBe('keep-3');
    expect(backups[4].actions[0].id).toBe('keep-7');
    expect(latestBackup()?.actions[0].id).toBe('keep-7');
    expect(JSON.parse(store.getItem('tonglu-backup-v1') as string)).toHaveLength(5);
  });

  it('localStorage 不可用时静默跳过，不抛异常', () => {
    installStorage(undefined);

    expect(() => appendBackup([makeAction('x-1', '无存储')])).not.toThrow();
    expect(listBackups()).toEqual([]);
    expect(latestBackup()).toBeNull();
  });
});

describe('stampOf 与 computeSince', () => {
  it('updatedAt 优先，缺失时回退 createdAt，都缺失视为 0', () => {
    const withUpdated = { ...makeAction('a1', '有 updatedAt'), updatedAt: '2026-12-12T10:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z' };
    const withCreated = { ...makeAction('a2', '只有 createdAt'), createdAt: '2026-12-02T00:00:00.000Z' };
    const bare = makeAction('a3', '都没有');

    expect(stampOf(withUpdated)).toBe(new Date('2026-12-12T10:00:00.000Z').getTime());
    expect(stampOf(withCreated)).toBe(new Date('2026-12-02T00:00:00.000Z').getTime());
    expect(stampOf(bare)).toBe(0);
  });

  it('computeSince 取最大时间戳，空列表返回空串', () => {
    const actions = [
      makeAction('a1', '旧', '2026-12-10T08:00:00.000Z'),
      makeAction('a2', '新', '2026-12-12T09:30:00.000Z'),
      makeAction('a3', '无时间戳'),
    ];

    expect(computeSince(actions)).toBe('2026-12-12T09:30:00.000Z');
    expect(computeSince([])).toBe('');
    expect(computeSince([makeAction('a4', '无时间戳')])).toBe('');
  });
});

describe('normalizeBase 地址规范化', () => {
  it('接受 https 地址并去掉末尾斜杠与空白', () => {
    expect(normalizeBase(' https://api.tonglu.example/ ')).toBe('https://api.tonglu.example');
    expect(normalizeBase('https://api.tonglu.example///')).toBe('https://api.tonglu.example');
    expect(normalizeBase('https://tonglu.example/api')).toBe('https://tonglu.example/api');
  });

  it('仅本机调试允许 http://localhost', () => {
    expect(normalizeBase('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(normalizeBase('HTTP://LocalHost:8787')).toBe('HTTP://LocalHost:8787');
  });

  it('拒绝非 https、非本机地址与空值', () => {
    expect(normalizeBase('http://tonglu.example')).toBeNull();
    expect(normalizeBase('http://127.0.0.1:8787')).toBeNull();
    expect(normalizeBase('tonglu.example')).toBeNull();
    expect(normalizeBase('/api')).toBeNull();
    expect(normalizeBase('https://')).toBeNull();
    expect(normalizeBase('   ')).toBeNull();
    expect(normalizeBase(null)).toBeNull();
    expect(normalizeBase(undefined)).toBeNull();
  });
});

describe('classifyAuthFailure 会话失效判定', () => {
  it('HTTP 401 或鉴权错误码判为需要重新登录', () => {
    expect(classifyAuthFailure(new RemoteError('登录已失效', { kind: 'auth', status: 401 }))).toBe(true);
    expect(classifyAuthFailure(new RemoteError('口令错误', { kind: 'http', status: 400, code: 'BAD_CREDENTIALS' }))).toBe(true);
    expect(classifyAuthFailure(new RemoteError('token 过期', { kind: 'auth', code: 'TOKEN_EXPIRED' }))).toBe(true);
    expect(classifyAuthFailure(new RemoteError('未授权', { kind: 'http', status: 403, code: 'UNAUTHORIZED' }))).toBe(true);
  });

  it('网络错误、5xx、权限不足不判为需要重新登录', () => {
    expect(classifyAuthFailure(new RemoteError('断网', { kind: 'network', code: 'FETCH_FAILED' }))).toBe(false);
    expect(classifyAuthFailure(new RemoteError('服务器出错', { kind: 'http', status: 500 }))).toBe(false);
    expect(classifyAuthFailure(new RemoteError('只能改自己的卡', { kind: 'auth', status: 403 }))).toBe(false);
    expect(classifyAuthFailure(new Error('普通错误'))).toBe(false);
    expect(classifyAuthFailure(null)).toBe(false);
  });
});

describe('reauthState 状态补丁', () => {
  it('清会话、置 reauth、记下待回传条数，不动本地数据', () => {
    expect(reauthState(3)).toEqual({ session: null, status: 'reauth', error: null, pendingMineCount: 3 });
    expect(reauthState(-2).pendingMineCount).toBe(0);
    expect(reauthState(1.6).pendingMineCount).toBe(1);
  });
});

describe('syncNow 遇到 401（服务端重置后旧 token 过期）', () => {
  let store: Storage;

  beforeEach(() => {
    store = createMemoryStorage();
    installStorage(store);
    setRemoteBase('https://tonglu.test');
    setSession({ base: 'https://tonglu.test', token: 'stale-token', user: { id: 'u-old', username: 'lin' } });
    addMine(['mine-1', 'mine-2']);
    saveActions([makeAction('mine-1', '本机卡一'), makeAction('mine-2', '本机卡二')]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    installStorage(undefined);
  });

  it('返回 needsReauth 与待回传条数，清会话但保留 mine 与本地行动卡', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse({
          ok: true,
          data: { status: 'ok', time: '2026-12-12T00:00:00.000Z', version: 'test', users: 0, actions: 0, instanceId: 'inst-new' },
        });
      }
      return jsonResponse({ ok: false, error: { code: 'UNAUTHORIZED', message: '登录已失效' } }, 401);
    });

    const result = await syncNow();

    expect(result.needsReauth).toBe(true);
    expect(result.pendingMineCount).toBe(2);
    expect(result.recovered).toBe(false);
    expect(getSession()).toBeNull();
    expect(readMine()).toEqual(['mine-1', 'mine-2']);
    expect(loadActions([]).map((action) => action.id).sort()).toEqual(['mine-1', 'mine-2']);
    // 失败时不应记下新实例，否则下次同步不会再走自愈回传。
    expect(getInstanceId()).toBe('');
  });

  it('reauthState 与清会话后的真实状态一致', () => {
    expect(store.getItem('tonglu-remote-v1:session')).not.toBeNull();
    expect(reauthState(readMine().length)).toEqual({ session: null, status: 'reauth', error: null, pendingMineCount: 2 });
  });
});

describe('统一远端会话', () => {
  afterEach(() => installStorage(undefined));

  it('沿用原 session key，并保留昵称、登录渠道与可选账号字段', () => {
    const store = createMemoryStorage();
    installStorage(store);
    setSession({
      base: 'https://tonglu.test',
      token: 'token-phone',
      user: {
        id: 'u-phone',
        username: 'phone_13800001111',
        nickname: '手机同路人',
        channel: 'phone',
        phone: '13800001111',
      },
    });

    expect(store.getItem('tonglu-remote-v1:session')).not.toBeNull();
    expect(getSession()?.user).toEqual({
      id: 'u-phone',
      username: 'phone_13800001111',
      nickname: '手机同路人',
      channel: 'phone',
      phone: '13800001111',
    });
  });

  it('旧版只有 id 与用户名的会话仍可读取', () => {
    const store = createMemoryStorage();
    installStorage(store);
    store.setItem('tonglu-remote-v1:session', JSON.stringify({
      base: 'https://tonglu.test',
      token: 'legacy-token',
      user: { id: 'u-legacy', username: 'legacy_user' },
    }));

    expect(getSession()?.user).toEqual({ id: 'u-legacy', username: 'legacy_user' });
  });
});
