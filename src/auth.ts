/**
 * 注册/登录：账号与 token 均由 server/ 提供，本文件只负责调用接口和保存会话。
 * 手机号验证码与第三方授权是演示通道：验证码由前端生成，服务端只校验格式。
 */
export type AuthMethod = 'phone' | 'email' | 'oauth';
export type OAuthProvider = 'wechat' | 'douyin';

export type AuthUser = {
  id: string;
  username: string;
  nickname: string;
  method: AuthMethod;
  phone?: string;
  email?: string;
  provider?: OAuthProvider;
  createdAt: string;
  /** 登录成功后随 session 保存的 JWT；refresSession / 登录时会挂载，便于前端调用后端接口。 */
  token?: string;
};

type ServerUser = {
  id: string;
  username: string;
  nickname: string;
  channel: 'password' | 'email' | 'phone' | 'oauth';
  phone?: string;
  email?: string;
  provider?: OAuthProvider;
  createdAt: string;
};

type AuthPayload = { token: string; user: ServerUser };

type AuthFailure = { ok: false; error: string };
export type AuthResult = { ok: true; user: AuthUser } | AuthFailure;
export type SmsResult = { ok: true; code: string } | AuthFailure;

const SESSION_KEY = 'tonglu-session-v2';
const SMS_TTL = 5 * 60 * 1000;
const DEFAULT_LOCAL_BASE = 'http://localhost:8000';

const smsCodes = new Map<string, { code: string; expiresAt: number }>();
const phonePattern = /^1[3-9]\d{9}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class ApiError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function resolveApiBase(): string {
  const env = (import.meta as ImportMeta & { readonly env?: Record<string, string | undefined> }).env;
  const configured = (env?.VITE_API_BASE ?? '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    return DEFAULT_LOCAL_BASE;
  }
  return '';
}

export async function api<T>(path: string, options: { method?: 'GET' | 'POST'; body?: unknown; token?: string } = {}): Promise<T> {
  const base = resolveApiBase();
  if (!base) {
    throw new ApiError('还没有配置注册服务器：部署时请设置 VITE_API_BASE，本机请先运行 npm run server:dev。');
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(
      controller.signal.aborted
        ? '注册服务器响应超时，请稍后重试。'
        : `连不上注册服务器（${base}），请先运行 npm run server:dev。`,
    );
  } finally {
    window.clearTimeout(timer);
  }

  let payload: { ok?: boolean; data?: T; error?: { message?: string } } | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!payload || payload.ok !== true || !response.ok) {
    const message = payload?.error?.message?.trim() || `注册服务器返回错误（HTTP ${response.status}）`;
    throw new ApiError(message, response.status);
  }
  return payload.data as T;
}

function methodOf(channel: ServerUser['channel']): AuthMethod {
  if (channel === 'phone') return 'phone';
  if (channel === 'oauth') return 'oauth';
  return 'email';
}

function toAuthUser(raw: ServerUser): AuthUser {
  return {
    id: raw.id,
    username: raw.username,
    nickname: raw.nickname || raw.username,
    method: methodOf(raw.channel),
    phone: raw.phone,
    email: raw.email,
    provider: raw.provider,
    createdAt: raw.createdAt,
  };
}

function readSession(): { token: string; user: AuthUser } | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; user?: unknown };
    const token = typeof parsed.token === 'string' ? parsed.token : '';
    const user = parsed.user as AuthUser | undefined;
    if (!token || !user || typeof user.id !== 'string' || typeof user.nickname !== 'string') return null;
    return { token, user };
  } catch {
    return null;
  }
}

function writeSession(token: string, user: AuthUser) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ token, user }));
    return true;
  } catch {
    return false;
  }
}

export function loadSession(): AuthUser | null {
  const session = readSession();
  if (!session) return null;
  // 首屏就用缓存里的 token 调接口，避免刷新后先发一批 401 请求
  return { ...session.user, token: session.token };
}

export function logout() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // 本地存储不可用时也不阻断退出流程。
  }
}

/** 启动时用 token 向服务器确认会话；网络暂时不可用时保留本机缓存。 */
export async function refreshSession(): Promise<AuthUser | null> {
  const session = readSession();
  if (!session) return null;
  try {
    const data = await api<{ user: ServerUser }>('/api/auth/me', { token: session.token });
    const user = toAuthUser(data.user);
    writeSession(session.token, user);
    return { ...user, token: session.token };
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      logout();
      return null;
    }
    return { ...session.user, token: session.token };
  }
}

function saveAuth(payload: AuthPayload): AuthResult {
  const user = toAuthUser(payload.user);
  if (!writeSession(payload.token, user)) {
    return { ok: false, error: '浏览器本地存储不可用，登录状态可能无法保持。' };
  }
  return { ok: true, user: { ...user, token: payload.token } };
}

function failure(error: unknown): AuthFailure {
  return { ok: false, error: error instanceof Error ? error.message : '操作失败，请稍后重试。' };
}

export function requestSmsCode(rawPhone: string): SmsResult {
  const phone = rawPhone.replace(/\D/g, '');
  if (!phonePattern.test(phone)) return { ok: false, error: '请输入 11 位中国大陆手机号。' };
  const code = String(Math.floor(100000 + Math.random() * 900000));
  smsCodes.set(phone, { code, expiresAt: Date.now() + SMS_TTL });
  return { ok: true, code };
}

export async function verifySmsCode(rawPhone: string, rawCode: string, rawNickname: string): Promise<AuthResult> {
  const phone = rawPhone.replace(/\D/g, '');
  const code = rawCode.replace(/\D/g, '');
  if (!phonePattern.test(phone)) return { ok: false, error: '请输入 11 位中国大陆手机号。' };
  if (code.length !== 6) return { ok: false, error: '请输入 6 位验证码。' };
  const pending = smsCodes.get(phone);
  if (!pending || pending.expiresAt < Date.now()) {
    smsCodes.delete(phone);
    return { ok: false, error: '验证码已过期，请重新获取。' };
  }
  if (pending.code !== code) return { ok: false, error: '验证码不正确，请核对后再试。' };

  try {
    const payload = await api<AuthPayload>('/api/auth/phone', {
      method: 'POST',
      body: { phone, code, nickname: rawNickname.trim() },
    });
    smsCodes.delete(phone);
    return saveAuth(payload);
  } catch (error) {
    return failure(error);
  }
}

export async function registerWithEmail(rawEmail: string, password: string, rawNickname: string): Promise<AuthResult> {
  const email = rawEmail.trim().toLowerCase();
  if (!emailPattern.test(email)) return { ok: false, error: '请输入有效的邮箱地址。' };
  if (password.length < 8) return { ok: false, error: '密码至少需要 8 位。' };
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) return { ok: false, error: '密码需要同时包含字母和数字。' };

  try {
    const payload = await api<AuthPayload>('/api/auth/register', {
      method: 'POST',
      body: { email, password, nickname: rawNickname.trim() },
    });
    return saveAuth(payload);
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      return { ok: false, error: '这个邮箱已经注册，可以直接登录。' };
    }
    return failure(error);
  }
}

export async function loginWithEmail(rawEmail: string, password: string): Promise<AuthResult> {
  const email = rawEmail.trim().toLowerCase();
  if (!emailPattern.test(email)) return { ok: false, error: '请输入有效的邮箱地址。' };
  if (!password) return { ok: false, error: '请输入密码。' };

  try {
    const payload = await api<AuthPayload>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    return saveAuth(payload);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return { ok: false, error: '邮箱或密码不正确。' };
    }
    return failure(error);
  }
}

export async function loginWithProvider(provider: OAuthProvider): Promise<AuthResult> {
  try {
    const payload = await api<AuthPayload>('/api/auth/oauth', { method: 'POST', body: { provider } });
    return saveAuth(payload);
  } catch (error) {
    return failure(error);
  }
}

export function maskPhone(phone: string) {
  return phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2');
}

export function maskEmail(email: string) {
  const [name, domain] = email.split('@');
  if (!domain) return email;
  const visible = name.slice(0, 2);
  return `${visible}${'*'.repeat(Math.max(2, name.length - 2))}@${domain}`;
}

export function methodLabel(user: AuthUser) {
  if (user.method === 'phone') return '手机号验证码';
  if (user.method === 'email') return '邮箱密码';
  return user.provider === 'douyin' ? '抖音授权（演示）' : '微信授权（演示）';
}
