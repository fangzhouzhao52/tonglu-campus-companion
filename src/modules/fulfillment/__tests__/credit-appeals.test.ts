import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPEAL_STATUS_LABELS, appealAvailability, canAppeal } from '../CreditAppeals';
import { listMyAppeals, submitAppeal } from '../../../lib/remote/api';
import { setRemoteBase } from '../../../lib/remote/config';
import { clearSession, setSession } from '../../../lib/remote/token';
import type { CreditEvent } from '../types';
import { createMemoryStorage, installStorage } from '../../../lib/__tests__/memoryStorage';

/**
 * 扣分申诉：纯判定（哪些事件给入口、未登录时怎么说明）+ 云端接口封装。
 * 结案的审计逻辑在服务端，由 server/test/api.test.mjs 覆盖。
 */
const BASE = 'https://tonglu.test';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  return ((init?.headers ?? {}) as Record<string, string>)[name];
}

function creditEvent(overrides: Partial<CreditEvent> = {}): CreditEvent {
  return {
    id: 'c1',
    actionId: 'a1',
    type: 'no-show',
    delta: -20,
    at: '2026-12-21T10:00:00.000Z',
    createdAt: '2026-12-21T10:00:00.000Z',
    role: 'guest',
    ...overrides,
  };
}

function login(): void {
  setSession({ base: BASE, token: 'tok-1', user: { id: 'u1', username: 'appeal_user' } });
}

beforeEach(() => {
  installStorage(createMemoryStorage());
  setRemoteBase(BASE);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearSession();
  installStorage(undefined);
});

describe('canAppeal：哪些扣分给申诉入口', () => {
  it('普通扣分事件可以申诉', () => {
    expect(canAppeal(creditEvent(), new Set())).toBe(true);
  });

  it('加分事件不给入口（没什么可申诉的）', () => {
    expect(canAppeal(creditEvent({ type: 'complete', delta: 3 }), new Set())).toBe(false);
    expect(canAppeal(creditEvent({ type: 'on-time', delta: 1 }), new Set())).toBe(false);
  });

  it('已撤销的扣分不给入口，分数已经恢复', () => {
    expect(canAppeal(creditEvent({ reversedAt: '2026-12-21T12:00:00.000Z', reversalReason: '申诉成立' }), new Set())).toBe(false);
  });

  it('已经提交过申诉的扣分不给入口（同一条只受理一次）', () => {
    expect(canAppeal(creditEvent({ id: 'c1' }), new Set(['c1']))).toBe(false);
    expect(canAppeal(creditEvent({ id: 'c2' }), new Set(['c1']))).toBe(true);
  });

  it('状态文案覆盖三种处理结果', () => {
    expect(Object.keys(APPEAL_STATUS_LABELS).sort()).toEqual(['approved', 'pending', 'rejected']);
    expect(APPEAL_STATUS_LABELS.approved).toContain('已撤销');
  });
});

describe('appealAvailability：未配置服务器 / 未登录时如实说明', () => {
  it('没有服务器地址时提示要先连云端', () => {
    setRemoteBase('');
    const result = appealAvailability();
    expect(result.ok).toBe(false);
    expect(result.hint).toContain('服务器地址');
  });

  it('有地址但没登录时提示申诉跟着云端账号走', () => {
    const result = appealAvailability();
    expect(result.ok).toBe(false);
    expect(result.hint).toContain('登录云端');
  });

  it('登录后放行', () => {
    login();
    expect(appealAvailability()).toEqual({ ok: true, hint: '' });
  });
});

describe('申诉云端接口封装', () => {
  it('submitAppeal 提交到 /api/appeals 并带令牌与理由', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/appeals`);
      expect(init?.method).toBe('POST');
      expect(headerOf(init, 'Authorization')).toBe('Bearer tok-1');
      expect(JSON.parse(String(init?.body))).toEqual({ eventId: 'c1', reason: '当天临时被导师叫走' });
      return jsonResponse({
        ok: true,
        data: {
          appeal: { id: 'ap_1', eventId: 'c1', status: 'pending', delta: -20 },
          note: '已提交，需运营方人工处理，不会自动通过',
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await submitAppeal('tok-1', 'c1', '当天临时被导师叫走');
    expect(result.appeal.status).toBe('pending');
    expect(result.note).toContain('不会自动通过');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('listMyAppeals 走 GET /api/me/appeals，不发送请求体', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/me/appeals`);
      expect(init?.method ?? 'GET').toBe('GET');
      expect(headerOf(init, 'Authorization')).toBe('Bearer tok-1');
      expect(init?.body).toBeUndefined();
      return jsonResponse({ ok: true, data: { appeals: [{ id: 'ap_1', eventId: 'c1', status: 'rejected', delta: -20 }], note: 'n' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await listMyAppeals('tok-1');
    expect(result.appeals).toHaveLength(1);
    expect(result.appeals[0].status).toBe('rejected');
  });

  it('服务端拒绝时抛出可读错误，不静默吞掉', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(
      { ok: false, error: { code: 'ALREADY_APPEALED', message: '这条扣分已经提交过申诉，正在等运营方处理' } },
      409,
    )));

    await expect(submitAppeal('tok-1', 'c1', '再申诉一次')).rejects.toThrow(/已经提交过申诉/);
  });
});
