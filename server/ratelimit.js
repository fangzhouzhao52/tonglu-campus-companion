/**
 * 简单固定窗口限流：只覆盖登录/注册/发码等敏感接口，不影响正常业务浏览。
 * 进程内实现（单实例部署）；可用环境变量调低阈值做测试。
 * RATE_LIMIT_MAX：同一 IP 对同一接口 10 分钟内的最大请求数，默认 30。
 * RATE_LIMIT_PHONE_CODE_MAX：同一手机号 10 分钟内最大发码次数，默认 10。
 */
import { ApiError } from './http.js';

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IP = Number(process.env.RATE_LIMIT_MAX || 30);
const PHONE_CODE_MAX = Number(process.env.RATE_LIMIT_PHONE_CODE_MAX || 10);

const buckets = new Map();

function hit(key, max) {
  const now = Date.now();
  // 防止 Map 无限增长：顺带清理过期窗口
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  entry.count += 1;
  if (entry.count > max) {
    const seconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    throw new ApiError(429, 'RATE_LIMITED', `请求过于频繁，请 ${seconds} 秒后再试`);
  }
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

/** 按 IP + 接口限流，在路由层对敏感 POST 接口调用。 */
export function limitByIp(req, pathname) {
  hit(`${clientIp(req)}:${pathname}`, MAX_PER_IP);
}

/** 按手机号限发码，在 phoneCode handler 里调用。 */
export function limitPhoneCode(phone) {
  hit(`phone-code:${phone}`, PHONE_CODE_MAX);
}
