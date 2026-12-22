/**
 * 集成测试：真的把 server/index.js 起成子进程（随机端口 + 临时 DATA_DIR），
 * 走真实 HTTP，覆盖主流程与主要错误分支。
 *
 * 运行：npm run server:test（等价 node --test server/test）
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.join(HERE, '..', 'index.js');

function makeTempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-api-'));
}

/** 起一个服务子进程，返回 { baseUrl, stop(), stderr() } */
function startServer(dataDir, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PORT: '0', DATA_DIR: dataDir, ...extraEnv };
    // 默认不启用导出/恢复，避免继承外部环境变量导致用例互相干扰
    if (!Object.hasOwn(extraEnv, 'EXPORT_KEY')) env.EXPORT_KEY = '';
    const child = spawn(process.execPath, [SERVER_ENTRY], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`服务启动超时\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 20000);

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const match = /listening on http:\/\/[^:]+:(\d+)/.exec(stdout);
      if (!match || settled) return;
      settled = true;
      clearTimeout(timer);
      const port = Number(match[1]);
      resolve({
        child,
        port,
        baseUrl: `http://127.0.0.1:${port}`,
        stdout: () => stdout,
        stderr: () => stderr,
        async stop() {
          if (child.exitCode !== null) return;
          await new Promise((done) => {
            child.once('exit', done);
            child.kill('SIGTERM');
            setTimeout(() => child.kill('SIGKILL'), 3000).unref?.();
          });
        },
      });
    });

    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`服务进程提前退出 code=${code}\nstdout: ${stdout}\nstderr: ${stderr}`));
    });
  });
}

async function api(baseUrl, method, pathname, options = {}) {
  const headers = {};
  if (options.headers) Object.assign(headers, options.headers);
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let payload;
  if (options.rawBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = options.rawBody;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(options.body);
  }

  const res = await fetch(`${baseUrl}${pathname}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeAction(overrides = {}) {
  return {
    id: 'act_local_1',
    title: '去图书馆占座',
    description: '下午一起自习两小时',
    category: '学习成长',
    date: '2026-12-20',
    time: '14:00',
    location: '图书馆东门',
    locationPoint: { lng: 116.30, lat: 39.98, address: '图书馆' },
    meetingPoint: '东门台阶',
    current: 1,
    total: 2,
    host: { name: '阿离', initials: '阿', meta: '大二 · 信息学院' },
    mode: '自习',
    tags: ['自习', '安静'],
    steps: ['东门集合', '进馆占座'],
    checklist: ['带校园卡'],
    accent: 'blue',
    joinStatus: 'host',
    userCreated: true,
    job: undefined,
    completed: false,
    completedAt: '',
    report: '',
    ...overrides,
  };
}

let server;
let dataDir;

const HOUR_MS = 60 * 60 * 1000;

/**
 * 相对「现在」构造 date/time，用于「开始时间已过 / 还没到」这类判定。
 * makeAction 的默认日期是写死的，跨天跑会漂移，涉及时效的用例改用这个。
 */
function stamp(offsetMs) {
  const at = new Date(Date.now() + offsetMs);
  const pad = (value) => String(value).padStart(2, '0');
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

async function registerUser(username) {
  const res = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username, password: 'pass123456' },
  });
  assert.equal(res.status, 201, `注册 ${username} 失败：${res.text}`);
  return res.json.data;
}

before(async () => {
  dataDir = makeTempDataDir();
  // 功能用例共享这一个服务实例，全程要注册几十个账号，会撞上默认的 30 次/10 分钟限流。
  // 限流本身由后面两个用例用独立实例（显式低阈值）验证，这里把阈值抬高避免互相干扰。
  server = await startServer(dataDir, { RATE_LIMIT_MAX: '100000', RATE_LIMIT_PHONE_CODE_MAX: '100000' });
});

after(async () => {
  if (server) await server.stop();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

test('GET /api/health 返回 ok 与计数', async () => {
  const res = await api(server.baseUrl, 'GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.data.status, 'ok');
  assert.equal(typeof res.json.data.time, 'string');
  assert.equal(typeof res.json.data.version, 'string');
  assert.equal(res.json.data.users, 0);
  assert.equal(res.json.data.actions, 0);
});

test('CORS：白名单内来源放行，白名单外不下发 Allow-Origin', async () => {
  const allowed = await api(server.baseUrl, 'OPTIONS', '/api/auth/register', {
    headers: { Origin: 'https://8.133.178.43.sslip.io' },
  });
  assert.ok(allowed.status === 204 || allowed.status === 200, `期望 204/200，实际 ${allowed.status}`);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://8.133.178.43.sslip.io');
  assert.match(String(allowed.headers.get('access-control-allow-methods')), /PATCH/);
  assert.match(String(allowed.headers.get('access-control-allow-headers')), /Authorization/);

  const denied = await api(server.baseUrl, 'OPTIONS', '/api/auth/register', {
    headers: { Origin: 'https://evil.example.com' },
  });
  assert.equal(denied.headers.get('access-control-allow-origin'), null, '白名单外来源不应拿到 Allow-Origin');

  // 不带 Origin 的请求（curl / 服务端之间）不受影响
  const noOrigin = await api(server.baseUrl, 'GET', '/api/health');
  assert.equal(noOrigin.status, 200);
});

test('注册校验：用户名太短 / 密码太短 → 400', async () => {
  const shortName = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'ab', password: '123456' },
  });
  assert.equal(shortName.status, 400);
  assert.equal(shortName.json.ok, false);
  assert.equal(shortName.json.error.code, 'INVALID_USERNAME');

  const shortPwd = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'alice_campus', password: '123' },
  });
  assert.equal(shortPwd.status, 400);
  assert.equal(shortPwd.json.error.code, 'INVALID_PASSWORD');
});

test('非法 JSON → 400 INVALID_JSON', async () => {
  const res = await api(server.baseUrl, 'POST', '/api/auth/register', { rawBody: '{"username": ' });
  assert.equal(res.status, 400);
  assert.equal(res.json.ok, false);
  assert.equal(res.json.error.code, 'INVALID_JSON');
});

test('请求体超过 1MB → 413 PAYLOAD_TOO_LARGE', async () => {
  const huge = JSON.stringify({ username: 'big_user', password: 'x'.repeat(1024 * 1024 + 16) });
  const res = await api(server.baseUrl, 'POST', '/api/auth/register', { rawBody: huge });
  assert.equal(res.status, 413);
  assert.equal(res.json.error.code, 'PAYLOAD_TOO_LARGE');
});

let alice;
let bob;
let carol;

test('注册成功返回 token 与干净的用户对象', async () => {
  const res = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'alice_campus', password: 'pass123456' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.ok, true);
  assert.equal(typeof res.json.data.token, 'string');
  assert.equal(res.json.data.token.length, 64);
  assert.equal(res.json.data.user.username, 'alice_campus');
  assert.ok(res.json.data.user.id);
  assert.ok(res.json.data.user.createdAt);
  assert.equal(res.json.data.user.password, undefined);
  assert.equal(res.json.data.user.hash, undefined);
  assert.equal(res.json.data.user.salt, undefined);
  alice = res.json.data;
});

test('重复注册同名 → 409 USER_EXISTS', async () => {
  const res = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'alice_campus', password: 'other-pass' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.json.error.code, 'USER_EXISTS');
});

test('登录失败统一 401 BAD_CREDENTIALS（不区分用户不存在/密码错误）', async () => {
  const wrongPassword = await api(server.baseUrl, 'POST', '/api/auth/login', {
    body: { username: 'alice_campus', password: 'wrong-pass' },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.json.error.code, 'BAD_CREDENTIALS');

  const noSuchUser = await api(server.baseUrl, 'POST', '/api/auth/login', {
    body: { username: 'nobody_here', password: 'wrong-pass' },
  });
  assert.equal(noSuchUser.status, 401);
  assert.equal(noSuchUser.json.error.code, 'BAD_CREDENTIALS');
});

test('登录成功，GET /api/auth/me 可用', async () => {
  const login = await api(server.baseUrl, 'POST', '/api/auth/login', {
    body: { username: 'alice_campus', password: 'pass123456' },
  });
  assert.equal(login.status, 200);
  assert.equal(login.json.data.user.id, alice.user.id);

  const me = await api(server.baseUrl, 'GET', '/api/auth/me', { token: login.json.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.json.data.user.username, 'alice_campus');
  assert.equal(me.json.data.user.hash, undefined);
});

test('邮箱注册与登录返回统一用户字段，注册密码至少 8 位', async () => {
  const shortPassword = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { email: 'campus@example.com', password: 'pass123', nickname: '校园同路人' },
  });
  assert.equal(shortPassword.status, 400);
  assert.equal(shortPassword.json.error.code, 'INVALID_PASSWORD');

  const registered = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { email: 'campus@example.com', password: 'pass1234', nickname: '校园同路人' },
  });
  assert.equal(registered.status, 201);
  assert.equal(registered.json.data.user.channel, 'email');
  assert.equal(registered.json.data.user.nickname, '校园同路人');
  assert.equal(registered.json.data.user.email, 'campus@example.com');
  assert.equal(registered.json.data.user.hash, undefined);
  assert.equal(registered.json.data.user.salt, undefined);

  const login = await api(server.baseUrl, 'POST', '/api/auth/login', {
    body: { email: 'campus@example.com', password: 'pass1234' },
  });
  assert.equal(login.status, 200);
  assert.equal(login.json.data.user.id, registered.json.data.user.id);
});

test('手机验证码由服务端签发，校验后一次性消费并复用账号', async () => {
  const phone = '13800001111';
  const missingChallenge = await api(server.baseUrl, 'POST', '/api/auth/phone', {
    body: { phone, code: '123456' },
  });
  assert.equal(missingChallenge.status, 400);
  assert.equal(missingChallenge.json.error.code, 'INVALID_CHALLENGE');

  const issued = await api(server.baseUrl, 'POST', '/api/auth/phone/code', { body: { phone } });
  assert.equal(issued.status, 201);
  assert.equal(issued.json.data.demo, true);
  assert.match(issued.json.data.demoCode, /^\d{6}$/);
  assert.ok(issued.json.data.challengeId);
  assert.ok(Math.abs(Date.parse(issued.json.data.expiresAt) - Date.now() - 5 * 60 * 1000) < 5000);

  const wrongCode = issued.json.data.demoCode === '000000' ? '000001' : '000000';
  const wrong = await api(server.baseUrl, 'POST', '/api/auth/phone', {
    body: { phone, challengeId: issued.json.data.challengeId, code: wrongCode },
  });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.json.error.code, 'INVALID_CODE');
  assert.match(wrong.json.error.message, /还可尝试 4 次/);

  const verified = await api(server.baseUrl, 'POST', '/api/auth/phone', {
    body: {
      phone,
      challengeId: issued.json.data.challengeId,
      code: issued.json.data.demoCode,
      nickname: '手机同路人',
    },
  });
  assert.equal(verified.status, 201);
  assert.equal(verified.json.data.user.channel, 'phone');
  assert.equal(verified.json.data.user.phone, phone);
  assert.equal(verified.json.data.user.nickname, '手机同路人');

  const replay = await api(server.baseUrl, 'POST', '/api/auth/phone', {
    body: { phone, challengeId: issued.json.data.challengeId, code: issued.json.data.demoCode },
  });
  assert.equal(replay.status, 400);
  assert.equal(replay.json.error.code, 'CODE_EXPIRED');

  const reissued = await api(server.baseUrl, 'POST', '/api/auth/phone/code', { body: { phone } });
  const login = await api(server.baseUrl, 'POST', '/api/auth/phone', {
    body: { phone, challengeId: reissued.json.data.challengeId, code: reissued.json.data.demoCode },
  });
  assert.equal(login.status, 200);
  assert.equal(login.json.data.user.id, verified.json.data.user.id);
});

test('手机验证码连续错误 5 次后作废', async () => {
  const phone = '13800002222';
  const issued = await api(server.baseUrl, 'POST', '/api/auth/phone/code', { body: { phone } });
  const wrongCode = issued.json.data.demoCode === '000000' ? '000001' : '000000';

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const result = await api(server.baseUrl, 'POST', '/api/auth/phone', {
      body: { phone, challengeId: issued.json.data.challengeId, code: wrongCode },
    });
    assert.equal(result.status, 400);
    assert.equal(result.json.error.code, attempt === 5 ? 'CODE_ATTEMPTS_EXCEEDED' : 'INVALID_CODE');
  }

  const correct = await api(server.baseUrl, 'POST', '/api/auth/phone', {
    body: { phone, challengeId: issued.json.data.challengeId, code: issued.json.data.demoCode },
  });
  assert.equal(correct.status, 400);
  assert.equal(correct.json.error.code, 'CODE_EXPIRED');
});

test('第三方演示授权：同一浏览器标识复用账号，不同标识相互独立', async () => {
  const invalid = await api(server.baseUrl, 'POST', '/api/auth/oauth', { body: { provider: 'unknown' } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.code, 'INVALID_PROVIDER');

  const noSubject = await api(server.baseUrl, 'POST', '/api/auth/oauth', { body: { provider: 'wechat' } });
  assert.equal(noSubject.status, 400);
  assert.equal(noSubject.json.error.code, 'INVALID_SUBJECT');

  const first = await api(server.baseUrl, 'POST', '/api/auth/oauth', {
    body: { provider: 'wechat', subject: 'browser-a-123456' },
  });
  assert.equal(first.status, 201);
  assert.equal(first.json.data.user.channel, 'oauth');
  assert.equal(first.json.data.user.provider, 'wechat');

  const second = await api(server.baseUrl, 'POST', '/api/auth/oauth', {
    body: { provider: 'wechat', subject: 'browser-a-123456' },
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.data.user.id, first.json.data.user.id);

  // 另一个浏览器必须拿到另一个账号，不能看到前者数据
  const other = await api(server.baseUrl, 'POST', '/api/auth/oauth', {
    body: { provider: 'wechat', subject: 'browser-b-654321' },
  });
  assert.equal(other.status, 201);
  assert.notEqual(other.json.data.user.id, first.json.data.user.id);
});

test('缺少 token 访问需鉴权接口 → 401 UNAUTHORIZED', async () => {
  const me = await api(server.baseUrl, 'GET', '/api/auth/me');
  assert.equal(me.status, 401);
  assert.equal(me.json.error.code, 'UNAUTHORIZED');

  const badToken = await api(server.baseUrl, 'GET', '/api/auth/me', { token: 'deadbeef' });
  assert.equal(badToken.status, 401);
  assert.equal(badToken.json.error.code, 'UNAUTHORIZED');
});

test('广场无需鉴权；未登录不能发卡', async () => {
  const list = await api(server.baseUrl, 'GET', '/api/actions');
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.data.actions, []);

  const denied = await api(server.baseUrl, 'POST', '/api/actions', { body: { action: makeAction() } });
  assert.equal(denied.status, 401);
  assert.equal(denied.json.error.code, 'UNAUTHORIZED');
});

let createdAction;

test('发卡成功：服务端补 serverId/ownerId/createdAt/updatedAt', async () => {
  const res = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction() },
  });
  assert.equal(res.status, 201);
  const action = res.json.data.action;
  assert.equal(action.id, 'act_local_1');
  assert.equal(action.title, '去图书馆占座');
  assert.ok(action.serverId);
  assert.equal(action.ownerId, alice.user.id);
  assert.ok(action.createdAt);
  assert.ok(action.updatedAt);
  assert.deepEqual(action.participants, []);
  assert.equal(action.current, 1);
  assert.equal(action.total, 2);
  assert.deepEqual(action.tags, ['自习', '安静']);
  createdAction = action;
});

test('同 id 重复 POST 视为更新（不是新增）', async () => {
  const res = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction({ title: '去图书馆占座（改）' }) },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.action.title, '去图书馆占座（改）');
  assert.equal(res.json.data.action.serverId, createdAction.serverId);
  assert.equal(res.json.data.action.createdAt, createdAction.createdAt);

  const list = await api(server.baseUrl, 'GET', '/api/actions');
  assert.equal(list.json.data.actions.length, 1);
  createdAction = res.json.data.action;
});

test('信用门槛：minCredit 正常保存、非法值收敛', async () => {
  const withMin = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction({ id: 'act_local_min1', title: '带信用门槛的卡', minCredit: 90 }) },
  });
  assert.equal(withMin.status, 201);
  assert.equal(withMin.json.data.action.minCredit, 90);

  const clamped = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction({ id: 'act_local_min1', minCredit: 500 }) },
  });
  assert.equal(clamped.status, 200);
  assert.equal(clamped.json.data.action.minCredit, 100);

  // 测试自清理，不影响其他用例对列表长度的断言
  const removed = await api(server.baseUrl, 'DELETE', '/api/actions/act_local_min1', { token: alice.token });
  assert.equal(removed.status, 200);
});

test('跑腿互助：delivery 正常保存，空 delivery 不覆盖已有值', async () => {
  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction({
      id: 'act_local_errand1',
      title: '帮我取快递送到宿舍楼下',
      category: '跑腿互助',
      delivery: { dropName: '桂六楼下前台', drop: { lng: 114.36, lat: 30.53, address: '宿舍区' }, reward: '5 元当面结' },
    }) },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.json.data.action.delivery, {
    dropName: '桂六楼下前台',
    reward: '5 元当面结',
    drop: { lng: 114.36, lat: 30.53, address: '宿舍区' },
  });

  // 空白 delivery 在 normalize 后不产生字段，PATCH 不会清掉已有 delivery
  const patched = await api(server.baseUrl, 'PATCH', '/api/actions/act_local_errand1', {
    token: alice.token,
    body: { patch: { delivery: { dropName: '  ', reward: '' } } },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.data.action.delivery.dropName, '桂六楼下前台');

  // 测试自清理
  const removed = await api(server.baseUrl, 'DELETE', '/api/actions/act_local_errand1', { token: alice.token });
  assert.equal(removed.status, 200);
});

test('别人用同 id 覆盖 → 403 FORBIDDEN', async () => {
  const registered = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'bob_campus', password: 'pass123456' },
  });
  assert.equal(registered.status, 201);
  bob = registered.json.data;

  const res = await api(server.baseUrl, 'POST', '/api/actions', {
    token: bob.token,
    body: { action: makeAction({ id: 'act_local_1', title: '抢卡' }) },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.error.code, 'FORBIDDEN');
});

test('PATCH：非发布者 403，不存在 404，发布者成功', async () => {
  const forbidden = await api(server.baseUrl, 'PATCH', '/api/actions/act_local_1', {
    token: bob.token,
    body: { patch: { title: '篡改' } },
  });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.error.code, 'FORBIDDEN');

  const missing = await api(server.baseUrl, 'PATCH', '/api/actions/not_exist', {
    token: alice.token,
    body: { patch: { title: '不存在' } },
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error.code, 'NOT_FOUND');

  const ok = await api(server.baseUrl, 'PATCH', '/api/actions/act_local_1', {
    token: alice.token,
    body: { patch: { description: '换个说法', total: 3 } },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.action.description, '换个说法');
  assert.equal(ok.json.data.action.total, 3);
  assert.equal(ok.json.data.action.ownerId, alice.user.id);
});

test('申请加入：participants + current 自动 + 系统消息', async () => {
  const join1 = await api(server.baseUrl, 'POST', '/api/actions/act_local_1/join', {
    token: bob.token,
    body: { message: '我也要去' },
  });
  assert.equal(join1.status, 200);
  const action = join1.json.data.action;
  assert.equal(action.participants.length, 1);
  assert.equal(action.participants[0].userId, bob.user.id);
  assert.equal(action.participants[0].username, 'bob_campus');
  assert.equal(action.current, 2);
  assert.equal(join1.json.data.messages.length, 1);
  assert.equal(join1.json.data.messages[0].kind, 'system');
  assert.equal(join1.json.data.messages[0].text, 'bob_campus 接取了任务');

  // 重复申请不重复写消息
  const again = await api(server.baseUrl, 'POST', '/api/actions/act_local_1/join', {
    token: bob.token,
    body: {},
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.data.action.participants.length, 1);
  assert.equal(again.json.data.messages.length, 1);
});

test('current：多人加入但不超过 total', async () => {
  const registered = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'carol_campus', password: 'pass123456' },
  });
  carol = registered.json.data;

  const join = await api(server.baseUrl, 'POST', '/api/actions/act_local_1/join', {
    token: carol.token,
    body: {},
  });
  assert.equal(join.status, 200);
  // total 已被 PATCH 改成 3：participants(2) + 发布者 = 3
  assert.equal(join.json.data.action.current, 3);
  assert.equal(join.json.data.action.participants.length, 2);
});

test('发布者不能申请自己的卡 → 409', async () => {
  const res = await api(server.baseUrl, 'POST', '/api/actions/act_local_1/join', {
    token: alice.token,
    body: {},
  });
  assert.equal(res.status, 409);
  assert.equal(res.json.error.code, 'ALREADY_HOST');
});

test('线程：非参与者 403，参与者/发布者可读', async () => {
  const outsider = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'dave_campus', password: 'pass123456' },
  });
  const dave = outsider.json.data;

  const denied = await api(server.baseUrl, 'GET', '/api/threads/act_local_1', { token: dave.token });
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error.code, 'FORBIDDEN');

  const asHost = await api(server.baseUrl, 'GET', '/api/threads/act_local_1', { token: alice.token });
  assert.equal(asHost.status, 200);
  assert.equal(asHost.json.data.messages.length, 2);

  const asMember = await api(server.baseUrl, 'GET', '/api/threads/act_local_1', { token: bob.token });
  assert.equal(asMember.status, 200);

  const missing = await api(server.baseUrl, 'GET', '/api/threads/no_such_action', { token: alice.token });
  assert.equal(missing.status, 404);
});

test('发消息：空/超长 400，正常 201', async () => {
  const empty = await api(server.baseUrl, 'POST', '/api/threads/act_local_1/messages', {
    token: bob.token,
    body: { text: '   ' },
  });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.error.code, 'INVALID_TEXT');

  const tooLong = await api(server.baseUrl, 'POST', '/api/threads/act_local_1/messages', {
    token: bob.token,
    body: { text: '啊'.repeat(501) },
  });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.json.error.code, 'INVALID_TEXT');

  const ok = await api(server.baseUrl, 'POST', '/api/threads/act_local_1/messages', {
    token: bob.token,
    body: { text: '我 14:00 到东门' },
  });
  assert.equal(ok.status, 201);
  const message = ok.json.data.message;
  assert.equal(message.kind, 'user');
  assert.equal(message.authorId, bob.user.id);
  assert.equal(message.authorName, 'bob_campus');
  assert.equal(message.text, '我 14:00 到东门');
  assert.equal(message.actionId, 'act_local_1');
  assert.ok(message.id);
  assert.ok(message.at);
});

test('删除行动卡：未登录 401、不存在 404、非发布者 403、发布者成功后连带清线程与提醒', async () => {
  const missingToken = await api(server.baseUrl, 'DELETE', '/api/actions/act_del_1');
  assert.equal(missingToken.status, 401);
  assert.equal(missingToken.json.error.code, 'UNAUTHORIZED');

  // 用独立账号发布，避免 host-cancel 扣分影响后续针对 bob 的信用断言
  const owner = await registerUser('del_owner');
  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: owner.token,
    body: { action: makeAction({ id: 'act_del_1', title: '待删除的示例卡' }) },
  });
  assert.equal(created.status, 201);

  // 造一条线程消息与一条推送提醒，验证删除时会一起清理
  const joined = await api(server.baseUrl, 'POST', '/api/actions/act_del_1/join', {
    token: carol.token,
    body: { message: '我也来' },
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.json.data.messages.length, 1);

  const endpoint = 'https://push.example.com/tonglu-delete-test';
  const subscribed = await api(server.baseUrl, 'POST', '/api/push/subscribe', {
    token: owner.token,
    body: {
      subscription: {
        endpoint,
        keys: {
          p256dh: Buffer.alloc(65, 1).toString('base64url'),
          auth: Buffer.alloc(16, 2).toString('base64url'),
        },
      },
      reminders: [{ actionId: 'act_del_1', title: '待删除的示例卡', at: '2030-01-01T00:00:00.000Z' }],
    },
  });
  assert.equal(subscribed.status, 200);
  assert.equal(subscribed.json.data.reminders, 1);

  const missing = await api(server.baseUrl, 'DELETE', '/api/actions/no_such_action', { token: owner.token });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error.code, 'NOT_FOUND');

  // alice 不是发布者，删不掉这张卡
  const forbidden = await api(server.baseUrl, 'DELETE', '/api/actions/act_del_1', { token: alice.token });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.error.code, 'FORBIDDEN');

  const stillThere = await api(server.baseUrl, 'GET', '/api/actions');
  assert.ok(stillThere.json.data.actions.some((item) => item.id === 'act_del_1'), '403 后卡片必须还在');

  const ok = await api(server.baseUrl, 'DELETE', '/api/actions/act_del_1', { token: owner.token });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.data.deleted, true);
  assert.equal(ok.json.data.id, 'act_del_1');
  // 已有人报名的卡被发起人删掉＝临时取消 → host-cancel −15
  assert.equal(ok.json.data.creditEvent.type, 'host-cancel');
  assert.equal(ok.json.data.creditEvent.delta, -15);
  const ownerCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: owner.token });
  assert.equal(ownerCredit.json.data.score, 45);

  const list = await api(server.baseUrl, 'GET', '/api/actions');
  assert.equal(
    list.json.data.actions.some((item) => item.id === 'act_del_1'),
    false,
    `列表里不应再有 act_del_1：${list.json.data.actions.map((item) => item.id)}`,
  );

  // 线程随卡一起消失：再读会话只会得到 404，而不是残留消息
  const thread = await api(server.baseUrl, 'GET', '/api/threads/act_del_1', { token: owner.token });
  assert.equal(thread.status, 404);
  assert.equal(thread.json.error.code, 'NOT_FOUND');

  const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  assert.equal(db.threads.act_del_1, undefined, '线程消息应随卡从库里清理');
  assert.equal(db.actions.some((item) => item.id === 'act_del_1'), false);
  const subscription = db.pushSubscriptions.find((item) => item.endpoint === endpoint);
  assert.ok(subscription, '推送订阅本身应保留');
  assert.deepEqual(subscription.reminders, [], '该卡的推送提醒应被清理');
});

test('增量同步：since 只返回 updatedAt 更新的卡', async () => {
  const beforeCreate = new Date().toISOString();
  await sleep(20);

  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: bob.token,
    body: {
      action: makeAction({
        id: 'act_local_2',
        title: '跑步搭子',
        category: '运动游戏',
        ownerId: 'ignored-should-be-overwritten',
      }),
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.data.action.ownerId, bob.user.id);

  const delta = await api(server.baseUrl, 'GET', `/api/actions?since=${encodeURIComponent(beforeCreate)}`);
  assert.equal(delta.status, 200);
  const ids = delta.json.data.actions.map((item) => item.id);
  assert.deepEqual(ids, ['act_local_2']);
  assert.ok(delta.json.data.actions[0].updatedAt > beforeCreate);

  const all = await api(server.baseUrl, 'GET', '/api/actions');
  assert.equal(all.json.data.actions.length, 2);
  // 按 updatedAt 倒序
  assert.equal(all.json.data.actions[0].id, 'act_local_2');
});

test('举报：真实入库并明确告知无人工审核', async () => {
  const res = await api(server.baseUrl, 'POST', '/api/reports', {
    token: carol.token,
    body: {
      target: 'act_local_1',
      targetTitle: '去图书馆占座（改）',
      reason: 'spam',
      detail: '疑似广告',
    },
  });
  assert.equal(res.status, 201);
  const report = res.json.data.report;
  assert.ok(report.id);
  assert.ok(report.at);
  assert.equal(report.reporterId, carol.user.id);
  assert.equal(report.reason, 'spam');
  assert.equal(report.note, '已记录，暂无人工审核流程');
  assert.equal(res.json.data.note, '已记录，暂无人工审核流程');

  const badReason = await api(server.baseUrl, 'POST', '/api/reports', {
    token: carol.token,
    body: { target: 'act_local_1', reason: 'whatever' },
  });
  assert.equal(badReason.status, 400);
  assert.equal(badReason.json.error.code, 'INVALID_REASON');

  const longDetail = await api(server.baseUrl, 'POST', '/api/reports', {
    token: carol.token,
    body: { target: 'act_local_1', reason: 'other', detail: '哈'.repeat(501) },
  });
  assert.equal(longDetail.status, 400);
});

test('信用分：初始 60，完成不能绕过回执，负分 clamp 到 0', async () => {
  const initial = await api(server.baseUrl, 'GET', '/api/me/credit', { token: bob.token });
  assert.equal(initial.status, 200);
  assert.equal(initial.json.data.score, 60);
  assert.deepEqual(initial.json.data.events, []);

  const completed = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: bob.token,
    body: { actionId: 'act_local_1', type: 'complete' },
  });
  assert.equal(completed.status, 409);
  assert.equal(completed.json.error.code, 'RECEIPT_REQUIRED');

  const late = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: bob.token,
    body: { actionId: 'act_local_1', type: 'late-cancel' },
  });
  assert.equal(late.json.data.event.role, 'guest');
  assert.equal(late.json.data.event.createdAt, late.json.data.event.at);
  const afterLate = await api(server.baseUrl, 'GET', '/api/me/credit', { token: bob.token });
  assert.equal(afterLate.json.data.score, 50);
  assert.equal(afterLate.json.data.events.length, 1);
  assert.equal(afterLate.json.data.events[0].delta, -10);

  for (let i = 0; i < 6; i += 1) {
    await api(server.baseUrl, 'POST', '/api/me/credit', {
      token: bob.token,
      body: { actionId: 'act_local_1', type: 'no-show' },
    });
  }
  const floored = await api(server.baseUrl, 'GET', '/api/me/credit', { token: bob.token });
  assert.equal(floored.json.data.score, 0);

  const badType = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: bob.token,
    body: { actionId: 'act_local_1', type: 'boost' },
  });
  assert.equal(badType.status, 400);
  assert.equal(badType.json.error.code, 'INVALID_TYPE');
});

test('双方回执：单方不加分，双方完成后双方各得完成与按时分且幂等', async () => {
  const now = new Date(Date.now() + 60 * 60 * 1000);
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const guestReg = await api(server.baseUrl, 'POST', '/api/auth/register', {
    body: { username: 'dave2_campus', password: 'pass123456' },
  });
  const guest = guestReg.json.data;
  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction({ id: 'act_receipt_1', date, time }) },
  });
  assert.equal(created.status, 201);
  await api(server.baseUrl, 'POST', '/api/actions/act_receipt_1/join', { token: guest.token, body: {} });

  const guestReceipt = await api(server.baseUrl, 'POST', '/api/actions/act_receipt_1/receipts', {
    token: guest.token,
    body: { receipt: { outcome: 'done', attendees: 2, note: '参与者确认', checklist: [0] } },
  });
  assert.equal(guestReceipt.status, 201);
  assert.deepEqual(guestReceipt.json.data.creditEvents, []);
  assert.equal(guestReceipt.json.data.action.receipt, undefined);

  const hostReceipt = await api(server.baseUrl, 'POST', '/api/actions/act_receipt_1/receipts', {
    token: alice.token,
    body: { receipt: { outcome: 'done', attendees: 2, note: '发起人确认', checklist: [0] } },
  });
  assert.equal(hostReceipt.status, 201);
  assert.deepEqual(hostReceipt.json.data.creditEvents.map((event) => [event.type, event.delta, event.role]), [
    ['complete', 3, 'host'],
    ['on-time', 1, 'host'],
  ]);
  assert.equal(hostReceipt.json.data.action.receipt.role, 'host');

  const aliceCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: alice.token });
  const guestCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: guest.token });
  assert.equal(aliceCredit.json.data.score, 64);
  assert.equal(guestCredit.json.data.score, 64);
  assert.equal(guestCredit.json.data.events.filter((event) => event.actionId === 'act_receipt_1').length, 2);

  const repeated = await api(server.baseUrl, 'POST', '/api/actions/act_receipt_1/receipts', {
    token: alice.token,
    body: { receipt: { outcome: 'done', attendees: 2 } },
  });
  assert.equal(repeated.status, 200);
  assert.deepEqual(repeated.json.data.creditEvents, []);
  const guestAgain = await api(server.baseUrl, 'GET', '/api/me/credit', { token: guest.token });
  assert.equal(guestAgain.json.data.score, 64);
});

test('分级拦截：冻结档申请加入 → 403 CREDIT_FROZEN', async () => {
  const fz = await registerUser('fz_join');
  // 两次爽约：60 → 40 → 20，落入冻结档
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: fz.token, body: { actionId: 'act_local_1', type: 'no-show' } });
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: fz.token, body: { actionId: 'act_local_1', type: 'no-show' } });
  const frozen = await api(server.baseUrl, 'GET', '/api/me/credit', { token: fz.token });
  assert.ok(frozen.json.data.score < 40, `期望低于 40，实际 ${frozen.json.data.score}`);

  const joined = await api(server.baseUrl, 'POST', '/api/actions/act_local_1/join', { token: fz.token, body: {} });
  assert.equal(joined.status, 403);
  assert.equal(joined.json.error.code, 'CREDIT_FROZEN');
});

test('跑腿报酬上限：新手期只能接 ≤10 元，超额 → 403 CREDIT_TIER_LIMIT', async () => {
  const nw = await registerUser('nw_errand');
  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction({ id: 'act_errand_cap', category: '跑腿互助', delivery: { dropName: '南门菜鸟驿站', reward: '20元帮忙取快递' } }) },
  });
  assert.equal(created.status, 201);
  const over = await api(server.baseUrl, 'POST', '/api/actions/act_errand_cap/join', { token: nw.token, body: {} });
  assert.equal(over.status, 403);
  assert.equal(over.json.error.code, 'CREDIT_TIER_LIMIT');

  const cheap = await api(server.baseUrl, 'POST', '/api/actions', {
    token: alice.token,
    body: { action: makeAction({ id: 'act_errand_cheap', category: '跑腿互助', delivery: { dropName: '东门', reward: '8元' } }) },
  });
  assert.equal(cheap.status, 201);
  const ok = await api(server.baseUrl, 'POST', '/api/actions/act_errand_cheap/join', { token: nw.token, body: {} });
  assert.equal(ok.status, 200);
});

test('违规归属：未送达记参与者，报酬纠纷记发起人，越权标记 → 403', async () => {
  const h = await registerUser('attr_host');
  const g = await registerUser('attr_guest');
  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: h.token,
    body: { action: makeAction({ id: 'act_attr', category: '跑腿互助', delivery: { dropName: '食堂', reward: '10元' } }) },
  });
  assert.equal(created.status, 201);
  await api(server.baseUrl, 'POST', '/api/actions/act_attr/join', { token: g.token, body: {} });

  // 发起人标记跑腿未按约送达 → 记到参与者名下
  const delivery = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: h.token,
    body: { actionId: 'act_attr', type: 'errand-delivery', targetUserId: g.user.id },
  });
  assert.equal(delivery.status, 201);
  const gCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: g.token });
  const deliveryEvent = gCredit.json.data.events.find((event) => event.type === 'errand-delivery');
  assert.ok(deliveryEvent, '参与者名下应有 errand-delivery 事件');
  assert.equal(deliveryEvent.role, 'guest');
  assert.equal(deliveryEvent.delta, -15);

  // 参与者标记报酬纠纷 → 记到发起人名下
  const payment = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: g.token,
    body: { actionId: 'act_attr', type: 'errand-payment' },
  });
  assert.equal(payment.status, 201);
  const hCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: h.token });
  const paymentEvent = hCredit.json.data.events.find((event) => event.type === 'errand-payment');
  assert.ok(paymentEvent, '发起人名下应有 errand-payment 事件');
  assert.equal(paymentEvent.role, 'host');
  assert.equal(paymentEvent.delta, -25);

  // 参与者不能标记未送达
  const forbidden = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: g.token,
    body: { actionId: 'act_attr', type: 'errand-delivery', targetUserId: g.user.id },
  });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.error.code, 'NOT_HOST');
});

test('跑腿违规去重：同卡同类只记一次，不传 targetUserId 默认第一位参与者', async () => {
  const h = await registerUser('dup_host');
  const g = await registerUser('dup_guest');
  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: h.token,
    body: { action: makeAction({ id: 'act_dup', category: '跑腿互助', delivery: { dropName: '西门', reward: '6元' } }) },
  });
  assert.equal(created.status, 201);
  await api(server.baseUrl, 'POST', '/api/actions/act_dup/join', { token: g.token, body: {} });

  const first = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: h.token,
    body: { actionId: 'act_dup', type: 'errand-delivery', reason: '约定时间一直没送达' },
  });
  assert.equal(first.status, 201);
  assert.equal(first.json.data.event.role, 'guest');
  assert.equal(first.json.data.event.delta, -15);
  assert.equal(first.json.data.event.reason, '约定时间一直没送达');
  assert.equal(first.json.data.score, 45);

  const again = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: h.token,
    body: { actionId: 'act_dup', type: 'errand-delivery' },
  });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'ALREADY_MARKED');

  const gCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: g.token });
  assert.equal(gCredit.json.data.score, 45);
  assert.equal(gCredit.json.data.events.filter((event) => event.type === 'errand-delivery').length, 1);
});

test('跑腿未送达的目标必须是本卡参与者：无参与者 / 非参与者 → 400 INVALID_TARGET', async () => {
  const h = await registerUser('tgt_host');
  const g = await registerUser('tgt_guest');
  const outsider = await registerUser('tgt_outsider');
  const id = 'act_target';

  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: h.token,
    body: { action: makeAction({ id, category: '跑腿互助', delivery: { dropName: '快递点', reward: '8元' } }) },
  });
  assert.equal(created.status, 201);

  // 卡上还没有任何参与者：既没有默认目标可取，也不能凭空扣分
  const empty = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: h.token,
    body: { actionId: id, type: 'errand-delivery' },
  });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.error.code, 'INVALID_TARGET');

  await api(server.baseUrl, 'POST', `/api/actions/${id}/join`, { token: g.token, body: {} });

  // 指名一个没报名这张卡的用户：不能把 −15 记到无关人头上
  const notParticipant = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: h.token,
    body: { actionId: id, type: 'errand-delivery', targetUserId: outsider.user.id },
  });
  assert.equal(notParticipant.status, 400);
  assert.equal(notParticipant.json.error.code, 'INVALID_TARGET');

  // 目标 id 根本不存在也是 400，不会因为找不到人而 500
  const ghost = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: h.token,
    body: { actionId: id, type: 'errand-delivery', targetUserId: 'u_ghost' },
  });
  assert.equal(ghost.status, 400);
  assert.equal(ghost.json.error.code, 'INVALID_TARGET');

  // 被拒绝的几次都没有落库：参与者名下此时应当是干净的
  const stillClean = await api(server.baseUrl, 'GET', '/api/me/credit', { token: g.token });
  assert.equal(stillClean.json.data.score, 60);
  assert.equal(stillClean.json.data.events.filter((event) => event.type === 'errand-delivery').length, 0);

  // 指名真实参与者才记分，分数落在被标记者名下，标记人自己不受影响
  const ok = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: h.token,
    body: { actionId: id, type: 'errand-delivery', targetUserId: g.user.id },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.data.event.role, 'guest');
  assert.equal(ok.json.data.score, 45);
  assert.equal(ok.json.data.event.counterpartId, h.user.id);

  const hCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: h.token });
  assert.equal(hCredit.json.data.score, 60, '发起人标记别人不该扣自己的分');

  const outsiderCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: outsider.token });
  assert.equal(outsiderCredit.json.data.score, 60, '无关用户全程没被记分');
});

test('跑腿违规标记的服务端前置校验：分类不对 / 还没到点 / 时间解析不出来 / 卡不存在', async () => {
  const host = await registerUser('gate_host');
  const guest = await registerUser('gate_guest');
  const past = stamp(-HOUR_MS);
  const soon = stamp(2 * HOUR_MS);

  const publish = (id, overrides) => api(server.baseUrl, 'POST', '/api/actions', {
    token: host.token,
    body: { action: makeAction({ id, date: past.date, time: past.time, total: 4, ...overrides }) },
  });

  // 1) 非跑腿分类：双方关系成立也不能拿跑腿违规扣分（界面上根本没有这个入口）
  const study = 'act_gate_study';
  assert.equal((await publish(study, { category: '学习成长' })).status, 201);
  await api(server.baseUrl, 'POST', `/api/actions/${study}/join`, { token: guest.token, body: {} });

  const wrongCategory = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: host.token,
    body: { actionId: study, type: 'errand-delivery' },
  });
  assert.equal(wrongCategory.status, 409);
  assert.equal(wrongCategory.json.error.code, 'NOT_ERRAND');

  const wrongCategoryReverse = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: guest.token,
    body: { actionId: study, type: 'errand-payment' },
  });
  assert.equal(wrongCategoryReverse.status, 409);
  assert.equal(wrongCategoryReverse.json.error.code, 'NOT_ERRAND');

  // 2) 还没到约定的开始时间：谈不上违约
  const upcoming = 'act_gate_future';
  assert.equal((await publish(upcoming, {
    category: '跑腿互助',
    date: soon.date,
    time: soon.time,
    delivery: { dropName: '南门菜鸟驿站', reward: '6元' },
  })).status, 201);
  await api(server.baseUrl, 'POST', `/api/actions/${upcoming}/join`, { token: guest.token, body: {} });

  for (const [token, type] of [[host.token, 'errand-delivery'], [guest.token, 'errand-payment']]) {
    const tooEarly = await api(server.baseUrl, 'POST', '/api/me/credit', {
      token,
      body: { actionId: upcoming, type },
    });
    assert.equal(tooEarly.status, 409);
    assert.equal(tooEarly.json.error.code, 'NOT_STARTED');
  }

  // 3) 开始时间解析不出来（2 月 31 日）：无法判定是否到期，不给扣分留口子
  const broken = 'act_gate_broken';
  assert.equal((await publish(broken, {
    category: '跑腿互助',
    date: '2026-02-31',
    delivery: { dropName: '南门菜鸟驿站', reward: '6元' },
  })).status, 201);
  await api(server.baseUrl, 'POST', `/api/actions/${broken}/join`, { token: guest.token, body: {} });

  const invalidSchedule = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: host.token,
    body: { actionId: broken, type: 'errand-delivery' },
  });
  assert.equal(invalidSchedule.status, 400);
  assert.equal(invalidSchedule.json.error.code, 'INVALID_SCHEDULE');

  // 4) 卡不存在：发起人删卡（服务端「取消」的真实路径）后也不能再标记
  const missing = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: host.token,
    body: { actionId: 'act_gate_nope', type: 'errand-delivery' },
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error.code, 'NOT_FOUND');

  // 以上全部被拒，两人分数都没动
  assert.equal((await api(server.baseUrl, 'GET', '/api/me/credit', { token: host.token })).json.data.score, 60);
  assert.equal((await api(server.baseUrl, 'GET', '/api/me/credit', { token: guest.token })).json.data.score, 60);
});

test('受限档报名未确认前不能互相标记跑腿违规，确认成行后放行', async () => {
  const host = await registerUser('cfm_errand_host');
  const limited = await registerUser('cfm_errand_guest');
  const past = stamp(-HOUR_MS);
  const id = 'act_cfm_errand';

  // 一次爽约：60 → 40，落在受限档，报名后带 needsConfirm
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: limited.token, body: { actionId: id, type: 'no-show' } });

  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: host.token,
    body: {
      action: makeAction({
        id,
        category: '跑腿互助',
        date: past.date,
        time: past.time,
        total: 3,
        delivery: { dropName: '桂六楼下前台', reward: '6元' },
      }),
    },
  });
  assert.equal(created.status, 201);

  const joined = await api(server.baseUrl, 'POST', `/api/actions/${id}/join`, { token: limited.token, body: {} });
  assert.equal(joined.json.data.action.participants[0].needsConfirm, true);

  // 还没确认成行：发起人不能标未送达，报名者也不能标报酬纠纷
  const hostBlocked = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: host.token,
    body: { actionId: id, type: 'errand-delivery' },
  });
  assert.equal(hostBlocked.status, 403);
  assert.equal(hostBlocked.json.error.code, 'NEEDS_HOST_CONFIRM');

  const guestBlocked = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: limited.token,
    body: { actionId: id, type: 'errand-payment' },
  });
  assert.equal(guestBlocked.status, 403);
  assert.equal(guestBlocked.json.error.code, 'NEEDS_HOST_CONFIRM');

  assert.equal((await api(server.baseUrl, 'GET', '/api/me/credit', { token: limited.token })).json.data.score, 40, '被拒的标记没有扣分');

  // 发起人确认成行后才放行
  const confirmed = await api(server.baseUrl, 'POST', `/api/actions/${id}/confirm`, {
    token: host.token,
    body: { userId: limited.user.id },
  });
  assert.equal(confirmed.status, 200);

  const allowed = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: host.token,
    body: { actionId: id, type: 'errand-delivery', reason: '确认后一直未送达' },
  });
  assert.equal(allowed.status, 201);
  assert.equal(allowed.json.data.score, 25, '受限档 40 分再扣 15');
});

test('标记接口只回传本次事件与对方分数，不再泄露对方完整信用流水', async () => {
  const host = await registerUser('leak_host');
  const guest = await registerUser('leak_guest');
  const past = stamp(-HOUR_MS);
  const id = 'act_leak';

  // 先给参与者造一条与本次无关的历史扣分（带自己的 actionId 与类型）。
  // 这条 −10 会把对方压到 50 分、正好落进受限档，所以下面报名后要先由发起人确认成行。
  await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: guest.token,
    body: { actionId: 'act_leak_old', type: 'late-cancel', reason: '临时有事' },
  });

  assert.equal((await api(server.baseUrl, 'POST', '/api/actions', {
    token: host.token,
    body: {
      action: makeAction({
        id,
        category: '跑腿互助',
        date: past.date,
        time: past.time,
        total: 3,
        delivery: { dropName: '南门菜鸟驿站', reward: '6元' },
      }),
    },
  })).status, 201);
  const joined = await api(server.baseUrl, 'POST', `/api/actions/${id}/join`, { token: guest.token, body: {} });
  assert.equal(joined.json.data.action.participants[0].needsConfirm, true, '受限档报名待确认');
  assert.equal((await api(server.baseUrl, 'POST', `/api/actions/${id}/confirm`, {
    token: host.token,
    body: { userId: guest.user.id },
  })).status, 200);

  const marked = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: host.token,
    body: { actionId: id, type: 'errand-delivery', reason: '约定时间一直没送达' },
  });
  assert.equal(marked.status, 201, marked.text);
  assert.equal(marked.json.data.event.type, 'errand-delivery');
  assert.equal(marked.json.data.event.reason, '约定时间一直没送达');
  assert.equal(marked.json.data.score, 35, '60 − 10（历史临时取消）− 15（本次）');

  // 关键：响应里不含对方流水，只有本次生成的那一条
  assert.equal(Object.hasOwn(marked.json.data, 'events'), false);
  const raw = JSON.stringify(marked.json.data);
  assert.equal(raw.includes('act_leak_old'), false, '不该带出与本次无关的历史事件');
  assert.equal(raw.includes('late-cancel'), false);
  assert.equal(raw.includes('临时有事'), false, '不该带出别人那次的扣分理由');

  // 自己的分数与完整流水仍能从自己的 GET 接口拿到
  const mine = await api(server.baseUrl, 'GET', '/api/me/credit', { token: host.token });
  assert.equal(mine.json.data.score, 60);
  assert.ok(Array.isArray(mine.json.data.events));
});

test('举报判定：普通用户记不了，只有 EXPORT_KEY 审计入口能写 −30 / −10', async () => {
  const reporter = await registerUser('rpt_user');
  const victim = await registerUser('rpt_target');

  // 用户级接口一律拒绝，否则任何人都能给他人扣 30 分
  const denied = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: reporter.token,
    body: { actionId: 'act_local_1', type: 'report-verified', targetUserId: victim.user.id },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error.code, 'AUDIT_REQUIRED');

  const deniedFalse = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: reporter.token,
    body: { actionId: 'act_local_1', type: 'false-report' },
  });
  assert.equal(deniedFalse.status, 403);
  assert.equal(deniedFalse.json.error.code, 'AUDIT_REQUIRED');

  // 主测试实例没配 EXPORT_KEY：审计入口同样是关着的
  const closed = await api(server.baseUrl, 'POST', '/api/admin/credit/violation', {
    body: { userId: victim.user.id, actionId: 'act_local_1', type: 'report-verified' },
  });
  assert.equal(closed.status, 403);
  assert.equal(closed.json.error.code, 'EXPORT_DISABLED');

  const dir = makeTempDataDir();
  const key = 'test-audit-key';
  const srv = await startServer(dir, { EXPORT_KEY: key });
  try {
    const a = await api(srv.baseUrl, 'POST', '/api/auth/register', { body: { username: 'audit_a', password: 'pass123456' } });
    const b = await api(srv.baseUrl, 'POST', '/api/auth/register', { body: { username: 'audit_b', password: 'pass123456' } });

    const wrongKey = await api(srv.baseUrl, 'POST', '/api/admin/credit/violation', {
      body: { userId: b.json.data.user.id, actionId: 'act_audit', type: 'report-verified' },
      headers: { 'x-export-key': 'nope' },
    });
    assert.equal(wrongKey.status, 403);
    assert.equal(wrongKey.json.error.code, 'FORBIDDEN');

    const verified = await api(srv.baseUrl, 'POST', '/api/admin/credit/violation', {
      body: { userId: b.json.data.user.id, actionId: 'act_audit', type: 'report-verified', reason: '核实为广告导流' },
      headers: { 'x-export-key': key },
    });
    assert.equal(verified.status, 201);
    assert.equal(verified.json.data.event.delta, -30);
    assert.equal(verified.json.data.event.reason, '核实为广告导流');
    assert.equal(verified.json.data.score, 30);

    const unknown = await api(srv.baseUrl, 'POST', '/api/admin/credit/violation', {
      body: { userId: 'u_nobody', actionId: 'act_audit', type: 'report-verified' },
      headers: { 'x-export-key': key },
    });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.json.error.code, 'INVALID_TARGET');

    const badType = await api(srv.baseUrl, 'POST', '/api/admin/credit/violation', {
      body: { userId: a.json.data.user.id, actionId: 'act_audit', type: 'complete' },
      headers: { 'x-export-key': key },
    });
    assert.equal(badType.status, 400);
    assert.equal(badType.json.error.code, 'INVALID_TYPE');

    const malicious = await api(srv.baseUrl, 'POST', '/api/admin/credit/violation', {
      body: { userId: a.json.data.user.id, actionId: 'act_audit', type: 'false-report' },
      headers: { 'x-export-key': key },
    });
    assert.equal(malicious.status, 201);
    assert.equal(malicious.json.data.event.delta, -10);
    assert.equal(malicious.json.data.score, 50);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('发布拦截：新手期无完成记录不能发兼职卡；冻结档不能发布', async () => {
  const pw = await registerUser('pw_newbie');
  const job = await api(server.baseUrl, 'POST', '/api/actions', {
    token: pw.token,
    body: { action: makeAction({ id: 'act_job_newbie', category: '兼职协作' }) },
  });
  assert.equal(job.status, 403);
  assert.equal(job.json.error.code, 'NEED_COMPLETION');

  // 驱动到冻结档后尝试发布
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: pw.token, body: { actionId: 'act_job_newbie', type: 'no-show' } });
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: pw.token, body: { actionId: 'act_job_newbie', type: 'no-show' } });
  const frozen = await api(server.baseUrl, 'POST', '/api/actions', {
    token: pw.token,
    body: { action: makeAction({ id: 'act_job_frozen', category: '办事同行' }) },
  });
  assert.equal(frozen.status, 403);
  assert.equal(frozen.json.error.code, 'CREDIT_LIMITED');
});

test('受限档报名需发起人确认：未确认不能交回执，确认后放行，婉拒释放席位', async () => {
  const host = await registerUser('cfm_host');
  const limited = await registerUser('cfm_limited');
  const card = 'act_cfm';

  // 一次爽约：60 → 40，正落在受限档下沿（40–59）
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: limited.token, body: { actionId: card, type: 'no-show' } });
  const limitedCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: limited.token });
  assert.equal(limitedCredit.json.data.score, 40);

  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: host.token,
    body: { action: makeAction({ id: card, title: '受限档确认卡' }) },
  });
  assert.equal(created.status, 201);

  const joined = await api(server.baseUrl, 'POST', `/api/actions/${card}/join`, { token: limited.token, body: { message: '我想参加' } });
  assert.equal(joined.status, 200);
  assert.equal(joined.json.data.action.participants[0].needsConfirm, true);
  assert.ok(joined.json.data.messages.at(-1).text.includes('待发布人确认'));

  // 越权：报名者自己不能确认自己
  const forbidden = await api(server.baseUrl, 'POST', `/api/actions/${card}/confirm`, {
    token: limited.token,
    body: { userId: limited.user.id },
  });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.error.code, 'FORBIDDEN');

  // 未确认前提交回执 → 403，也就拿不到完成加分
  const blocked = await api(server.baseUrl, 'POST', `/api/actions/${card}/receipts`, {
    token: limited.token,
    body: { receipt: { outcome: 'done', attendees: 2 } },
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, 'NEEDS_HOST_CONFIRM');

  const confirmed = await api(server.baseUrl, 'POST', `/api/actions/${card}/confirm`, {
    token: host.token,
    body: { userId: limited.user.id },
  });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.json.data.approved, true);
  assert.equal(confirmed.json.data.action.participants[0].needsConfirm, false);
  assert.ok(confirmed.json.data.action.participants[0].confirmedAt);
  assert.ok(confirmed.json.data.messages.at(-1).text.includes('发布人也确认了'));

  // 已确认的报名不能重复确认
  const again = await api(server.baseUrl, 'POST', `/api/actions/${card}/confirm`, {
    token: host.token,
    body: { userId: limited.user.id },
  });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'NOT_PENDING');

  const receipt = await api(server.baseUrl, 'POST', `/api/actions/${card}/receipts`, {
    token: limited.token,
    body: { receipt: { outcome: 'done', attendees: 2, note: '已到场' } },
  });
  assert.equal(receipt.status, 201);

  // 婉拒：另一位受限档报名者被移除，线程留痕
  const limited2 = await registerUser('cfm_limited2');
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: limited2.token, body: { actionId: card, type: 'no-show' } });
  await api(server.baseUrl, 'POST', `/api/actions/${card}/join`, { token: limited2.token, body: {} });
  const rejected = await api(server.baseUrl, 'POST', `/api/actions/${card}/confirm`, {
    token: host.token,
    body: { userId: limited2.user.id, approve: false },
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.json.data.approved, false);
  assert.equal(rejected.json.data.action.participants.some((item) => item.userId === limited2.user.id), false);
  assert.ok(rejected.json.data.messages.at(-1).text.includes('未通过'));

  const missingUser = await api(server.baseUrl, 'POST', `/api/actions/${card}/confirm`, {
    token: host.token,
    body: { userId: 'u_nobody' },
  });
  assert.equal(missingUser.status, 404);
  assert.equal(missingUser.json.error.code, 'PARTICIPANT_NOT_FOUND');

  const missingId = await api(server.baseUrl, 'POST', `/api/actions/${card}/confirm`, { token: host.token, body: {} });
  assert.equal(missingId.status, 400);
  assert.equal(missingId.json.error.code, 'INVALID_USER_ID');
});

test('席位计算：申报基线不漂移，婉拒后 current 真正回落', async () => {
  const host = await registerUser('seat_host');
  const guest = await registerUser('seat_guest');
  const normal = await registerUser('seat_normal');
  const id = 'act_seat';

  // 一次爽约 → 40 分（受限档），报名后需人工确认，才有婉拒路径
  await api(server.baseUrl, 'POST', '/api/me/credit', { token: guest.token, body: { actionId: id, type: 'no-show' } });

  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: host.token,
    body: { action: makeAction({ id, current: 2, total: 4 }) },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.data.action.current, 2, '无人报名时保持发布者申报的 2 人');
  assert.equal(created.json.data.action.declaredCurrent, 2);

  await api(server.baseUrl, 'POST', `/api/actions/${id}/join`, { token: guest.token, body: {} });
  await api(server.baseUrl, 'POST', `/api/actions/${id}/join`, { token: normal.token, body: {} });
  const listed = await api(server.baseUrl, 'GET', '/api/actions');
  assert.equal(listed.json.data.actions.find((item) => item.id === id).current, 3, '两人报名后按人数派生为 3');

  const declined = await api(server.baseUrl, 'POST', `/api/actions/${id}/confirm`, {
    token: host.token,
    body: { userId: guest.user.id, approve: false },
  });
  assert.equal(declined.status, 200);
  assert.equal(declined.json.data.action.participants.length, 1);
  assert.equal(declined.json.data.action.current, 2, '婉拒后席位释放，不被自己抬过的 3 锁住');
});

test('PATCH 显式改人数即重设申报基线；没动人数时基线保持不变', async () => {
  const host = await registerUser('seat_patch_host');
  const id = 'act_seat_patch';

  const created = await api(server.baseUrl, 'POST', '/api/actions', {
    token: host.token,
    body: { action: makeAction({ id, current: 2, total: 4 }) },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.data.action.declaredCurrent, 2);

  // 发起人把「我和室友一起来」改成只自己来：基线要跟着降，否则席位永远放不出来
  const lowered = await api(server.baseUrl, 'PATCH', `/api/actions/${id}`, {
    token: host.token,
    body: { patch: { current: 1 } },
  });
  assert.equal(lowered.status, 200);
  assert.equal(lowered.json.data.action.declaredCurrent, 1);
  assert.equal(lowered.json.data.action.current, 1);

  const raised = await api(server.baseUrl, 'PATCH', `/api/actions/${id}`, {
    token: host.token,
    body: { patch: { current: 3 } },
  });
  assert.equal(raised.json.data.action.declaredCurrent, 3);
  assert.equal(raised.json.data.action.current, 3, '无人报名时对外就按申报的 3 人显示');
  assert.ok(raised.json.data.action.current <= raised.json.data.action.total, '不会超过 total');

  // 只改标题不该顺手把基线重置掉
  const titleOnly = await api(server.baseUrl, 'PATCH', `/api/actions/${id}`, {
    token: host.token,
    body: { patch: { title: '改个标题', description: '顺便改描述' } },
  });
  assert.equal(titleOnly.status, 200);
  assert.equal(titleOnly.json.data.action.title, '改个标题');
  assert.equal(titleOnly.json.data.action.declaredCurrent, 3, '没传 current 时基线不动');

  // 非法人数被收敛到 1，不会写坏基线；改 total 也不影响 current 基线
  const invalid = await api(server.baseUrl, 'PATCH', `/api/actions/${id}`, {
    token: host.token,
    body: { patch: { current: 'abc' } },
  });
  assert.equal(invalid.status, 200);
  assert.equal(invalid.json.data.action.declaredCurrent, 1);
  assert.equal(invalid.json.data.action.current, 1);

  const totalOnly = await api(server.baseUrl, 'PATCH', `/api/actions/${id}`, {
    token: host.token,
    body: { patch: { total: 6 } },
  });
  assert.equal(totalOnly.json.data.action.total, 6);
  assert.equal(totalOnly.json.data.action.declaredCurrent, 1, '扩容量不等于改申报人数');
});

test('审计撤销：申诉成立后撤销扣分，计分排除且留档；校验 key 与 404', async () => {
  const dir = makeTempDataDir();
  const key = 'test-reverse-key';
  const srv = await startServer(dir, { EXPORT_KEY: key });
  const call = (method, pathname, options) => api(srv.baseUrl, method, pathname, options);
  try {
    const reg = await call('POST', '/api/auth/register', { body: { username: 'rev_user', password: 'pass123456' } });
    assert.equal(reg.status, 201);
    const token = reg.json.data.token;

    const evRes = await call('POST', '/api/me/credit', { token, body: { actionId: 'act_rev', type: 'late-cancel' } });
    assert.equal(evRes.status, 201);
    const eventId = evRes.json.data.event.id;
    let credit = await call('GET', '/api/me/credit', { token });
    assert.equal(credit.json.data.score, 50);

    // 错误 key → 403 FORBIDDEN
    const wrong = await call('POST', '/api/admin/credit/reverse', {
      body: { eventId, reason: 'x' },
      headers: { 'x-export-key': 'nope' },
    });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.json.error.code, 'FORBIDDEN');

    const reversed = await call('POST', '/api/admin/credit/reverse', {
      body: { eventId, reason: '举报不成立，撤销扣分' },
      headers: { 'x-export-key': key },
    });
    assert.equal(reversed.status, 200);
    assert.equal(reversed.json.data.event.id, eventId);
    assert.ok(reversed.json.data.event.reversedAt);
    assert.equal(reversed.json.data.event.reversalReason, '举报不成立，撤销扣分');

    credit = await call('GET', '/api/me/credit', { token });
    assert.equal(credit.json.data.score, 60);
    assert.equal(credit.json.data.events.length, 1);
    assert.ok(credit.json.data.events[0].reversedAt);

    const missing = await call('POST', '/api/admin/credit/reverse', {
      body: { eventId: 'nope' },
      headers: { 'x-export-key': key },
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error.code, 'EVENT_NOT_FOUND');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('未知路由 404，方法不支持 405', async () => {
  const notFound = await api(server.baseUrl, 'GET', '/api/nope');
  assert.equal(notFound.status, 404);
  assert.equal(notFound.json.ok, false);
  assert.equal(notFound.json.error.code, 'NOT_FOUND');

  const wrongMethod = await api(server.baseUrl, 'DELETE', '/api/health');
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.json.error.code, 'METHOD_NOT_ALLOWED');
});

test('数据真的落盘到 DATA_DIR/db.json（含 users/actions/tokens）', async () => {
  const file = path.join(dataDir, 'db.json');
  assert.ok(fs.existsSync(file), 'db.json 应已生成');
  const db = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(db.users.length >= 4, `users=${db.users.length}`);
  assert.ok(db.actions.length >= 2, `actions=${db.actions.length} ids=${(db.actions || []).map((a) => a.id)}`);
  assert.ok(Object.keys(db.tokens).length >= 4, `tokens=${Object.keys(db.tokens).length}`);
  assert.ok(db.reports.length >= 1, `reports=${db.reports.length}`);
  // 不存明文口令
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(raw.includes('pass123456'), false);
  // token 只存 SHA-256 摘要，明文 token 不能出现在库里
  assert.equal(raw.includes(alice.token), false, 'db.json 不得保存明文 token');
  assert.ok(Object.keys(db.tokens).every((key) => /^[0-9a-f]{64}$/.test(key)));
  const passwordUsers = db.users.filter((user) => user.channel === 'password' || user.channel === 'email' || (!user.channel && user.hash));
  assert.ok(passwordUsers.length >= 4);
  assert.ok(passwordUsers.every((user) => typeof user.hash === 'string' && typeof user.salt === 'string'));
  assert.ok(db.users.every((user) => user.password === undefined));
  assert.ok(db.phoneChallenges && typeof db.phoneChallenges === 'object');

  // meta 与快照兜底
  assert.equal(typeof db.meta.instanceId, 'string');
  assert.ok(db.meta.instanceId.length > 0);
  assert.equal(typeof db.meta.createdAt, 'string');
  assert.equal(typeof db.meta.bootedAt, 'string');
  const snapshotFile = path.join(dataDir, 'db.snapshot.json');
  assert.ok(fs.existsSync(snapshotFile), 'db.snapshot.json 应随落盘生成');
  const snapshot = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
  assert.equal(snapshot.meta.instanceId, db.meta.instanceId);
  assert.equal(snapshot.actions.length, db.actions.length);
});

test('db.json 损坏时重建空库并备份坏文件，进程不崩', async () => {
  const brokenDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-corrupt-'));
  fs.writeFileSync(path.join(brokenDir, 'db.json'), '{"users": [oops', 'utf8');

  const broken = await startServer(brokenDir);
  try {
    const health = await api(broken.baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data.users, 0);
    assert.equal(health.json.data.actions, 0);

    const files = fs.readdirSync(brokenDir);
    assert.ok(
      files.some((name) => name.startsWith('db.json.corrupt-')),
      `应生成 .corrupt-* 备份，实际：${files.join(', ')}`,
    );
    assert.ok(files.includes('db.json'), '应重建 db.json');

    const rebuilt = JSON.parse(fs.readFileSync(path.join(brokenDir, 'db.json'), 'utf8'));
    assert.deepEqual(rebuilt.users, []);
  } finally {
    await broken.stop();
    fs.rmSync(brokenDir, { recursive: true, force: true });
  }
});

test('health 带回 instanceId / createdAt / bootedAt / snapshotAt，且多次请求一致', async () => {
  const first = await api(server.baseUrl, 'GET', '/api/health');
  const second = await api(server.baseUrl, 'GET', '/api/health');
  assert.equal(first.status, 200);

  const a = first.json.data;
  const b = second.json.data;
  assert.equal(typeof a.instanceId, 'string');
  assert.ok(a.instanceId.length > 0, 'instanceId 不能为空');
  assert.equal(a.instanceId, b.instanceId, '同一进程内 instanceId 必须稳定');
  assert.equal(typeof a.createdAt, 'string');
  assert.equal(typeof a.bootedAt, 'string');
  assert.equal(typeof a.snapshotAt, 'string');
  assert.equal(typeof a.actions, 'number');
  assert.equal(typeof a.users, 'number');

  const db = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  assert.equal(db.meta.instanceId, a.instanceId);
  assert.equal(db.meta.createdAt, a.createdAt);
  assert.equal(db.meta.bootedAt, a.bootedAt);
});

test('未配置 EXPORT_KEY：export / restore 一律 403 EXPORT_DISABLED', async () => {
  const denied = await api(server.baseUrl, 'GET', '/api/export');
  assert.equal(denied.status, 403);
  assert.equal(denied.json.ok, false);
  assert.equal(denied.json.error.code, 'EXPORT_DISABLED');

  const deniedRestore = await api(server.baseUrl, 'POST', '/api/restore', { body: { actions: [] } });
  assert.equal(deniedRestore.status, 403);
  assert.equal(deniedRestore.json.error.code, 'EXPORT_DISABLED');

  // 未配置时，即使瞎猜一个 key 也不放行
  const hacked = await api(server.baseUrl, 'GET', '/api/export', {
    headers: { 'x-export-key': 'whatever' },
  });
  assert.equal(hacked.status, 403);
  assert.equal(hacked.json.error.code, 'EXPORT_DISABLED');
});

test('配置 EXPORT_KEY 后：导出不含 users/口令字段，恢复为合并式且幂等', async () => {
  const dir = makeTempDataDir();
  const key = 'test-export-key';
  const srv = await startServer(dir, { EXPORT_KEY: key });
  const call = (method, pathname, options) => api(srv.baseUrl, method, pathname, options);
  const asAdmin = (options = {}) => ({ ...options, headers: { 'x-export-key': key } });

  try {
    // key 不对 → 403 FORBIDDEN（区别于未配置时的 EXPORT_DISABLED）
    const wrongKey = await call('GET', '/api/export', { headers: { 'x-export-key': 'nope' } });
    assert.equal(wrongKey.status, 403);
    assert.equal(wrongKey.json.error.code, 'FORBIDDEN');

    const reg = await call('POST', '/api/auth/register', {
      body: { username: 'admin_user', password: 'pass123456' },
    });
    assert.equal(reg.status, 201);
    const knownUserId = reg.json.data.user.id;
    const token = reg.json.data.token;

    const created = await call('POST', '/api/actions', {
      token,
      body: { action: makeAction({ id: 'card_live' }) },
    });
    assert.equal(created.status, 201);
    const liveAction = created.json.data.action;

    await call('POST', '/api/me/credit', { token, body: { actionId: 'card_live', type: 'late-cancel' } });
    await call('POST', '/api/reports', {
      token,
      body: { target: 'card_live', targetTitle: '图书馆自习', reason: 'spam', detail: '疑似广告' },
    });

    // ==== 导出 ====
    const exported = await call('GET', '/api/export', asAdmin());
    assert.equal(exported.status, 200);
    const dump = exported.json.data;
    assert.equal(dump.version, 1);
    assert.equal(typeof dump.exportedAt, 'string');
    assert.equal(typeof dump.instanceId, 'string');
    assert.ok(Array.isArray(dump.actions));
    assert.ok(Array.isArray(dump.reports));
    assert.ok(Array.isArray(dump.creditEvents));
    assert.equal(dump.creditEvents.length, 1);
    assert.equal(dump.reports.length, 1);
    // 绝不导出用户表 / 口令 / token
    assert.equal(exported.text.includes('"users"'), false);
    assert.equal(exported.text.includes('"hash"'), false);
    assert.equal(exported.text.includes('"salt"'), false);
    assert.equal(exported.text.includes('"tokens"'), false);
    assert.equal(exported.text.includes(token), false);
    assert.equal(exported.text.includes('pass123456'), false);

    // ==== 合并式恢复：同 id 但 updatedAt 更旧 → 保留现有 ====
    const older = await call(
      'POST',
      '/api/restore',
      asAdmin({
        body: { actions: [{ ...liveAction, title: '旧备份标题', updatedAt: '2020-01-01T00:00:00.000Z' }] },
      }),
    );
    assert.equal(older.status, 200);
    assert.deepEqual(older.json.data.restored, { actions: 0, reports: 0, appeals: 0, creditEvents: 0 });
    assert.equal(older.json.data.skipped, 1);
    assert.equal(older.json.data.skippedDetail.actions, 1);

    // ==== 同 id 但 updatedAt 更新 → 用备份覆盖 ====
    const newer = await call(
      'POST',
      '/api/restore',
      asAdmin({ body: { actions: [{ ...liveAction, title: '备份自己的标题', updatedAt: '2030-01-01T00:00:00.000Z' }] } }),
    );
    assert.equal(newer.status, 200);
    assert.equal(newer.json.data.restored.actions, 1);
    assert.equal(newer.json.data.skipped, 0);

    let listed = await call('GET', '/api/actions');
    assert.equal(listed.json.data.actions.filter((item) => item.id === 'card_live').length, 1, '不能重复插入');
    assert.equal(
      listed.json.data.actions.find((item) => item.id === 'card_live').title,
      '备份自己的标题',
    );

    // ==== 未知 ownerId：置空 + 保留 host；已知 ownerId：保留 ====
    const orphan = await call(
      'POST',
      '/api/restore',
      asAdmin({
        body: {
          actions: [
            {
              id: 'card_orphan',
              title: '历史卡片',
              ownerId: 'u_gone_forever',
              host: { name: '老王', initials: '王', meta: '大三 · 历史学院' },
              total: 3,
              current: 1,
              updatedAt: '2026-03-01T00:00:00.000Z',
            },
            {
              id: 'card_known_owner',
              title: '有主卡片',
              ownerId: knownUserId,
              host: { name: 'admin_user', initials: 'A', meta: '' },
              total: 2,
              current: 1,
              updatedAt: '2026-03-02T00:00:00.000Z',
            },
          ],
        },
      }),
    );
    assert.equal(orphan.status, 200);
    assert.equal(orphan.json.data.restored.actions, 2);

    listed = await call('GET', '/api/actions');
    const orphanCard = listed.json.data.actions.find((item) => item.id === 'card_orphan');
    assert.equal(orphanCard.ownerId, null, '未知 ownerId 应被置空');
    assert.equal(orphanCard.host.name, '老王', 'host 信息要保留');
    const knownOwnerCard = listed.json.data.actions.find((item) => item.id === 'card_known_owner');
    assert.equal(knownOwnerCard.ownerId, knownUserId, '已知 ownerId 应保留');

    // ==== 信用事件：delta 按类型重算，未知用户跳过，重复事件幂等 ====
    const creditRestore = await call(
      'POST',
      '/api/restore',
      asAdmin({
        body: {
          creditEvents: [
            // 故意传 delta: 999，服务端应忽略并按 complete 重算成 +3
            {
              id: 'ce_1',
              userId: knownUserId,
              actionId: 'card_live',
              type: 'complete',
              delta: 999,
              at: new Date().toISOString(),
            },
            {
              id: 'ce_2',
              userId: 'u_gone_forever',
              actionId: 'x',
              type: 'complete',
              delta: 2,
              at: '2026-01-02T00:00:00.000Z',
            },
          ],
        },
      }),
    );
    assert.equal(creditRestore.status, 200);
    assert.equal(creditRestore.json.data.restored.creditEvents, 1);
    assert.equal(creditRestore.json.data.skippedDetail.creditEvents, 1);

    const credit = await call('GET', '/api/me/credit', { token });
    // 初始 60，在线 late-cancel 后是 50，再补一条 complete(+3) → 53
    assert.equal(credit.json.data.score, 53);
    assert.equal(credit.json.data.events.length, 2);
    assert.equal(credit.json.data.events.find((e) => e.id === 'ce_1').delta, 3);

    const creditAgain = await call(
      'POST',
      '/api/restore',
      asAdmin({
        body: {
          creditEvents: [
            { id: 'ce_1', userId: knownUserId, type: 'complete', at: '2030-01-01T00:00:00.000Z' },
          ],
        },
      }),
    );
    assert.equal(creditAgain.json.data.restored.creditEvents, 0);
    assert.equal(creditAgain.json.data.skipped, 1);

    // ==== 举报：按 id 去重 ====
    const reportRestore = await call(
      'POST',
      '/api/restore',
      asAdmin({ body: { reports: [dump.reports[0], { ...dump.reports[0], id: 'r_restored_new' }] } }),
    );
    assert.equal(reportRestore.json.data.restored.reports, 1);
    assert.equal(reportRestore.json.data.skippedDetail.reports, 1);

    // ==== 空 body → 400 ====
    const invalid = await call('POST', '/api/restore', asAdmin({ body: {} }));
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.error.code, 'INVALID_BODY');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('db.json 缺失但 db.snapshot.json 存在 → 自动从快照恢复并写回', async () => {
  const dir = makeTempDataDir();
  const snapshotDb = {
    version: 1,
    meta: {
      instanceId: 'inst_from_snapshot',
      createdAt: '2026-05-01T00:00:00.000Z',
      bootedAt: '2026-05-02T00:00:00.000Z',
    },
    users: [
      { id: 'u_snap', username: 'snap_user', salt: 'aabb', hash: 'ccdd', createdAt: '2026-05-01T00:00:00.000Z' },
    ],
    tokens: {},
    actions: [
      {
        id: 'snap_card',
        serverId: 'a_snap',
        ownerId: 'u_snap',
        title: '快照里的卡',
        total: 2,
        current: 1,
        participants: [],
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ],
    threads: {},
    reports: [],
    credit: {},
  };
  fs.writeFileSync(path.join(dir, 'db.snapshot.json'), JSON.stringify(snapshotDb), 'utf8');

  const srv = await startServer(dir);
  try {
    const health = await api(srv.baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data.users, 1);
    assert.equal(health.json.data.actions, 1);
    assert.equal(health.json.data.instanceId, 'inst_from_snapshot', 'instanceId 沿用快照里的');
    assert.equal(health.json.data.createdAt, '2026-05-01T00:00:00.000Z');
    assert.notEqual(health.json.data.bootedAt, '2026-05-02T00:00:00.000Z', 'bootedAt 应刷新为本次启动');
    assert.equal(typeof health.json.data.snapshotAt, 'string');

    const written = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(written.meta.instanceId, 'inst_from_snapshot');
    assert.equal(written.actions.length, 1);
    assert.equal(written.actions[0].id, 'snap_card');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('db.json 损坏但快照可用 → 从快照救回，而不是直接清空', async () => {
  const dir = makeTempDataDir();
  fs.writeFileSync(path.join(dir, 'db.json'), '{"users": [oops', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'db.snapshot.json'),
    JSON.stringify({
      version: 1,
      meta: { instanceId: 'inst_rescued', createdAt: '2026-04-01T00:00:00.000Z', bootedAt: '2026-04-01T00:00:00.000Z' },
      users: [{ id: 'u_r', username: 'rescued_user', salt: 'aa', hash: 'bb', createdAt: '2026-04-01T00:00:00.000Z' }],
      tokens: {},
      actions: [],
      threads: {},
      reports: [],
      credit: {},
    }),
    'utf8',
  );

  const srv = await startServer(dir);
  try {
    const health = await api(srv.baseUrl, 'GET', '/api/health');
    assert.equal(health.json.data.users, 1);
    assert.equal(health.json.data.instanceId, 'inst_rescued');
    assert.ok(
      fs.readdirSync(dir).some((name) => name.startsWith('db.json.corrupt-')),
      '坏文件仍要留备份',
    );
    const written = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(written.users.length, 1);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('限流：同一 IP 连续登录超过阈值返回 429 RATE_LIMITED', async () => {
  const dir = makeTempDataDir();
  const srv = await startServer(dir, { RATE_LIMIT_MAX: '2' });
  try {
    const body = { username: 'nobody_here', password: 'wrong-pass' };
    const first = await api(srv.baseUrl, 'POST', '/api/auth/login', { body });
    const second = await api(srv.baseUrl, 'POST', '/api/auth/login', { body });
    assert.equal(first.status, 401);
    assert.equal(second.status, 401);

    const third = await api(srv.baseUrl, 'POST', '/api/auth/login', { body });
    assert.equal(third.status, 429);
    assert.equal(third.json.error.code, 'RATE_LIMITED');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('限流：同一手机号发码超过阈值返回 429 RATE_LIMITED', async () => {
  const dir = makeTempDataDir();
  const srv = await startServer(dir, { RATE_LIMIT_PHONE_CODE_MAX: '1' });
  try {
    const body = { phone: '13911112222' };
    const first = await api(srv.baseUrl, 'POST', '/api/auth/phone/code', { body });
    assert.equal(first.status, 201);

    const second = await api(srv.baseUrl, 'POST', '/api/auth/phone/code', { body });
    assert.equal(second.status, 429);
    assert.equal(second.json.error.code, 'RATE_LIMITED');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('历史明文 token 启动时自动迁移为 SHA-256，旧会话仍可用', async () => {
  const dir = makeTempDataDir();
  const legacyToken = 'a'.repeat(64);
  const userId = 'u_legacy';
  fs.writeFileSync(
    path.join(dir, 'db.json'),
    JSON.stringify({
      version: 1,
      meta: { instanceId: 'inst_legacy', createdAt: '2026-12-01T00:00:00.000Z', bootedAt: '2026-12-01T00:00:00.000Z' },
      users: [
        { id: userId, username: 'legacy_user', nickname: '老用户', channel: 'password', salt: 'aa', hash: 'bb', createdAt: '2026-12-01T00:00:00.000Z' },
      ],
      tokens: {
        [legacyToken]: { userId, createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z' },
      },
      actions: [],
      threads: {},
      reports: [],
      credit: {},
    }),
    'utf8',
  );

  const srv = await startServer(dir);
  try {
    const me = await api(srv.baseUrl, 'GET', '/api/auth/me', { token: legacyToken });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.user.id, userId);

    const raw = fs.readFileSync(path.join(dir, 'db.json'), 'utf8');
    assert.equal(raw.includes(legacyToken), false, '迁移后明文 token 不得残留');
    const db = JSON.parse(raw);
    assert.equal(db.meta.tokensHashed, true);
    assert.equal(Object.keys(db.tokens).length, 1);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AI 一句话成卡：未配置模型时明确返回 unavailable，文本非法返回 400', async () => {
  const invalid = await api(server.baseUrl, 'POST', '/api/ai/parse-action', { body: { text: '' } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.code, 'INVALID_TEXT');

  const res = await api(server.baseUrl, 'POST', '/api/ai/parse-action', {
    body: { text: '明天下午三点去图书馆自习' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.source, 'unavailable');
  assert.equal(res.json.data.reason, 'NOT_CONFIGURED');
});

test('AI 一句话成卡：模型成功返回结构化草稿，模型异常时明确回退', async () => {
  // 本地假模型：只验证 OpenAI 兼容协议与字段清洗，不访问任何真实外部服务
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url !== '/chat/completions') {
        res.writeHead(404);
        res.end('{}');
        return;
      }
      if (req.headers.authorization !== 'Bearer test-ai-key') {
        res.writeHead(401);
        res.end('{}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              title: '图书馆一起自习',
              description: '明天下午三点，图书馆三楼，安静自习两小时，欢迎同路。',
              category: '学习成长',
              date: '2099-01-02',
              time: '15:00',
              total: 3,
              location: '图书馆三楼',
            }),
          },
        }],
      }));
    });
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const fakeBase = `http://127.0.0.1:${fake.address().port}`;

  const dir = makeTempDataDir();
  const srv = await startServer(dir, { AI_API_KEY: 'test-ai-key', AI_BASE_URL: fakeBase, AI_MODEL: 'fake-model' });
  try {
    const res = await api(srv.baseUrl, 'POST', '/api/ai/parse-action', {
      body: { text: '明天下午三点去图书馆自习，三个人' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.source, 'ai');
    assert.equal(res.json.data.model, 'fake-model');
    const draft = res.json.data.draft;
    assert.equal(draft.category, '学习成长');
    assert.equal(draft.mode, '一起学');
    assert.equal(draft.time, '15:00');
    assert.equal(draft.total, 3);
    assert.equal(draft.location, '图书馆三楼');

    // 模型服务不可用 → 回退 unavailable，绝不允许把结果标成 AI
    fake.closeAllConnections();
    await new Promise((resolve) => fake.close(resolve));
    const failed = await api(srv.baseUrl, 'POST', '/api/ai/parse-action', {
      body: { text: '明天下午三点去图书馆自习，三个人' },
    });
    assert.equal(failed.status, 200);
    assert.equal(failed.json.data.source, 'unavailable');
    assert.equal(failed.json.data.reason, 'MODEL_FAILED');
  } finally {
    await srv.stop();
    if (fake.listening) {
      fake.closeAllConnections();
      await new Promise((resolve) => fake.close(resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AI 推荐理由与发布补全：只解释不排序、字段白名单、未配置回退', async () => {
  // 未配置模型：两个能力都必须明确 unavailable，不能假装成功
  const noKeyReason = await api(server.baseUrl, 'POST', '/api/ai/recommend-reasons', {
    body: { candidates: [{ id: 'a1', title: '一起去事务中心' }] },
  });
  assert.equal(noKeyReason.json.data.source, 'unavailable');
  assert.equal(noKeyReason.json.data.reason, 'NOT_CONFIGURED');
  const noKeyEnrich = await api(server.baseUrl, 'POST', '/api/ai/enrich-action', {
    body: { title: '一起去事务中心' },
  });
  assert.equal(noKeyEnrich.json.data.source, 'unavailable');

  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body || '{}');
      const prompt = payload?.messages?.[0]?.content || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (prompt.includes('推荐解释助手')) {
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                reasons: [
                  { id: 'a1', reason: '你们都要去事务中心，时间接近，路线同向，值得现在加入。' },
                  // 模型编造的候选外 id 必须被丢弃
                  { id: 'ghost', reason: '这张卡不存在。' },
                ],
              }),
            },
          }],
        }));
        return;
      }
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              steps: ['在集合点核对人员与材料', '一起前往事务中心办理', '结束后互报平安并留一句战报'],
              checklist: ['校园卡与相关材料', '夜间结伴并注意照明'],
            }),
          },
        }],
      }));
    });
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const fakeBase = `http://127.0.0.1:${fake.address().port}`;

  const dir = makeTempDataDir();
  const srv = await startServer(dir, { AI_API_KEY: 'test-ai-key', AI_BASE_URL: fakeBase, AI_MODEL: 'fake-model' });
  try {
    const reasons = await api(srv.baseUrl, 'POST', '/api/ai/recommend-reasons', {
      body: {
        intent: '准备去事务中心办材料',
        candidates: [
          { id: 'a1', title: '一起去事务中心', category: '办事同行', date: '2026-12-21', time: '14:30', location: '事务中心', current: 1, total: 3, score: 80 },
        ],
      },
    });
    assert.equal(reasons.status, 200);
    assert.equal(reasons.json.data.source, 'ai');
    assert.match(reasons.json.data.reasons.a1, /事务中心/);
    assert.equal(reasons.json.data.reasons.ghost, undefined);

    const emptyCandidates = await api(srv.baseUrl, 'POST', '/api/ai/recommend-reasons', { body: { candidates: [] } });
    assert.equal(emptyCandidates.status, 400);
    assert.equal(emptyCandidates.json.error.code, 'INVALID_CANDIDATES');

    const enrich = await api(srv.baseUrl, 'POST', '/api/ai/enrich-action', {
      body: { title: '一起去事务中心', category: '办事同行', description: '一起咨询材料', location: '事务中心', date: '2026-12-21', time: '14:30' },
    });
    assert.equal(enrich.status, 200);
    assert.equal(enrich.json.data.source, 'ai');
    assert.equal(enrich.json.data.draft.steps.length, 3);
    assert.equal(enrich.json.data.draft.checklist.length, 2);

    const badEnrich = await api(srv.baseUrl, 'POST', '/api/ai/enrich-action', { body: { title: '' } });
    assert.equal(badEnrich.status, 400);
  } finally {
    await srv.stop();
    if (fake.listening) {
      fake.closeAllConnections();
      await new Promise((resolve) => fake.close(resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AI 一句话找卡：未配置模型返回 unavailable + 本地匹配，文本非法返回 400', async () => {
  const invalid = await api(server.baseUrl, 'POST', '/api/ai/match', { body: { text: '' } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.code, 'INVALID_TEXT');

  const res = await api(server.baseUrl, 'POST', '/api/ai/match', {
    body: { text: '想找人一起自习' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.source, 'unavailable');
  assert.equal(res.json.data.reason, 'NOT_CONFIGURED');
  assert.ok(Array.isArray(res.json.data.matches), '回退时也要返回 matches 数组');
  // 未配置模型时不能带 model 字段，避免前端误标为 AI
  assert.equal(res.json.data.model, undefined);
});

test('AI 一句话找卡：规则先筛资格、只发脱敏候选，AI 只选卡写理由且丢弃编造 id', async () => {
  // 本地假模型：记录收到的候选集，按候选返回含编造 id 的结果
  const fakeRequests = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body || '{}');
      fakeRequests.push(payload);
      const userContent = JSON.parse(payload?.messages?.[1]?.content || '{}');
      const candidates = userContent.candidates || [];
      const study = candidates.find((item) => item.id === 'match_study');
      const sports = candidates.find((item) => item.id === 'match_sports');
      const matches = [];
      if (userContent.need === '想找人一起图书馆自习') {
        matches.push(
          { id: 'match_own', reason: '（编造/越权）这是查看者自己发布的卡，不应出现在候选里。' },
          { id: 'match_expired', reason: '（编造/越权）这是已经结束的卡，不应出现在候选里。' },
          { id: 'ghost_card', reason: '（编造）这张卡根本不存在，应被丢弃。' },
        );
      }
      if (study) matches.push({ id: study.id, reason: '你要去图书馆自习，这张卡正好是同路线自习，时间也合适。' });
      if (sports) matches.push({ id: sports.id, reason: '这张卡是操场夜跑，和自习需求无关但用于验证数量上限。' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ matches }) } }] }));
    });
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const fakeBase = `http://127.0.0.1:${fake.address().port}`;

  const dir = makeTempDataDir();
  const srv = await startServer(dir, {
    AI_API_KEY: 'test-ai-key',
    AI_BASE_URL: fakeBase,
    AI_MODEL: 'fake-model',
    RATE_LIMIT_MAX: '100000',
  });
  try {
    const host = await api(srv.baseUrl, 'POST', '/api/auth/register', { body: { username: 'match_host', password: 'pass123456' } });
    assert.equal(host.status, 201);
    const viewer = await api(srv.baseUrl, 'POST', '/api/auth/register', { body: { username: 'match_viewer', password: 'pass123456' } });
    assert.equal(viewer.status, 201);
    const hostToken = host.json.data.token;
    const viewerToken = viewer.json.data.token;

    const soon = stamp(2 * HOUR_MS);
    const later = stamp(30 * HOUR_MS);
    const past = stamp(-2 * HOUR_MS);
    const publish = async (token, overrides) => {
      const created = await api(srv.baseUrl, 'POST', '/api/actions', {
        token,
        body: { action: makeAction({ locationPoint: undefined, host: undefined, ...overrides }) },
      });
      assert.equal(created.status, 201, `建卡失败：${created.text}`);
    };

    await publish(hostToken, {
      id: 'match_study', title: '图书馆一起自习', description: '晚上图书馆三楼安静自习两小时', category: '学习成长',
      date: soon.date, time: soon.time, location: '图书馆三楼', mode: '一起学', tags: ['自习', '图书馆'], current: 1, total: 3,
    });
    await publish(hostToken, {
      id: 'match_sports', title: '操场夜跑五公里', description: '操场慢跑五公里，配速随意', category: '运动游戏',
      date: later.date, time: later.time, location: '东操场', mode: '一起动', tags: ['夜跑', '操场'], current: 1, total: 4,
    });
    // 以下都不该进入候选：已结束 / 已满员 / 查看者自己发布 / 信用门槛 95 / 新手档接不了的 50 元跑腿
    await publish(hostToken, {
      id: 'match_expired', title: '图书馆自习（已结束）', description: '昨天的自习局', category: '学习成长',
      date: past.date, time: past.time, location: '图书馆', current: 1, total: 3,
    });
    await publish(hostToken, {
      id: 'match_full', title: '图书馆自习（已满员）', description: '人已经满了', category: '学习成长',
      date: soon.date, time: soon.time, location: '图书馆', current: 3, total: 3,
    });
    await publish(viewerToken, {
      id: 'match_own', title: '我自己发的图书馆自习', description: '查看者自己发布的卡', category: '学习成长',
      date: soon.date, time: soon.time, location: '图书馆', current: 1, total: 3,
    });
    await publish(hostToken, {
      id: 'match_mincredit', title: '图书馆高阶自习', description: '要求信用 95', category: '学习成长',
      date: soon.date, time: soon.time, location: '图书馆', minCredit: 95, current: 1, total: 3,
    });
    await publish(hostToken, {
      id: 'match_errand', title: '帮我取快递送到宿舍', description: '跑腿代取快递', category: '跑腿互助',
      date: soon.date, time: soon.time, location: '菜鸟驿站', delivery: { dropName: '3 号宿舍楼', reward: '50元' }, current: 1, total: 2,
    });

    const first = await api(srv.baseUrl, 'POST', '/api/ai/match', {
      token: viewerToken,
      body: { text: '想找人一起图书馆自习' },
    });
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.data.source, 'ai');
    assert.equal(first.json.data.model, 'fake-model');
    const ids = first.json.data.matches.map((item) => item.id);
    assert.deepEqual(ids, ['match_study', 'match_sports'], '只保留候选内的卡，且按规则预排序输出');
    assert.ok(first.json.data.matches.length <= 3);
    assert.equal(ids.includes('ghost_card'), false, '编造的 id 必须被丢弃');
    assert.equal(ids.includes('match_own'), false, '自己的卡不能推荐给自己');
    assert.equal(ids.includes('match_expired'), false);
    assert.match(first.json.data.matches[0].reason, /图书馆自习/);
    assert.equal(first.json.data.matches[0].title, '图书馆一起自习');

    // 发给模型的候选必须已过规则筛选，且不含手机号/令牌/参与者等敏感字段
    const sent = JSON.parse(fakeRequests[0].messages[1].content);
    const sentIds = sent.candidates.map((item) => item.id);
    assert.deepEqual(sentIds.sort(), ['match_sports', 'match_study']);
    for (const forbidden of ['ownerId', 'ownerName', 'participants', 'token', 'phone']) {
      assert.equal(JSON.stringify(sent).includes(forbidden), false, `候选不应包含字段 ${forbidden}`);
    }

    // 相同请求走 10 分钟缓存，不重复计费
    const before = fakeRequests.length;
    const again = await api(srv.baseUrl, 'POST', '/api/ai/match', {
      token: viewerToken,
      body: { text: '想找人一起图书馆自习' },
    });
    assert.equal(again.status, 200);
    assert.deepEqual(again.json.data.matches.map((item) => item.id), ids);
    assert.equal(fakeRequests.length, before, '相同请求应命中缓存');

    // 访客不带 token：不再按「自己发布」排除，查看者自己那张卡会进入候选
    const visitor = await api(srv.baseUrl, 'POST', '/api/ai/match', {
      body: { text: '有没有人一起复习' },
    });
    assert.equal(visitor.status, 200, visitor.text);
    const visitorSent = JSON.parse(fakeRequests[fakeRequests.length - 1].messages[1].content);
    assert.ok(visitorSent.candidates.some((item) => item.id === 'match_own'), '访客视角不排除任何人的卡');
    assert.equal(visitorSent.candidates.some((item) => item.id === 'match_mincredit'), false, '访客按 60 分基线筛信用门槛');

    // 模型服务不可用 → 如实回退本地关键词+分类匹配，不冒充 AI
    fake.closeAllConnections();
    await new Promise((resolve) => fake.close(resolve));
    const fallback = await api(srv.baseUrl, 'POST', '/api/ai/match', {
      token: viewerToken,
      body: { text: '想找人去操场夜跑' },
    });
    assert.equal(fallback.status, 200, fallback.text);
    assert.equal(fallback.json.data.source, 'unavailable');
    assert.equal(fallback.json.data.reason, 'MODEL_FAILED');
    assert.equal(fallback.json.data.model, undefined);
    assert.deepEqual(fallback.json.data.matches.map((item) => item.id), ['match_sports']);
    assert.match(fallback.json.data.matches[0].reason, /操场|夜跑/);
  } finally {
    await srv.stop();
    if (fake.listening) {
      fake.closeAllConnections();
      await new Promise((resolve) => fake.close(resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('防刷上限走真实回执链路：同搭档第 3 次不计完成分，当日 +9 用满后不再加分', async () => {
  const host = await registerUser('cap_host');
  const guest = await registerUser('cap_guest');

  // 开始时间放在未来，参与者回执必然落在「开始后 2 小时内」→ 每次都符合按时条件
  const start = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  const time = `${pad(start.getHours())}:${pad(start.getMinutes())}`;

  async function completeOnce(index) {
    const id = `act_cap_${index}`;
    const created = await api(server.baseUrl, 'POST', '/api/actions', {
      token: host.token,
      body: { action: makeAction({ id, date, time, total: 2 }) },
    });
    assert.equal(created.status, 201);
    const joined = await api(server.baseUrl, 'POST', `/api/actions/${id}/join`, { token: guest.token, body: {} });
    assert.equal(joined.status, 200);
    await api(server.baseUrl, 'POST', `/api/actions/${id}/receipts`, {
      token: guest.token,
      body: { receipt: { outcome: 'done', attendees: 2 } },
    });
    return api(server.baseUrl, 'POST', `/api/actions/${id}/receipts`, {
      token: host.token,
      body: { receipt: { outcome: 'done', attendees: 2 } },
    });
  }

  const first = await completeOnce(1);
  assert.deepEqual(first.json.data.creditEvents.map((event) => event.type), ['complete', 'on-time']);
  assert.equal((await api(server.baseUrl, 'GET', '/api/me/credit', { token: host.token })).json.data.score, 64);

  const second = await completeOnce(2);
  assert.deepEqual(second.json.data.creditEvents.map((event) => event.type), ['complete', 'on-time']);
  // 60 + (3+1) + (3+1) = 68，当日已用 8 分
  assert.equal((await api(server.baseUrl, 'GET', '/api/me/credit', { token: host.token })).json.data.score, 68);

  // 第 3 次：同一搭档 7 天内已计满 2 次完成分 → 只剩按时 +1（当日额度 8+1=9 正好用满）
  const third = await completeOnce(3);
  assert.deepEqual(third.json.data.creditEvents.map((event) => event.type), ['on-time']);
  assert.equal((await api(server.baseUrl, 'GET', '/api/me/credit', { token: host.token })).json.data.score, 69);

  // 第 4 次：完成分受搭档上限、按时分受每日上限，两条都记不上
  const fourth = await completeOnce(4);
  assert.deepEqual(fourth.json.data.creditEvents, []);
  assert.equal((await api(server.baseUrl, 'GET', '/api/me/credit', { token: host.token })).json.data.score, 69);

  const hostCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: host.token });
  const guestCredit = await api(server.baseUrl, 'GET', '/api/me/credit', { token: guest.token });
  const pairCompletes = hostCredit.json.data.events.filter(
    (event) => event.type === 'complete' && event.counterpartId === guest.user.id,
  ).length;
  assert.equal(pairCompletes, 2, '同一搭档 7 天内最多 2 次完成加分');
  assert.equal(guestCredit.json.data.score, 69, '参与者受同一套上限约束');
  const positives = hostCredit.json.data.events.filter((event) => event.delta > 0);
  assert.equal(positives.reduce((sum, event) => sum + event.delta, 0), 9, '当日正向加分合计不超过 +9');
});

test('信用扣分申诉：自助提交与去重、审计侧批准撤销 / 驳回不改分', async () => {
  const dir = makeTempDataDir();
  const key = 'test-appeal-key';
  const srv = await startServer(dir, { EXPORT_KEY: key, RATE_LIMIT_MAX: '100000' });
  const call = (method, pathname, options) => api(srv.baseUrl, method, pathname, options);
  try {
    const mine = await call('POST', '/api/auth/register', { body: { username: 'appeal_user', password: 'pass123456' } });
    const token = mine.json.data.token;
    const myId = mine.json.data.user.id;
    const stranger = await call('POST', '/api/auth/register', { body: { username: 'appeal_other', password: 'pass123456' } });

    // 造一条爽约扣分：60 → 40
    const ev = await call('POST', '/api/me/credit', { token, body: { actionId: 'act_appeal', type: 'no-show' } });
    assert.equal(ev.status, 201);
    const eventId = ev.json.data.event.id;
    assert.equal((await call('GET', '/api/me/credit', { token })).json.data.score, 40);

    // 两个接口都要登录
    assert.equal((await call('POST', '/api/appeals', { body: { eventId, reason: 'x' } })).status, 401);
    assert.equal((await call('GET', '/api/me/appeals')).status, 401);

    // 理由不能为空：没有说明的申诉无法处理
    const blank = await call('POST', '/api/appeals', { token, body: { eventId, reason: '   ' } });
    assert.equal(blank.status, 400);
    assert.equal(blank.json.error.code, 'INVALID_REASON');

    // 不能替别人申诉：对方名下没有这条事件
    const notMine = await call('POST', '/api/appeals', {
      token: stranger.json.data.token,
      body: { eventId, reason: '替他申诉' },
    });
    assert.equal(notMine.status, 404);
    assert.equal(notMine.json.error.code, 'EVENT_NOT_FOUND');

    const missing = await call('POST', '/api/appeals', { token, body: { eventId: 'c_nope', reason: 'x' } });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error.code, 'EVENT_NOT_FOUND');

    // 正常提交
    const created = await call('POST', '/api/appeals', {
      token,
      body: { eventId, reason: '当天临时被导师叫走，已提前在线程里说明' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.data.appeal.status, 'pending');
    assert.equal(created.json.data.appeal.eventId, eventId);
    assert.equal(created.json.data.appeal.delta, -20);
    assert.equal(created.json.data.appeal.type, 'no-show');
    assert.ok(created.json.data.note.includes('不会自动通过'), '要如实说明没有自动通过');
    const appealId = created.json.data.appeal.id;

    // 同一条扣分只受理一次
    const dup = await call('POST', '/api/appeals', { token, body: { eventId, reason: '再申诉一次' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'ALREADY_APPEALED');

    // 只能看到自己的申诉
    const list = await call('GET', '/api/me/appeals', { token });
    assert.equal(list.status, 200);
    assert.equal(list.json.data.appeals.length, 1);
    assert.equal((await call('GET', '/api/me/appeals', { token: stranger.json.data.token })).json.data.appeals.length, 0);

    // 审计入口没有正确 key 进不去（本实例已配 EXPORT_KEY，所以缺 key 与错 key 都是 FORBIDDEN；
    // 完全没配 EXPORT_KEY 时的 EXPORT_DISABLED 由后面那条用例覆盖）
    assert.equal((await call('GET', '/api/admin/appeals')).json.error.code, 'FORBIDDEN');
    assert.equal((await call('GET', '/api/admin/appeals', { headers: { 'x-export-key': 'nope' } })).json.error.code, 'FORBIDDEN');

    const queued = await call('GET', '/api/admin/appeals', { headers: { 'x-export-key': key } });
    assert.equal(queued.json.data.pending, 1);
    assert.equal(queued.json.data.appeals[0].id, appealId);
    assert.equal((await call('GET', '/api/admin/appeals?status=rejected', { headers: { 'x-export-key': key } })).json.data.appeals.length, 0);

    const badStatus = await call('GET', '/api/admin/appeals?status=nope', { headers: { 'x-export-key': key } });
    assert.equal(badStatus.status, 400);
    assert.equal(badStatus.json.error.code, 'INVALID_STATUS');

    const noAppeal = await call('POST', '/api/admin/appeals/ap_nope/resolve', {
      headers: { 'x-export-key': key },
      body: { approve: true },
    });
    assert.equal(noAppeal.status, 404);
    assert.equal(noAppeal.json.error.code, 'APPEAL_NOT_FOUND');

    // 批准 → 连带撤销扣分，分数回到 60，事件留档不删
    const approved = await call('POST', `/api/admin/appeals/${appealId}/resolve`, {
      headers: { 'x-export-key': key },
      body: { approve: true, resolution: '情况属实，撤销扣分' },
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.json.data.appeal.status, 'approved');
    assert.equal(approved.json.data.appeal.resolution, '情况属实，撤销扣分');
    assert.ok(approved.json.data.appeal.resolvedAt);
    assert.equal(approved.json.data.score, 60);
    const afterApprove = await call('GET', '/api/me/credit', { token });
    assert.equal(afterApprove.json.data.score, 60);
    assert.ok(afterApprove.json.data.events[0].reversedAt, '事件仍在，只是标记撤销');

    // 已结案不能重复处理
    const twice = await call('POST', `/api/admin/appeals/${appealId}/resolve`, {
      headers: { 'x-export-key': key },
      body: { approve: false },
    });
    assert.equal(twice.status, 409);
    assert.equal(twice.json.error.code, 'ALREADY_RESOLVED');

    // 已撤销的扣分不能再申诉
    const reversedAppeal = await call('POST', '/api/appeals', { token, body: { eventId, reason: '还想再说一次' } });
    assert.equal(reversedAppeal.status, 409);
    assert.equal(reversedAppeal.json.error.code, 'ALREADY_REVERSED');

    // 驳回：分数不变，状态 rejected，同一条不再重复受理
    const ev2 = await call('POST', '/api/me/credit', { token, body: { actionId: 'act_appeal2', type: 'late-cancel' } });
    const second = await call('POST', '/api/appeals', {
      token,
      body: { eventId: ev2.json.data.event.id, reason: '我觉得不该扣' },
    });
    assert.equal(second.status, 201);

    const rejected = await call('POST', `/api/admin/appeals/${second.json.data.appeal.id}/resolve`, {
      headers: { 'x-export-key': key },
      body: { approve: false, resolution: '对方回执与线程记录一致，申诉不成立' },
    });
    assert.equal(rejected.json.data.appeal.status, 'rejected');
    assert.equal(rejected.json.data.appeal.resolution, '对方回执与线程记录一致，申诉不成立');
    assert.equal(rejected.json.data.score, null, '驳回不改分');
    assert.equal((await call('GET', '/api/me/credit', { token })).json.data.score, 50, '60 − 10');

    const dupRejected = await call('POST', '/api/appeals', {
      token,
      body: { eventId: ev2.json.data.event.id, reason: '再来一次' },
    });
    assert.equal(dupRejected.status, 409);
    assert.equal(dupRejected.json.error.code, 'ALREADY_APPEALED');

    // 导出带上诉申，恢复按 id 幂等（不会重复开单）
    const exported = await call('GET', '/api/export', { headers: { 'x-export-key': key } });
    assert.equal(exported.json.data.appeals.length, 2);
    const restored = await call('POST', '/api/restore', {
      headers: { 'x-export-key': key },
      body: { appeals: exported.json.data.appeals },
    });
    assert.equal(restored.json.data.restored.appeals, 0);
    assert.equal(restored.json.data.skippedDetail.appeals, 2);
    // 导出里不含口令与 token
    assert.equal(Object.hasOwn(exported.json.data, 'users'), false);
    assert.equal(Object.hasOwn(exported.json.data, 'tokens'), false);

    // 加分事件不需要申诉：用恢复接口注入一条 complete 再试
    await call('POST', '/api/restore', {
      headers: { 'x-export-key': key },
      body: {
        creditEvents: [{
          id: 'ce_positive',
          userId: myId,
          actionId: 'act_appeal',
          type: 'complete',
          createdAt: new Date().toISOString(),
        }],
      },
    });
    const positive = await call('POST', '/api/appeals', { token, body: { eventId: 'ce_positive', reason: '想撤掉加分' } });
    assert.equal(positive.status, 400);
    assert.equal(positive.json.error.code, 'NOT_APPEALABLE');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('申诉接口对未启用 EXPORT_KEY 的实例仍然可用（提交与查看是用户级能力）', async () => {
  const user = await registerUser('appeal_nokey');
  const ev = await api(server.baseUrl, 'POST', '/api/me/credit', {
    token: user.token,
    body: { actionId: 'act_appeal_nokey', type: 'late-cancel' },
  });
  const created = await api(server.baseUrl, 'POST', '/api/appeals', {
    token: user.token,
    body: { eventId: ev.json.data.event.id, reason: '临时被叫走' },
  });
  assert.equal(created.status, 201);

  // 主测试实例没配 EXPORT_KEY：能提交、能查看，但没人能结案
  assert.equal((await api(server.baseUrl, 'GET', '/api/me/appeals', { token: user.token })).json.data.appeals.length, 1);
  const resolve = await api(server.baseUrl, 'POST', `/api/admin/appeals/${created.json.data.appeal.id}/resolve`, {
    body: { approve: true },
  });
  assert.equal(resolve.status, 403);
  assert.equal(resolve.json.error.code, 'EXPORT_DISABLED');
});
