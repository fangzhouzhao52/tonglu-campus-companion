/**
 * 云端消息线程：把 /api/actions/:id/join 与 /api/threads/:actionId 封装成界面可直接调用的函数。
 * 所有失败都抛出带中文提示的错误，调用方直接把 message 展示出来即可。
 */

import { describeRemoteError, RemoteError } from './client';
import {
  joinAction as joinActionRequest,
  listThread as listThreadRequest,
  sendMessage as sendMessageRequest,
} from './api';
import { getSession } from './token';

export type ThreadMessage = {
  id: string;
  actionId: string;
  kind: 'system' | 'user';
  authorId?: string;
  authorName?: string;
  text: string;
  at: string;
};

export type JoinResult = {
  /** 加入成功后为 true；服务端会同时写一条 system 消息。 */
  joined: boolean;
  messages: ThreadMessage[];
};

/** 单条消息的可见长度上限，与服务端保持一致。 */
export const THREAD_TEXT_MAX = 500;
/** 申请加入时留言的长度上限。 */
export const JOIN_MESSAGE_MAX = 200;

export function isLoggedIn(): boolean {
  const session = getSession();
  return Boolean(session && session.token.trim() && session.base.trim());
}

function requireToken(): string {
  const session = getSession();
  const token = session?.token?.trim() ?? '';
  if (!token) {
    throw new RemoteError('还没有登录云端账号：先登录，才能在这张行动卡上留言。', {
      kind: 'auth',
      code: 'NO_SESSION',
    });
  }
  return token;
}

function timeOf(iso: string): number {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? 0 : time;
}

/** 服务端字段原样保留，只补上类型与升序；坏数据直接丢掉，避免界面渲染出空气泡。 */
function normalizeMessages(raw: unknown): ThreadMessage[] {
  if (!Array.isArray(raw)) return [];
  const list: ThreadMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const text = typeof record.text === 'string' ? record.text : '';
    if (!id || !text) continue;
    list.push({
      id,
      actionId: typeof record.actionId === 'string' ? record.actionId : '',
      kind: record.kind === 'system' ? 'system' : 'user',
      ...(typeof record.authorId === 'string' ? { authorId: record.authorId } : {}),
      ...(typeof record.authorName === 'string' ? { authorName: record.authorName } : {}),
      text,
      at: typeof record.at === 'string' ? record.at : '',
    });
  }
  return list.sort((a, b) => timeOf(a.at) - timeOf(b.at));
}

/**
 * 把接口异常翻译成可执行的中文提示：
 * - 404：这张卡已被删掉
 * - 401：登录失效
 * - 403：已经是参与者，或没有访问权
 * - 网络/超时/5xx：沿用 client 的说明
 */
function translateThreadError(error: unknown): never {
  if (error instanceof RemoteError) {
    if (error.status === 404) {
      throw new RemoteError('这张卡已不存在：可能已被发起人删除，请回到广场看看别的同路。', {
        kind: 'http',
        status: 404,
        code: 'ACTION_GONE',
      });
    }
    if (error.status === 401) {
      throw new RemoteError('登录状态已失效：请重新登录云端账号后再试。', {
        kind: 'auth',
        status: 401,
        code: 'THREAD_UNAUTHORIZED',
      });
    }
    if (error.status === 403) {
      throw new RemoteError('你已经是参与者（已加入这条线程），或无权访问它。', {
        kind: 'auth',
        status: 403,
        code: 'THREAD_FORBIDDEN',
      });
    }
    if (error.kind === 'network' || (error.status !== undefined && error.status >= 500)) {
      throw new RemoteError(describeRemoteError(error), { kind: error.kind, status: error.status, code: error.code });
    }
    throw error;
  }
  throw new RemoteError(describeRemoteError(error), { kind: 'http', code: 'THREAD_FAILED' });
}

function normalizeText(text: string, emptyMessage: string, max: number): string {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new RemoteError(emptyMessage, { kind: 'http', code: 'EMPTY_TEXT' });
  }
  if (trimmed.length > max) {
    throw new RemoteError(`一条消息最多 ${max} 字，现在有 ${trimmed.length} 字，请删短一些。`, {
      kind: 'http',
      code: 'TEXT_TOO_LONG',
    });
  }
  return trimmed;
}

/** 申请加入某张行动卡：当前用户进入参与者列表，并留下第一句话。 */
export async function joinAction(actionId: string, message: string): Promise<JoinResult> {
  const token = requireToken();
  const id = actionId.trim();
  if (!id) {
    throw new RemoteError('缺少行动卡 id，无法申请加入。', { kind: 'http', code: 'BAD_ACTION_ID' });
  }
  const text = normalizeText(message, '申请留言不能为空：先写一句想对发起人说的话。', JOIN_MESSAGE_MAX);
  try {
    const data = await joinActionRequest(token, id, text);
    return { joined: true, messages: normalizeMessages(data.messages) };
  } catch (error) {
    translateThreadError(error);
  }
}

/** 读取整条线程；只有发起者与参与者能读，其他人会被服务端拒绝（403）。 */
export async function listThread(actionId: string): Promise<ThreadMessage[]> {
  const token = requireToken();
  const id = actionId.trim();
  if (!id) {
    throw new RemoteError('缺少行动卡 id，无法读取消息。', { kind: 'http', code: 'BAD_ACTION_ID' });
  }
  try {
    return normalizeMessages(await listThreadRequest(token, id));
  } catch (error) {
    translateThreadError(error);
  }
}

/** 在线程里补发一条消息。 */
export async function sendThreadMessage(actionId: string, text: string): Promise<ThreadMessage> {
  const token = requireToken();
  const id = actionId.trim();
  if (!id) {
    throw new RemoteError('缺少行动卡 id，无法发送消息。', { kind: 'http', code: 'BAD_ACTION_ID' });
  }
  const body = normalizeText(text, '消息不能为空：写一句再发出去。', THREAD_TEXT_MAX);
  try {
    const message = await sendMessageRequest(token, id, body);
    const [normalized] = normalizeMessages([message]);
    if (!normalized) {
      throw new RemoteError('服务器返回的消息格式无法识别，请刷新后再试。', { kind: 'http', code: 'BAD_MESSAGE' });
    }
    return normalized;
  } catch (error) {
    translateThreadError(error);
  }
}
