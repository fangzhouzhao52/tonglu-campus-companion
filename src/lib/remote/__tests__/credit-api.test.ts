import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmParticipant, deleteAction, markCounterpartViolation } from '../api';
import { setRemoteBase } from '../config';
import { createMemoryStorage, installStorage } from '../../__tests__/memoryStorage';

const BASE = 'https://tonglu.test';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  return ((init?.headers ?? {}) as Record<string, string>)[name];
}

/**
 * 信用相关的三个云端封装：违约标记、受限档确认、删卡（含 host-cancel 回执）。
 * 只验证请求形状与返回值透传，业务规则由服务端与共享规则模块的测试覆盖。
 */
describe('信用相关云端接口封装', () => {
  beforeEach(() => {
    installStorage(createMemoryStorage());
    setRemoteBase(BASE);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    installStorage(undefined);
  });

  it('markCounterpartViolation 提交到 /api/me/credit 并带令牌与理由', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/me/credit`);
      expect(init?.method).toBe('POST');
      expect(headerOf(init, 'Authorization')).toBe('Bearer tok-1');
      expect(JSON.parse(String(init?.body))).toEqual({
        actionId: 'a1',
        type: 'errand-delivery',
        reason: '约定时间未送达',
      });
      // 服务端只回传本次事件与对方分数，不再带对方完整流水
      return jsonResponse({ ok: true, data: { score: 45, event: { id: 'c1', type: 'errand-delivery', delta: -15 } } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await markCounterpartViolation('tok-1', 'a1', 'errand-delivery', '约定时间未送达');

    // 返回的是被标记者的分数，调用方不能把它当成自己的分数合并
    expect(result.score).toBe(45);
    expect(result.event.delta).toBe(-15);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('markCounterpartViolation 不传理由时 body 里不带 reason 字段', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual({ actionId: 'a1', type: 'errand-payment' });
      return jsonResponse({ ok: true, data: { score: 35, event: {} } });
    });
    vi.stubGlobal('fetch', fetchMock);

    await markCounterpartViolation('tok-1', 'a1', 'errand-payment');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('confirmParticipant 走 /api/actions/:id/confirm，婉拒时 approve=false', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/actions/a1/confirm`);
      expect(init?.method).toBe('POST');
      expect(headerOf(init, 'Authorization')).toBe('Bearer tok-1');
      expect(JSON.parse(String(init?.body))).toEqual({ userId: 'u-2', approve: false });
      return jsonResponse({ ok: true, data: { action: { id: 'a1', participants: [] }, messages: [], approved: false } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await confirmParticipant('tok-1', 'a1', 'u-2', false);
    expect(result.approved).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('confirmParticipant 默认 approve=true，且行动 id 会被 URL 编码', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/actions/a%2F1/confirm`);
      expect(JSON.parse(String(init?.body))).toEqual({ userId: 'u-2', approve: true });
      return jsonResponse({ ok: true, data: { action: { id: 'a/1' }, messages: [], approved: true } });
    });
    vi.stubGlobal('fetch', fetchMock);

    await confirmParticipant('tok-1', 'a/1', 'u-2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('deleteAction 透传服务端返回的 host-cancel 信用事件', async () => {
    const creditEvent = { id: 'c9', actionId: 'a1', type: 'host-cancel', delta: -15, role: 'host' };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/actions/a1`);
      expect(init?.method).toBe('DELETE');
      expect(headerOf(init, 'Authorization')).toBe('Bearer tok-1');
      return jsonResponse({ ok: true, data: { deleted: true, id: 'a1', creditEvent } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await deleteAction('tok-1', 'a1');
    expect(result.deleted).toBe(true);
    expect(result.creditEvent?.type).toBe('host-cancel');
    expect(result.creditEvent?.delta).toBe(-15);
  });

  it('deleteAction 删无人报名的卡时 creditEvent 为 null', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, data: { deleted: true, id: 'a2', creditEvent: null } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await deleteAction('tok-1', 'a2');
    expect(result.creditEvent).toBeNull();
  });

  it('服务端拒绝时抛出带 code 的 RemoteError（越权确认 / 重复标记）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(
      { ok: false, error: { code: 'FORBIDDEN', message: '只有发布者可以确认报名' } },
      403,
    )));
    await expect(confirmParticipant('tok-1', 'a1', 'u-2')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(
      { ok: false, error: { code: 'ALREADY_MARKED', message: '这张卡的该类违规已记录过，不能重复扣分' } },
      409,
    )));
    await expect(markCounterpartViolation('tok-1', 'a1', 'errand-delivery')).rejects.toMatchObject({ code: 'ALREADY_MARKED', status: 409 });
  });
});
