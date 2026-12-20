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
 * 4. 没有短信网关、没有实名认证、没有学校/学号认证；邮箱/用户名注册走口令哈希，
 *    手机号与第三方授权是演示通道（验证码由前端生成，服务端只校验格式）。
 * 5. 没有人工审核后台：举报只会入库，接口会明说「已记录，暂无人工审核流程」。
 * 6. 信用分只是按事件加减的记账，不构成真实信用评价。
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

import * as store from './store.js';
import { authenticate } from './auth.js';
import { ApiError, readJsonBody, sendError, sendNoContent, sendOk } from './http.js';
import * as authHandlers from './handlers/auth.js';
import * as actionHandlers from './handlers/actions.js';
import * as threadHandlers from './handlers/threads.js';
import * as reportHandlers from './handlers/reports.js';
import * as creditHandlers from './handlers/credit.js';
import * as adminHandlers from './handlers/admin.js';
import * as pushHandlers from './handlers/push.js';
import * as push from './push.js';
import { loadVapid, VAPID_FILE } from './vapid.js';
import { attachGame } from './game.js';

export const SERVER_VERSION = '1.2.0';
const HOST = process.env.HOST || '0.0.0.0';
const DEFAULT_PORT = 8000;
// 首次启动是否写入 demo 卡片；测试通过 SEED_DEMO=0 关掉，保证空库断言稳定
const SEED_DEMO = process.env.SEED_DEMO !== '0';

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
  { method: 'POST', path: '/api/auth/phone', handler: authHandlers.phone },
  { method: 'POST', path: '/api/auth/oauth', handler: authHandlers.oauth },
  { method: 'GET', path: '/api/auth/me', handler: authHandlers.me, auth: true, body: false },
  { method: 'GET', path: '/api/actions', handler: actionHandlers.listActions, body: false },
  { method: 'POST', path: '/api/actions', handler: actionHandlers.createAction, auth: true },
  { method: 'PATCH', path: '/api/actions/:id', handler: actionHandlers.patchAction, auth: true },
  { method: 'DELETE', path: '/api/actions/:id', handler: actionHandlers.deleteAction, auth: true },
  { method: 'POST', path: '/api/actions/:id/join', handler: actionHandlers.joinAction, auth: true },
  { method: 'POST', path: '/api/actions/:id/confirm', handler: actionHandlers.confirmAction, auth: true },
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
  { method: 'GET', path: '/api/credit/leaderboard', handler: creditHandlers.leaderboard, auth: true, body: false },
  // 管理员级：x-export-key 保护，不是用户级接口
  { method: 'GET', path: '/api/export', handler: adminHandlers.exportData, body: false },
  { method: 'POST', path: '/api/restore', handler: adminHandlers.restoreData },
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
  await store.flush();

  const server = createServer();

  // WebSocket 升级：/api/ws/game
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1 << 16, // 64KB
  });
  server.on('upgrade', (req, socket, head) => {
    if ((req.url || '').startsWith('/api/ws/game')) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
  });
  attachGame(wss);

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
  // 首次启动：seed demo 卡片（与前端 demoActions 完全对齐）
  if (!Array.isArray(db.actions)) db.actions = [];
  if (!Array.isArray(db.users)) db.users = [];
  const DEMO_IDS = ['materials', 'library', 'campus-card', 'running', 'english', 'museum', 'catmouse'];
  const needSeed = SEED_DEMO && DEMO_IDS.some((id) => !db.actions.find((a) => a.id === id));
  if (needSeed) {
    const demoOwner = {
      id: 'u_demo_owner', username: 'demo', salt: '', hash: '', createdAt: db.meta.createdAt,
    };
    if (!db.users.find((u) => u.id === demoOwner.id)) db.users.push(demoOwner);
    const ts = db.meta.createdAt;
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const seeds = [
      { id: 'materials', serverId: 'a_demo_materials',
        title: '学生事务中心，一次把材料问清楚', description: '奖学金申请材料有点绕，准备一起去咨询、互相核对清单。不是代办，也不用很熟，带上各自的问题就好。',
        category: '办事同行', date: '2026-12-12', time: '14:30', location: '学生事务中心',
        meetingPoint: '一楼大厅绿色导视旁', locationPoint: { lng: 113.6260, lat: 34.7470, address: '学生事务中心' },
        total: 3, mode: '一起办', tags: ['材料清单', '互相提醒', '新手友好'],
        steps: ['14:20 在一楼大厅碰头，先确认各自的问题', '14:30 取号咨询，把关键要求记下来', '15:10 对照材料清单，各自明确下一步'],
        checklist: ['学生证或校园卡', '已有材料的电子版', '想现场确认的问题'],
        accent: 'lime', host: { name: '林同学', initials: '林', meta: '大二 · 已完成 6 次同路' }, puzzleCode: '2468' },
      { id: 'library', serverId: 'a_demo_library',
        title: '今晚图书馆，写完这 800 字', description: '不组团讨论，不互相监督手机。只是坐在同一张桌子旁，各自专注 90 分钟，结束时报个完成进度。',
        category: '学习成长', date: '2026-12-11', time: '19:30', location: '图书馆三层东侧',
        meetingPoint: '三层饮水区旁，到了发一条消息', locationPoint: { lng: 113.6250, lat: 34.7462, address: '图书馆' },
        total: 2, mode: '安静陪伴', tags: ['不闲聊', '90 分钟', '结束打卡'],
        steps: ['19:25 碰头，各自写下今晚的小目标', '19:30—21:00 安静专注，不强制搭话', '21:00 用一句话交换完成情况'],
        checklist: ['今晚要完成的一项任务', '电脑或纸笔', '水杯与校园卡'],
        accent: 'blue', host: { name: '周同学', initials: '周', meta: '大三 · 同行守约记录良好' }, puzzleCode: '1357' },
      { id: 'campus-card', serverId: 'a_demo_campus_card',
        title: '补办校园卡，顺便认真吃顿午饭', description: '校园卡丢了几天，一直想着"明天再去"。找个同样要办事的同学，下课一起走，办完再去食堂吃饭。',
        category: '办事同行', date: '2026-12-12', time: '12:10', location: '学生服务大厅',
        meetingPoint: '第二教学楼正门，下课后出发', locationPoint: { lng: 113.6256, lat: 34.7472, address: '学生服务大厅' },
        total: 2, mode: '一起办', tags: ['下课后', '顺路吃饭', '低社交压力'],
        steps: ['12:10 在第二教学楼正门碰头', '12:20 到服务大厅取号，各自办理', '办完后自愿拼桌吃饭，也可以直接离开'],
        checklist: ['有效身份证件', '补办所需费用', '提前查看现场办理时间'],
        accent: 'peach', host: { name: '许同学', initials: '许', meta: '研一 · 第一次发起同路' }, puzzleCode: '8080' },
      { id: 'running', serverId: 'a_demo_running',
        title: '东操场轻松跑 3 公里，不拼配速', description: '目标是动起来，不是拉爆谁。七分半左右的舒适配速，可以随时放慢，跑完一起拉伸十分钟。',
        category: '运动游戏', date: '2026-12-13', time: '20:00', location: '东操场',
        meetingPoint: '看台第三根灯柱下，穿一件亮色衣服', locationPoint: { lng: 113.6265, lat: 34.7468, address: '东操场看台' },
        total: 5, mode: '互相提醒', tags: ['舒适配速', '可走可停', '公共场地'],
        steps: ['19:55 碰头，确认身体状态与跑步边界', '20:00 热身后出发，以能聊天的速度完成', '20:35 自愿拉伸，报平安后解散'],
        checklist: ['舒适的运动鞋', '饮用水', '如有不适，立即停止运动'],
        accent: 'lavender', host: { name: '陈同学', initials: '陈', meta: '大四 · 已完成 11 次同路' }, puzzleCode: '1122' },
      { id: 'english', serverId: 'a_demo_english',
        title: '四级听力互相抽背，45 分钟就好', description: '各带一套最近做错的听力题，互相挑三句复述。不用水平很高，主要是把"等有空再练"变成今天下午。',
        category: '学习成长', date: '2026-12-14', time: '16:20', location: '学生活动中心讨论区',
        meetingPoint: '二层靠窗圆桌', locationPoint: { lng: 113.6258, lat: 34.7464, address: '学生活动中心' },
        total: 4, mode: '一起学习', tags: ['四级', '错题复盘', '45 分钟'],
        steps: ['16:20 用两分钟说明各自想练什么', '16:25 两人一组，交换错题并练习', '17:00 汇总最容易错的一类题型'],
        checklist: ['一套带答案的听力错题', '耳机', '记录用的小本子'],
        accent: 'blue', host: { name: '唐同学', initials: '唐', meta: '大二 · 已完成 3 次同路' }, puzzleCode: '3344' },
      { id: 'museum', serverId: 'a_demo_museum',
        title: '去看校园艺术展，不用硬找话题', description: '想看展但一个人总容易临时取消。可以一起看，也可以各自逛，约定时间门口集合，再一起返校。',
        category: '安静陪伴', date: '2026-12-13', time: '13:30', location: '大学生活动中心展厅',
        meetingPoint: '展厅入口处，不安排破冰环节', locationPoint: { lng: 113.6262, lat: 34.7460, address: '大学生活动中心展厅' },
        total: 4, mode: '安静陪伴', tags: ['自由逛展', '不用热聊', '随时可退出'],
        steps: ['13:25 展厅门口碰头，说明集合时间', '13:30 自由参观，不强制结伴或交流', '15:00 门口集合，各自决定是否继续同行'],
        checklist: ['确认展览开放信息', '保持公共礼仪', '拍摄作品前先查看现场要求'],
        accent: 'peach', host: { name: '苏同学', initials: '苏', meta: '大三 · 已完成 4 次同路' }, puzzleCode: '5566' },
      { id: 'catmouse', serverId: 'a_demo_catmouse',
        title: '夜猫行动 · 校园猫鼠游戏', description: '实时定位 + 20 米抓捕判定。一个人当猫，其他人当鼠。在操场上追着跑，抓到即换边。地图实时更新每个人的位置。',
        category: '运动游戏', date: todayStr, time: '21:00', location: '东操场',
        meetingPoint: '操场看台入口 · 手机横屏打开地图', locationPoint: { lng: 113.6265, lat: 34.7468, address: '东操场' },
        total: 6, mode: '实时同行', tags: ['实时定位', '猫鼠抓人', '校园操场', '免费'],
        steps: ['20:55 看台入口碰头确认人数', '21:00 全部打开本页面 + 允许定位', '21:02 点"我是猫"或"我是鼠"开始游戏', '抓到即换角色，半小时一轮'],
        checklist: ['手机电量 > 50%', '开启 GPS 高精度', '穿亮色衣服便于识别', '遵守校园夜间规定'],
        accent: 'peach', host: { name: '夜猫队长', initials: '夜', meta: '发起人 · 已开实时房间' }, puzzleCode: '9527' },
    ];
    for (const s of seeds) {
      if (db.actions.find((a) => a.id === s.id)) continue;
      db.actions.push({
        ...s, ownerId: 'u_demo_owner', ownerName: s.host.name,
        current: 1, participants: [],
        confirmedAt: null, confirmedBy: null, completed: false, completedAt: null,
        createdAt: ts, updatedAt: ts,
      });
    }
    store.save();
    console.log('[同路 server] seed demo 卡片（7 张：' + DEMO_IDS.join(', ') + '）');
  }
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
