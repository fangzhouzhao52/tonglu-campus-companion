import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLoggedIn, joinAction, listThread, sendThreadMessage } from '../threads';
import { setRemoteBase } from '../config';
import { clearSession, setSession } from '../token';
import { createMemoryStorage, installStorage } from '../../__tests__/memoryStorage';

const BASE = 'https://tonglu.test';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function threadMessage(id: string, at: string, text = `消息 ${id}`) {
  return {
    id,
    actionId: 'a1',
    kind: 'user' as const,
    authorId: 'u-1',
    authorName: '林同学',
    text,
    at,
  };
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  return headers[name];
}

describe('云端消息线程 threads', () => {
  beforeEach(() => {
    installStorage(createMemoryStorage());
    setRemoteBase(BASE);
    setSession({ base: BASE, token: 'tok-1', user: { id: 'u-1', username: '林同学' } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearSession();
    installStorage(undefined);
  });

  it('joinAction 带上 Bearer 令牌提交留言并返回整条线程', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/actions/a1/join`);
      expect(init?.method).toBe('POST');
      expect(headerOf(init, 'Authorization')).toBe('Bearer tok-1');
      expect(JSON.parse(String(init?.body))).toEqual({ message: '我下午三点到图书馆正门' });
      return jsonResponse({
        ok: true,
        data: {
          action: { id: 'a1' },
          messages: [threadMessage('m2', '2026-12-12T08:05:00.000Z'), threadMessage('m1', '2026-12-12T08:00:00.000Z')],
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await joinAction('a1', '  我下午三点到图书馆正门  ');

    expect(result.joined).toBe(true);
    expect(result.messages.map((message) => message.id)).toEqual(['m1', 'm2']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('joinAction 遇到 403 时给出中文提示：已加入或无权访问', async () => {
    vi.stubGlobal('fetch', async () =>
      jsonResponse({ ok: false, error: { code: 'FORBIDDEN', message: 'forbidden' } }, 403),
    );

    const error = await joinAction('a1', '想一起去自习').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain('无权');
    expect(message).toContain('已加入');
  });

  it('joinAction 遇到 404 时单独提示这个任务已不存在', async () => {
    vi.stubGlobal('fetch', async () => jsonResponse({ ok: false, error: { code: 'NOT_FOUND', message: 'gone' } }, 404));

    await expect(joinAction('a1', '还在吗')).rejects.toThrow('这个任务已不存在');
  });

  it('listThread 无论服务端顺序如何都按时间升序返回', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/threads/a1`);
      expect(headerOf(init, 'Authorization')).toBe('Bearer tok-1');
      return jsonResponse({
        ok: true,
        data: {
          messages: [
            threadMessage('m3', '2026-12-12T08:10:00.000Z'),
            threadMessage('m1', '2026-12-12T08:00:00.000Z'),
            threadMessage('m2', '2026-12-12T08:05:00.000Z'),
          ],
        },
      });
    });

    const messages = await listThread('a1');

    expect(messages.map((message) => message.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('sendThreadMessage 在本地拦截空文本与超长文本，不发起请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendThreadMessage('a1', '   ')).rejects.toThrow('消息不能为空');
    await expect(sendThreadMessage('a1', 'x'.repeat(501))).rejects.toThrow('最多 500 字');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sendThreadMessage 成功后只返回这一条消息', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${BASE}/api/threads/a1/messages`);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ text: '我到门口了' });
      return jsonResponse({ ok: true, data: { message: threadMessage('m9', '2026-12-12T09:00:00.000Z', '我到门口了') } });
    });

    const message = await sendThreadMessage('a1', ' 我到门口了 ');

    expect(message.id).toBe('m9');
    expect(message.text).toBe('我到门口了');
    expect(message.kind).toBe('user');
  });

  it('isLoggedIn 跟随会话有无变化', () => {
    expect(isLoggedIn()).toBe(true);
    clearSession();
    expect(isLoggedIn()).toBe(false);
  });
});
