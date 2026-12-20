import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countUnread, getReadMap, latestFromOthers, markThreadRead } from './unread';
import type { ThreadMessage } from '../../lib/remote/threads';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, String(value)); },
  removeItem: (key: string) => { store.delete(key); },
});

function message(id: string, authorId: string, at: string, kind: 'user' | 'system' = 'user'): ThreadMessage {
  return { id, actionId: 'a1', kind, authorId, text: `消息${id}`, at };
}

beforeEach(() => store.clear());

describe('云端线程未读', () => {
  it('只统计别人发的、晚于已读时间的用户消息', () => {
    const messages = [
      message('1', 'other', '2026-12-20T10:00:00Z'),
      message('2', 'me', '2026-12-20T10:01:00Z'),
      message('3', 'other', '2026-12-20T10:02:00Z', 'system'),
      message('4', 'other', '2026-12-20T10:03:00Z'),
    ];
    expect(countUnread(messages, 'me', Date.parse('2026-12-20T09:59:00Z'))).toBe(2);
    expect(countUnread(messages, 'me', Date.parse('2026-12-20T10:02:30Z'))).toBe(1);
    expect(countUnread(messages, 'me', Date.now())).toBe(0);
  });

  it('预览取最后一条别人说的话', () => {
    const messages = [message('1', 'other', '2026-12-20T10:00:00Z'), message('2', 'me', '2026-12-20T10:01:00Z')];
    expect(latestFromOthers(messages, 'me')?.id).toBe('1');
    expect(latestFromOthers(messages.filter((item) => item.authorId === 'me'), 'me')).toBeUndefined();
  });

  it('已读标记写入本机并参与计算', () => {
    expect(getReadMap()).toEqual({});
    const map = markThreadRead('a1');
    expect(map.a1).toBeGreaterThan(0);
    expect(getReadMap().a1).toBe(map.a1);
  });

  it('已读时间损坏时按未读处理而不是抛错', () => {
    store.set('tonglu-thread-read-v1', '{bad json');
    expect(getReadMap()).toEqual({});
  });
});
