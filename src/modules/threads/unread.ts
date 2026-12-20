/**
 * 云端线程未读：以本机记录的“上次读到的时间”对比服务器消息时间。
 * 未读是真实服务器消息驱动的；已读时间只保存在本机，不同设备各自维护。
 */

import type { ThreadMessage } from '../../lib/remote/threads';

const STORAGE_KEY = 'tonglu-thread-read-v1';

export function getReadMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const map: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) map[key] = value;
    }
    return map;
  } catch {
    return {};
  }
}

export function markThreadRead(actionId: string): Record<string, number> {
  const map = { ...getReadMap(), [actionId]: Date.now() };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 隐私模式写不进去时，仅本次页面会话内生效
  }
  return map;
}

function timeOf(iso: string): number {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? 0 : time;
}

/** 别人发的、且晚于上次阅读时间的消息条数。系统消息不计入未读。 */
export function countUnread(messages: ThreadMessage[], myId: string, readAt: number): number {
  return messages.filter(
    (message) => message.kind === 'user' && message.authorId && message.authorId !== myId && timeOf(message.at) > readAt,
  ).length;
}

/** 线程里最新一条“别人说的话”，用于消息列表预览。 */
export function latestFromOthers(messages: ThreadMessage[], myId: string): ThreadMessage | undefined {
  const others = messages.filter((message) => message.kind === 'user' && message.authorId && message.authorId !== myId);
  return others[others.length - 1];
}
