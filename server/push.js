/**
 * 推送投递与定时扫描（零依赖）。
 *
 * 设计要点：
 * - 提醒由客户端在上报订阅时一起提交（{ actionId, title, at }），服务端只负责「到点发一条」。
 * - 每个 reminder 发送成功后写 sentAt，所以同一条提醒只会发一次；失败只记日志，下次扫描重试，不崩进程。
 * - 推送服务返回 404/410 = 订阅已失效（用户清了站点数据或换了设备），直接从库里删掉。
 * - 扫描间隔 60 秒；用 running 标志避免上一轮没跑完就叠加下一轮（造成重复推送）。
 * - 出站 HTTPS 是否可用取决于部署环境：被平台禁止时这里只会持续打日志，不会伪造成功。
 */
import * as store from './store.js';
import { encryptNotification } from './webpush.js';
import { vapidAuthorization } from './vapid.js';

/** 扫描间隔：60 秒 */
export const SCAN_INTERVAL_MS = 60 * 1000;

/** 提醒提前量：开始前 30 分钟（客户端已经把 at 算好，这里只用于文案里的开始时间） */
export const LEAD_MS = 30 * 60 * 1000;

/** 推送消息在推送服务端的保留时间 */
export const PUSH_TTL_SECONDS = 3600;

const TIME_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 日志里只露出 host + 一小段路径，不要把完整 endpoint 打出去（它本身就是一个凭据） */
function describeEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return `${url.host}${url.pathname.slice(0, 12)}…`;
  } catch {
    return '非法 endpoint';
  }
}

/**
 * 组装推送内容：只在载荷里放标题与时间，绝不放聊天内容 / 地址等其它数据。
 * url 用 ?action=<id> 让点击通知后能回到对应的行动卡。
 */
export function buildPayload(reminder) {
  const at = Date.parse(reminder.at);
  const startMs = Number.isFinite(at) ? at + LEAD_MS : NaN;
  const start = Number.isFinite(startMs) ? TIME_FORMATTER.format(new Date(startMs)) : '';
  return {
    title: '行动开始前 30 分钟',
    body: start ? `${reminder.title} 将在 ${start} 开始` : `${reminder.title} 即将开始`,
    url: `/?action=${encodeURIComponent(reminder.actionId)}`,
    tag: `tonglu-action-${reminder.actionId}`,
  };
}

/**
 * 真正投递一条推送：RFC 8291 加密 + RFC 8292 VAPID 头 + POST。
 * 返回值只关心 HTTP 状态码，由调用方决定是标记成功还是清理订阅。
 */
export async function deliverPush(subscription, payload, { fetchImpl = fetch, ttl = PUSH_TTL_SECONDS } = {}) {
  const body = encryptNotification(Buffer.from(JSON.stringify(payload), 'utf8'), subscription);
  const headers = {
    Authorization: vapidAuthorization(subscription.endpoint),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
    Urgency: 'normal',
  };
  const response = await fetchImpl(subscription.endpoint, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return { status: response.status };
}

function removeSubscription(endpoint) {
  const db = store.data();
  db.pushSubscriptions = db.pushSubscriptions.filter((item) => item && item.endpoint !== endpoint);
}

/**
 * 扫描一轮：把所有 at 已到且未发送的提醒发出去。
 * send 可注入（测试用），默认走 deliverPush。
 * 返回 { sent, failed, removed } 方便测试与日志断言。
 */
export async function scanOnce({ now = Date.now(), send = deliverPush, logger = console } = {}) {
  const db = store.data();
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];

  let sent = 0;
  let failed = 0;
  let removed = 0;
  let changed = false;

  // 拷贝一份：循环里可能删订阅，不能边遍历边改原数组
  for (const subscription of db.pushSubscriptions.slice()) {
    const reminders = Array.isArray(subscription.reminders) ? subscription.reminders : [];
    for (const reminder of reminders) {
      if (!reminder || reminder.sentAt) continue;
      const at = Date.parse(reminder.at);
      if (!Number.isFinite(at) || at > now) continue;

      const endpoint = subscription.endpoint;
      let status = 0;
      try {
        const result = await send(subscription, buildPayload(reminder));
        status = Number(result && result.status) || 0;
      } catch (err) {
        failed += 1;
        logger.warn(`[push] 投递失败（${describeEndpoint(endpoint)}）：${err && err.message ? err.message : err}`);
        continue;
      }

      if (status === 404 || status === 410) {
        removeSubscription(endpoint);
        removed += 1;
        changed = true;
        logger.warn(`[push] 订阅已失效（HTTP ${status}），已删除 ${describeEndpoint(endpoint)}`);
        break;
      }

      if (status >= 200 && status < 300) {
        reminder.sentAt = new Date(now).toISOString();
        sent += 1;
        changed = true;
        continue;
      }

      failed += 1;
      logger.warn(`[push] 推送服务返回 HTTP ${status}（${describeEndpoint(endpoint)}），下轮重试`);
    }
  }

  if (changed) store.save();
  return { sent, failed, removed };
}

let timer = null;
let running = false;

/**
 * 启动 60 秒定时扫描（重复调用无副作用）。
 * 定时器 unref()，不额外拖住进程退出；启动时先扫一次，补上停机期间到点的提醒。
 */
export function startReminderLoop({ intervalMs = SCAN_INTERVAL_MS, logger = console } = {}) {
  if (timer) return timer;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await scanOnce({ logger });
    } catch (err) {
      // 兜底：任何意外都只记日志，绝不让定时任务把服务弄崩
      logger.warn(`[push] 定时扫描异常（服务继续运行）：${err && err.message ? err.message : err}`);
    } finally {
      running = false;
    }
  };

  timer = setInterval(() => {
    void tick();
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  void tick();
  return timer;
}

export function stopReminderLoop() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
