/**
 * 关页提醒（Web Push）客户端封装。
 *
 * 分工：本模块只负责「拿到浏览器订阅 + 上报给自建服务器」，真正的投递由 server/push.js 的定时扫描完成。
 * 边界：
 * - 推送载荷只有标题与时间（由服务端 buildPayload 生成），不含聊天内容、地址与用户名。
 * - endpoint 本身是凭据，只上报给服务端，不在界面上展示。
 * - 服务器实例重建（发版重建数据目录）后 pushSubscriptions 会被清零，用户需要重新订阅。
 */

import type { ActionItem } from '../types';
import { describeRemoteError, RemoteError, request } from './client';
import { getSession } from './token';
import { getActiveServiceWorker } from '../../pwa';

/** 提醒提前量：行动开始前 30 分钟。与服务端 server/push.js 的 LEAD_MS 保持一致。 */
export const REMINDER_LEAD_MS = 30 * 60 * 1000;

/** 等待 Service Worker 激活的上限；开发环境没有注册 SW，await ready 会一直挂起，必须给个出口。 */
const SW_READY_TIMEOUT_MS = 10_000;

export type PushReminder = {
  actionId: string;
  title: string;
  /** 提醒触发时间（ISO），即「开始时间 - 30 分钟」。 */
  at: string;
};

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

/** base64url → 字节数组，用作 pushManager.subscribe 的 applicationServerKey。 */
export function base64UrlToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** 行动卡上的 date + time（本地时区）→ 开始时间毫秒；格式不对返回 null，避免 Date 自动进位骗人。 */
function parseStartMs(date: string, time: string): number | null {
  if (typeof date !== 'string' || typeof time !== 'string') return null;
  const day = DATE_PATTERN.exec(date.trim());
  const clock = TIME_PATTERN.exec(time.trim());
  if (!day || !clock) return null;

  const year = Number(day[1]);
  const month = Number(day[2]);
  const dateOfMonth = Number(day[3]);
  const hour = Number(clock[1]);
  const minute = Number(clock[2]);
  if (month < 1 || month > 12 || dateOfMonth < 1 || dateOfMonth > 31 || hour > 23 || minute > 59) return null;

  const start = new Date(year, month - 1, dateOfMonth, hour, minute, 0, 0);
  if (Number.isNaN(start.getTime())) return null;
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== dateOfMonth) return null;
  return start.getTime();
}

/**
 * 把行动卡换算成提醒列表：开始前 30 分钟的 ISO 时间。
 * 过滤掉时间格式不合法、缺时间、以及提醒时间已经过去的行动（过去时间交给服务端发会变成「补发」，没有意义）。
 * now 可注入，方便测试。
 */
export function buildReminders(actions: ActionItem[], now: number = Date.now()): PushReminder[] {
  const out: PushReminder[] = [];
  for (const action of actions) {
    const startMs = parseStartMs(action.date, action.time);
    if (startMs === null) continue;
    const at = startMs - REMINDER_LEAD_MS;
    if (at <= now) continue;
    out.push({ actionId: action.id, title: action.title, at: new Date(at).toISOString() });
  }
  return out;
}

/** 浏览器是否具备 Web Push 能力（需要 Service Worker、PushManager、Notification 与安全上下文）。 */
export function isPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!('serviceWorker' in navigator)) return false;
  if (!('PushManager' in window)) return false;
  if (!('Notification' in window)) return false;
  if (typeof window.isSecureContext === 'boolean' && !window.isSecureContext) return false;
  return true;
}

export function getPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

function toPushError(error: unknown): Error {
  if (error instanceof RemoteError) {
    if (error.status === 401) {
      return new RemoteError('登录状态已失效：请重新登录云端同步后再开启提醒。', {
        kind: 'auth',
        status: 401,
        code: 'PUSH_UNAUTHORIZED',
      });
    }
    if (error.status === 404) {
      return new RemoteError('服务器上还没有推送接口（HTTP 404）：可能是旧版本服务端，更新部署后再试。', {
        kind: 'http',
        status: 404,
        code: 'PUSH_ROUTE_MISSING',
      });
    }
    if (error.kind === 'network' || (error.status !== undefined && error.status >= 500)) {
      return new RemoteError(describeRemoteError(error), { kind: error.kind, status: error.status, code: error.code });
    }
    return error;
  }
  return new RemoteError(describeRemoteError(error), { kind: 'http', code: 'PUSH_FAILED' });
}

function requireToken(): string {
  const session = getSession();
  const token = session?.token?.trim() ?? '';
  if (!token) {
    throw new RemoteError('登录云端同步后才能开启提醒。', { kind: 'auth', code: 'NO_SESSION' });
  }
  return token;
}

/** 取服务端 VAPID 公钥（65 字节 P-256 点，base64url）。 */
export async function getPublicKey(): Promise<string> {
  let data: { publicKey?: string };
  try {
    data = await request<{ publicKey?: string }>('/api/push/public-key');
  } catch (error) {
    throw toPushError(error);
  }
  const key = (data && typeof data.publicKey === 'string' ? data.publicKey : '').trim();
  if (!key) {
    throw new RemoteError('服务器没有返回推送公钥：可能还没启用 Web Push，请让维护者检查服务端配置。', {
      kind: 'http',
      code: 'PUSH_NO_PUBLIC_KEY',
    });
  }
  return key;
}

/** 拿到「已激活」的 Service Worker 注册；开发环境没有注册时超时后抛出中文提示，不会无限等待。 */
async function requireRegistration(): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new RemoteError('当前浏览器没有 Service Worker，无法接收关页提醒。', {
      kind: 'http',
      code: 'PUSH_UNSUPPORTED',
    });
  }
  const existing = await getActiveServiceWorker();
  if (existing && existing.active) return existing;

  return await new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new RemoteError('页面还没有准备好离线能力（Service Worker 未激活）：刷新一次再试；本地开发环境需要先构建预览。', {
          kind: 'http',
          code: 'SW_NOT_READY',
        }),
      );
    }, SW_READY_TIMEOUT_MS);

    navigator.serviceWorker.ready.then(
      (registration) => {
        clearTimeout(timer);
        resolve(registration);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(
          new RemoteError(
            `Service Worker 初始化失败，暂时无法开启提醒：${error instanceof Error ? error.message : '未知错误'}`,
            { kind: 'http', code: 'SW_READY_FAILED' },
          ),
        );
      },
    );
  });
}

/** 权限被拒时绝不请求服务端，先把原因说清楚。 */
async function ensurePermission(): Promise<void> {
  if (Notification.permission === 'denied') {
    throw new RemoteError('通知权限已被拒绝：请在浏览器地址栏的站点设置里把「通知」改为允许，再回来点一次。', {
      kind: 'http',
      code: 'PUSH_PERMISSION_DENIED',
    });
  }
  if (Notification.permission === 'granted') return;

  let result: NotificationPermission = 'denied';
  try {
    result = await Notification.requestPermission();
  } catch {
    result = 'denied';
  }
  if (result !== 'granted') {
    throw new RemoteError('没有拿到通知权限，提醒不会开启。允许通知后再点一次即可。', {
      kind: 'http',
      code: 'PUSH_PERMISSION_DENIED',
    });
  }
}

/**
 * 开启关页提醒：取公钥 → 等 Service Worker → 浏览器订阅 → 上报订阅与提醒列表。
 * 返回浏览器分配的 endpoint（只用于内部日志/状态判断，不展示给用户）。
 */
export async function registerPush(
  reminders: PushReminder[],
): Promise<{ subscribed: boolean; endpoint: string }> {
  const token = requireToken();
  if (!isPushSupported()) {
    throw new RemoteError('当前浏览器不支持关页提醒：需要 Chrome / Edge / Safari 16.4+，且页面必须用 https 打开。', {
      kind: 'http',
      code: 'PUSH_UNSUPPORTED',
    });
  }
  await ensurePermission();

  const publicKey = await getPublicKey();
  const registration = await requireRegistration();

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(publicKey),
      });
    } catch (error) {
      throw new RemoteError(
        `浏览器创建推送订阅失败：${error instanceof Error ? error.message : '未知错误'}。若之前清理过站点数据，请重试一次。`,
        { kind: 'http', code: 'PUSH_SUBSCRIBE_FAILED' },
      );
    }
  }

  const endpoint = subscription.endpoint || '';
  const json = subscription.toJSON();
  const keys = json.keys ?? {};
  if (!endpoint || !keys.p256dh || !keys.auth) {
    throw new RemoteError('浏览器返回的订阅缺少 endpoint 或密钥，无法上报。请关闭提醒后重新开启一次。', {
      kind: 'http',
      code: 'PUSH_BAD_SUBSCRIPTION',
    });
  }

  try {
    await request<{ subscribed: boolean; reminders: number }>('/api/push/subscribe', {
      method: 'POST',
      token,
      body: { subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }, reminders },
    });
  } catch (error) {
    throw toPushError(error);
  }

  return { subscribed: true, endpoint };
}

/**
 * 关闭关页提醒：先取消浏览器订阅（这一步真正停止通知），再尽力让服务端删掉记录。
 * 没有登录时跳过服务端调用——endpoint 已失效，服务端下次投递收到 410 会自动清理。
 */
export async function unregisterPush(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  const registration = await getActiveServiceWorker();
  if (!registration || !registration.pushManager) return;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();

  const token = getSession()?.token?.trim() ?? '';
  if (!token) return;

  try {
    await request<{ removed: boolean }>('/api/push/unsubscribe', { method: 'POST', token, body: { endpoint } });
  } catch (error) {
    throw new RemoteError(`本地订阅已关闭，但服务端记录没清理成功：${describeRemoteError(error)}`, {
      kind: 'network',
      code: 'UNSUBSCRIBE_FAILED',
    });
  }
}
