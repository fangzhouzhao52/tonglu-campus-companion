/** 云端同步：登录会话（base + token + user）的本地持久化。 */

export const SESSION_KEY = 'tonglu-remote-v1:session';
/** 上次成功登录/注册的用户名：服务端被重置后用于回填，让用户用同一个名字重建账号。 */
export const LAST_USER_KEY = 'tonglu-remote-v1:lastUser';

export type RemoteSessionUser = {
  id: string;
  username: string;
  nickname?: string;
  channel?: 'password' | 'email' | 'phone' | 'oauth';
  phone?: string;
  email?: string;
  provider?: 'wechat' | 'douyin';
};

export type RemoteSession = {
  base: string;
  token: string;
  user: RemoteSessionUser;
};

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function sanitize(raw: unknown): RemoteSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const base = typeof item.base === 'string' ? item.base.trim() : '';
  const token = typeof item.token === 'string' ? item.token.trim() : '';
  const user = item.user && typeof item.user === 'object' ? item.user as Record<string, unknown> : null;
  const id = user && typeof user.id === 'string' ? user.id.trim() : '';
  const username = user && typeof user.username === 'string' ? user.username.trim() : '';
  if (!base || !token || !id || !username || !user) return null;

  const nickname = typeof user.nickname === 'string' ? user.nickname.trim() : '';
  const rawChannel = typeof user.channel === 'string' ? user.channel : '';
  const channel = ['password', 'email', 'phone', 'oauth'].includes(rawChannel)
    ? rawChannel as RemoteSessionUser['channel']
    : undefined;
  const phone = typeof user.phone === 'string' ? user.phone.trim() : '';
  const email = typeof user.email === 'string' ? user.email.trim() : '';
  const rawProvider = typeof user.provider === 'string' ? user.provider : '';
  const provider = rawProvider === 'wechat' || rawProvider === 'douyin' ? rawProvider : undefined;

  return {
    base,
    token,
    user: {
      id,
      username,
      ...(nickname ? { nickname } : {}),
      ...(channel ? { channel } : {}),
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
      ...(provider ? { provider } : {}),
    },
  };
}

export function getSession(): RemoteSession | null {
  const store = getStorage();
  if (!store) return null;
  try {
    const saved = store.getItem(SESSION_KEY);
    if (!saved) return null;
    return sanitize(JSON.parse(saved));
  } catch {
    return null;
  }
}

export function setSession(session: RemoteSession): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // 写入失败时本次会话仍在内存里可用（由调用方持有返回值），刷新后需要重新登录。
  }
}

export function clearSession(): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(SESSION_KEY);
  } catch {
    // 清除失败时忽略，页面会提示重新登录。
  }
}

/** 读取上次使用的用户名（只做界面回填，不含任何凭据）。 */
export function getLastUsername(): string {
  const store = getStorage();
  if (!store) return '';
  try {
    return (store.getItem(LAST_USER_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function setLastUsername(username: string): void {
  const store = getStorage();
  if (!store) return;
  const normalized = username.trim();
  if (!normalized) return;
  try {
    store.setItem(LAST_USER_KEY, normalized);
  } catch {
    // 回填失败不影响登录，忽略。
  }
}
