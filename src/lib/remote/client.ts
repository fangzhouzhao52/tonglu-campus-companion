/** 云端同步：统一的 HTTP 客户端。所有失败一律抛出 RemoteError，绝不静默吞掉。 */

import { getRemoteBase } from './config';

export const REMOTE_TIMEOUT_MS = 15_000;

export type RemoteErrorKind = 'network' | 'http' | 'auth';

export type RemoteErrorMeta = {
  kind: RemoteErrorKind;
  status?: number;
  code?: string;
};

export class RemoteError extends Error {
  readonly kind: RemoteErrorKind;
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, meta: RemoteErrorMeta) {
    super(message);
    this.name = 'RemoteError';
    this.kind = meta.kind;
    this.status = meta.status;
    this.code = meta.code;
  }
}

type ApiFailure = {
  ok: false;
  error?: { code?: string; message?: string };
};

type ApiSuccess<T> = {
  ok: true;
  data: T;
};

type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  token?: string | null;
  timeoutMs?: number;
  /** 额外请求头（例如备份接口的 x-export-key）。 */
  headers?: Record<string, string>;
};

function httpKind(status: number): RemoteErrorKind {
  return status === 401 || status === 403 ? 'auth' : 'http';
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const base = getRemoteBase();
  if (!base) {
    throw new RemoteError('还没有配置服务器地址', { kind: 'network', code: 'NO_BASE' });
  }

  const timeoutMs = options.timeoutMs ?? REMOTE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.headers) Object.assign(headers, options.headers);

  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = controller.signal.aborted;
    throw new RemoteError(
      aborted
        ? `请求超时：${Math.round(timeoutMs / 1000)} 秒内没有收到服务器回应`
        : `网络请求失败：${error instanceof Error ? error.message : '无法建立连接'}`,
      { kind: 'network', code: aborted ? 'TIMEOUT' : 'FETCH_FAILED' },
    );
  } finally {
    clearTimeout(timer);
  }

  let text = '';
  try {
    text = await response.text();
  } catch {
    text = '';
  }

  let payload: ApiEnvelope<T> | null = null;
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object') payload = parsed as ApiEnvelope<T>;
    } catch {
      payload = null;
    }
  }

  if (!payload) {
    throw new RemoteError(`服务器返回的不是同路接口数据（HTTP ${response.status}）`, {
      kind: httpKind(response.status),
      status: response.status,
      code: 'BAD_PAYLOAD',
    });
  }

  if (payload.ok === false) {
    const code = payload.error?.code;
    const message = payload.error?.message?.trim() || `服务器返回错误（HTTP ${response.status}）`;
    throw new RemoteError(message, { kind: httpKind(response.status), status: response.status, code });
  }

  if (payload.ok !== true || !response.ok) {
    throw new RemoteError(`服务器返回了无法识别的响应（HTTP ${response.status}）`, {
      kind: httpKind(response.status),
      status: response.status,
      code: 'BAD_ENVELOPE',
    });
  }

  return payload.data;
}

/** 把异常翻译成可执行的中文提示，供界面直接展示。 */
export function describeRemoteError(error: unknown, base: string = getRemoteBase()): string {
  const hostHint = base ? `${base}/api/health` : '服务器地址';
  if (error instanceof RemoteError) {
    switch (error.code) {
      case 'NO_BASE':
        return '还没有填写服务器地址。请填 https:// 开头的地址；在本机调试时可以填 http://localhost 开头的地址。';
      case 'TIMEOUT':
        return `连不上服务器：请求超过 ${Math.round(REMOTE_TIMEOUT_MS / 1000)} 秒没有回应。请确认服务已启动，并在浏览器里直接打开 ${hostHint} 试一次。`;
      case 'FETCH_FAILED':
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return '当前设备处于离线状态。可以先在本机继续使用，网络恢复后再点「立即同步」。';
        }
        return `连不上服务器：地址写错、服务未启动，或被网络拦截。请在浏览器里直接打开 ${hostHint}，能返回 JSON 才说明地址正确。`;
      case 'BAD_PAYLOAD':
        return `这个地址返回的不是同路后端数据（HTTP ${error.status ?? '未知'}）。请检查是否把前端页面地址填了进来，正确的地址形如 https://your-host（不要带 /api）。`;
      case 'NO_SESSION':
        return '还没有登录云端账号。请先填写用户名与口令，点「登录」或「注册」。';
      case 'LOCAL_WRITE_FAILED':
        return error.message;
      case 'USER_EXISTS':
        return '这个用户名已经被注册。请改用「登录」，或换一个用户名再注册。';
      case 'BAD_CREDENTIALS':
        return '账号或口令不正确。请重新输入；第一次使用这台服务器请先点「注册」。';
      default:
        break;
    }
    if (error.status !== undefined && error.status >= 500) {
      return `服务端出错了（HTTP ${error.status}）。请稍后再试；如果一直失败，请把这条提示发给维护者。`;
    }
    if (error.status === 404) {
      return `服务器上找不到这个接口（HTTP 404）。可能是服务端版本较旧，或地址末尾多了 /api。`;
    }
    if (error.status === 403) {
      return '没有权限：只能修改自己发起的行动卡。';
    }
    if (error.kind === 'auth') {
      return '登录状态已失效或账号口令不正确，请重新登录。';
    }
    return error.message;
  }
  return error instanceof Error ? error.message : '未知错误，请稍后重试。';
}
