/**
 * 「同路」后端服务入口（零依赖，只用 node 内置模块）。
 *
 * 诚实说明，别被“后端”两个字骗了：
 * 1. 这是真服务端：真 HTTP 接口、真 scrypt 口令哈希、真 token 鉴权、真落盘。
 * 2. 数据落在本机数据目录：DATA_DIR 环境变量（未设置时是 ./data），启动日志会打印解析后的绝对路径。
 *    本平台的产物目录每个版本都会重建，dist/data/db.json 会随版本清零——只有把 DATA_DIR
 *    指向挂载的持久卷（例如 /mnt/data）才真正不丢；否则必须靠快照 + 导出/恢复把损失压到可接受。
 * 3. 因此本项目提供两条兜底：同目录的 db.snapshot.json（每次落盘自动更新，db.json 缺失/损坏时自动回灌），
 *    以及 EXPORT_KEY 保护的 GET /api/export + POST /api/restore（把数据导出到平台外，重置后再合并回去）。
 * 4. 手机验证码是没有短信网关的演示通道：验证码由服务端签发并校验，响应会显式返回 demoCode；
 *    没有实名认证、学校/学号认证，第三方授权同样是明确标注的演示通道。
 * 5. 没有值班人工：举报只会入库，接口会明说「已记录，暂无人工审核流程」；
 *    信用扣分申诉可以自助提交（POST /api/appeals），但结案只能由运营方用 EXPORT_KEY
 *    走 GET /api/admin/appeals + POST /api/admin/appeals/:id/resolve，不会自动通过。
 * 6. 信用分只是按事件加减的记账，不构成真实信用评价。
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as store from './store.js';
import { authenticate, migrateLegacyTokens } from './auth.js';
import { ApiError, applyCors, readJsonBody, sendError, sendNoContent, sendOk } from './http.js';
import { limitByIp } from './ratelimit.js';
import * as authHandlers from './handlers/auth.js';
import * as actionHandlers from './handlers/actions.js';
import * as threadHandlers from './handlers/threads.js';
import * as reportHandlers from './handlers/reports.js';
import * as creditHandlers from './handlers/credit.js';
import * as appealHandlers from './handlers/appeals.js';
import * as adminHandlers from './handlers/admin.js';
import * as pushHandlers from './handlers/push.js';
import * as aiHandlers from './handlers/ai.js';
import * as push from './push.js';
import { loadVapid, VAPID_FILE } from './vapid.js';

export const SERVER_VERSION = '1.2.0';
const HOST = process.env.HOST || '0.0.0.0';
const DEFAULT_PORT = 8000;

function health() {
  const db = store.data();
  return {
    data: {
      status: 'ok',
      time: new Date().toISOString(),
      version: SERVER_VERSION,
      // instanceId 变了 = 服务端数据被重置/重建过；bootedAt 变了 = 只是进程重启
      instanceId: db.meta.instanceId,
      createdAt: db.meta.createdAt,
      bootedAt: db.meta.bootedAt,
      snapshotAt: store.snapshotAt(),
      users: db.users.length,
      actions: db.actions.length,
    },
  };
}

function index() {
  return {
    data: {
      service: '同路 API',
      version: SERVER_VERSION,
      api: '/api',
      health: '/api/health',
    },
  };
}

/**
 * 路由表。auth: true 表示必须带 Authorization: Bearer <token>。
 * body: false 表示不读取请求体（GET 之类）。
 */
const ROUTES = [
  { method: 'GET', path: '/', handler: index, body: false },
  { method: 'GET', path: '/api/health', handler: health, body: false },
  { method: 'POST', path: '/api/auth/register', handler: authHandlers.register },
  { method: 'POST', path: '/api/auth/login', handler: authHandlers.login },
  { method: 'POST', path: '/api/auth/phone/code', handler: authHandlers.phoneCode },
  { method: 'POST', path: '/api/auth/phone', handler: authHandlers.phone },
  { method: 'POST', path: '/api/auth/oauth', handler: authHandlers.oauth },
  // 一句话成卡的 AI 解析：无需登录（首页预填），但有 IP 限流；未配置模型时明确返回 unavailable
  { method: 'POST', path: '/api/ai/parse-action', handler: aiHandlers.parseAction },
  // 一句话找卡：规则先筛资格与排序，AI 只在候选里做语义配对并写理由；带 token 时按本人信用筛
  { method: 'POST', path: '/api/ai/match', handler: aiHandlers.matchActions },
  // AI 推荐理由（只解释不改变排序）与发布补全（步骤/清单），均为用户主动触发 + IP 限流
  { method: 'POST', path: '/api/ai/recommend-reasons', handler: aiHandlers.recommendReasons },
  { method: 'POST', path: '/api/ai/enrich-action', handler: aiHandlers.enrichAction },
  { method: 'GET', path: '/api/auth/me', handler: authHandlers.me, auth: true, body: false },
  { method: 'GET', path: '/api/actions', handler: actionHandlers.listActions, body: false },
  { method: 'POST', path: '/api/actions', handler: actionHandlers.createAction, auth: true },
  { method: 'PATCH', path: '/api/actions/:id', handler: actionHandlers.patchAction, auth: true },
  { method: 'DELETE', path: '/api/actions/:id', handler: actionHandlers.deleteAction, auth: true },
  { method: 'POST', path: '/api/actions/:id/join', handler: actionHandlers.joinAction, auth: true },
  // 发起人人工确认信用受限档（40–59）的报名；approve=false 为婉拒
  { method: 'POST', path: '/api/actions/:id/confirm', handler: actionHandlers.confirmParticipant, auth: true },
  { method: 'POST', path: '/api/actions/:id/receipts', handler: actionHandlers.submitReceipt, auth: true },
  { method: 'GET', path: '/api/threads/:actionId', handler: threadHandlers.listMessages, auth: true, body: false },
  {
    method: 'POST',
    path: '/api/threads/:actionId/messages',
    handler: threadHandlers.postMessage,
    auth: true,
  },
  { method: 'POST', path: '/api/reports', handler: reportHandlers.createReport, auth: true },
  { method: 'GET', path: '/api/me/credit', handler: creditHandlers.getCredit, auth: true, body: false },
  { method: 'POST', path: '/api/me/credit', handler: creditHandlers.addCreditEvent, auth: true },
  // 信用扣分申诉：用户自助提交与查看；结案（批准/驳回）在下面的审计入口
  { method: 'POST', path: '/api/appeals', handler: appealHandlers.createAppeal, auth: true },
  { method: 'GET', path: '/api/me/appeals', handler: appealHandlers.listMyAppeals, auth: true, body: false },
  // 管理员级：x-export-key 保护，不是用户级接口
  { method: 'GET', path: '/api/export', handler: adminHandlers.exportData, body: false },
  { method: 'POST', path: '/api/restore', handler: adminHandlers.restoreData },
  { method: 'POST', path: '/api/admin/credit/reverse', handler: adminHandlers.reverseCreditEvent },
  { method: 'POST', path: '/api/admin/credit/violation', handler: adminHandlers.recordCreditViolation },
  { method: 'GET', path: '/api/admin/appeals', handler: adminHandlers.listAppeals, body: false },
  { method: 'POST', path: '/api/admin/appeals/:id/resolve', handler: adminHandlers.resolveAppeal },
  // Web Push：public-key 无需鉴权（客户端订阅前先取公钥），另外两个必须登录
  { method: 'GET', path: '/api/push/public-key', handler: pushHandlers.publicKey, body: false },
  { method: 'POST', path: '/api/push/subscribe', handler: pushHandlers.subscribe, auth: true },
  { method: 'POST', path: '/api/push/unsubscribe', handler: pushHandlers.unsubscribe, auth: true },
];

/** 末尾斜杠不敏感：/api/health/ 等价于 /api/health */
function normalizePath(pathname) {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function matchPath(pattern, pathname) {
  if (pattern === pathname) return {};
  const patternParts = pattern.split('/');
  const pathParts = pathname.split('/');
  if (patternParts.length !== pathParts.length) return null;

  const params = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const segment = patternParts[i];
    const actual = pathParts[i];
    if (segment.startsWith(':')) {
      if (!actual) return null;
      try {
        params[segment.slice(1)] = decodeURIComponent(actual);
      } catch {
        params[segment.slice(1)] = actual;
      }
    } else if (segment !== actual) {
      return null;
    }
  }
  return params;
}

function needsBody(method) {
  return method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
}

/** 需要做 IP 限流的敏感接口（登录/注册/发码/第三方演示授权，以及会写库的 AI 与申诉入口） */
const RATE_LIMITED_PATHS = new Set([
  '/api/auth/register',
  '/api/auth/login',
  '/api/auth/phone/code',
  '/api/auth/phone',
  '/api/auth/oauth',
  '/api/ai/parse-action',
  '/api/ai/match',
  '/api/ai/recommend-reasons',
  '/api/ai/enrich-action',
  '/api/appeals',
]);

async function handleRequest(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = normalizePath(url.pathname);

  // CORS 预检
  if (req.method === 'OPTIONS') {
    sendNoContent(res);
    return;
  }

  const candidates = [];
  for (const route of ROUTES) {
    const params = matchPath(route.path, pathname);
    if (params) candidates.push({ route, params });
  }

  if (candidates.length === 0) {
    sendError(res, 404, 'NOT_FOUND', `接口不存在：${req.method} ${pathname}`);
    return;
  }

  const hit = candidates.find((item) => item.route.method === req.method);
  if (!hit) {
    res.setHeader('Allow', candidates.map((item) => item.route.method).join(', '));
    sendError(res, 405, 'METHOD_NOT_ALLOWED', `${pathname} 不支持 ${req.method}`);
    return;
  }

  const { route, params } = hit;
  // 敏感接口先限流，再鉴权/读 body
  if (RATE_LIMITED_PATHS.has(pathname)) limitByIp(req, pathname);
  // 先鉴权再读 body：未登录的请求不必消耗读流
  const user = route.auth ? authenticate(req) : null;
  const body = route.body === false ? {} : needsBody(req.method) ? await readJsonBody(req) : {};

  const result = (await route.handler({ req, res, url, query: url.searchParams, params, body, user })) || {};
  // 写接口先等落盘再回包：对外承诺「接口成功 = 数据已经进 db.json」
  if (needsBody(req.method)) await store.flush();
  if (res.headersSent) return;
  sendOk(res, result.data === undefined ? null : result.data, result.status || 200);
}

export function createServer() {
  const server = http.createServer((req, res) => {
    applyCors(req, res);
    handleRequest(req, res).catch((err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof ApiError) {
        sendError(res, err.status, err.code, err.message);
        return;
      }
      console.error('[同路 server] 未捕获错误：', err);
      sendError(res, 500, 'INTERNAL_ERROR', '服务器内部错误');
    });
  });

  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  return server;
}

export async function start(port = Number(process.env.PORT || DEFAULT_PORT)) {
  store.init();
  const migrated = migrateLegacyTokens();
  if (migrated > 0) console.log(`[同路 server] 已将 ${migrated} 条历史明文 token 迁移为 SHA-256 摘要`);
  await store.flush();

  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = address && typeof address === 'object' ? address.port : port;
  const db = store.data();
  console.log(`[同路 server] listening on http://${HOST}:${actualPort}`);
  console.log(`[同路 server] 数据目录（绝对路径）：${store.DATA_DIR}`);
  console.log(`[同路 server] 主库：${store.DB_FILE}`);
  console.log(`[同路 server] 快照：${store.SNAPSHOT_FILE}（${store.snapshotAt() ? '已存在' : '尚无'}）`);
  console.log(`[同路 server] 实例标识 instanceId=${db.meta.instanceId}，创建于 ${db.meta.createdAt}，本次启动 ${db.meta.bootedAt}`);
  if (adminHandlers.EXPORT_ENABLED) {
    console.log('[同路 server] 导出/恢复：已启用（GET /api/export、POST /api/restore，需请求头 x-export-key）');
  } else {
    console.log('[同路 server] 导出/恢复：未启用（未配置 EXPORT_KEY，两个接口一律 403 EXPORT_DISABLED）');
  }

  // Web Push：启动时确保 VAPID 密钥就绪（没有就生成并原子落盘），再开始每 60 秒一次的提醒扫描。
  const vapid = loadVapid();
  console.log(
    `[同路 server] Web Push：VAPID 公钥 ${vapid.publicKey.slice(0, 10)}…（来源 ${vapid.source}，密钥文件 ${VAPID_FILE}），提醒扫描间隔 60 秒`,
  );
  push.startReminderLoop();
  server.on('close', () => push.stopReminderLoop());

  return server;
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const here = fileURLToPath(import.meta.url);
  return path.resolve(entry).toLowerCase() === here.toLowerCase();
}

if (isMainModule()) {
  start().catch((err) => {
    console.error('[同路 server] 启动失败：', err);
    process.exit(1);
  });
}
