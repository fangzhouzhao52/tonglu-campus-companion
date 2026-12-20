/**
 * Web Push 单测：VAPID 生成/持久化、aes128gcm 加密往返（含独立解密实现）、
 * 到点扫描只发一次、410 自动清理、以及 /api/push/* 三个路由的真实 HTTP 行为。
 *
 * 运行：npm run server:test（等价 node --test server/test）
 *
 * 说明：这里不连真实推送服务（FCM/Mozilla 等），出站请求全部注入假 send，
 * 所以本文件在任何网络环境下都能跑通；真实投递能力由部署环境决定。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.join(HERE, '..', 'index.js');

/** store.js 在模块加载时解析 DATA_DIR，所以必须先设环境变量再动态 import */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-push-'));
process.env.DATA_DIR = dataDir;

const webpush = await import('../webpush.js');
const vapid = await import('../vapid.js');
const push = await import('../push.js');
const store = await import('../store.js');

const { encryptNotification, encodeBase64Url, decodeBase64Url } = webpush;

/* ---------------- 测试用的「浏览器侧」订阅 ---------------- */

/** 模拟浏览器生成的一对订阅密钥：ua 的 ECDH 密钥 + 16 字节 auth secret */
function makeSubscriber(endpoint = 'https://push.example.test/send/v1') {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = crypto.randomBytes(16);
  return {
    ecdh,
    authSecret,
    subscription: {
      endpoint,
      keys: {
        p256dh: encodeBase64Url(ecdh.getPublicKey()),
        auth: encodeBase64Url(authSecret),
      },
    },
  };
}

/* ---------------- 仅测试用的独立解密实现 ---------------- */

/** RFC 5869 的 HKDF-Expand：只用 HMAC，和被测实现的 hkdfSync 完全不是同一条代码路径 */
function hkdfExpand(prk, info, length) {
  const block = crypto.createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest();
  return block.subarray(0, length);
}

/**
 * 解密一条 aes128gcm 记录（RFC 8188 + RFC 8291）。
 * 同时充当「加密端头字段是否组装正确」的校验：salt/rs/idlen/keyid 都从报文里读回来用。
 */
function decryptNotification(body, { ecdh, authSecret }) {
  const salt = body.subarray(0, 16);
  const recordSize = body.readUInt32BE(16);
  const idlen = body.readUInt8(20);
  const serverPublicKey = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);

  const local = crypto.createECDH('prime256v1');
  local.setPrivateKey(ecdh.getPrivateKey());
  const ecdhSecret = local.computeSecret(serverPublicKey);

  const prk = crypto.createHmac('sha256', authSecret).update(ecdhSecret).digest();
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), serverPublicKey]);
  const ikm = hkdfExpand(prk, keyInfo, 32);
  const prk2 = crypto.createHmac('sha256', salt).update(ikm).digest();
  const cek = hkdfExpand(prk2, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdfExpand(prk2, Buffer.from('Content-Encoding: nonce\0'), 12);

  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const record = Buffer.concat([
    decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
    decipher.final(),
  ]);

  return {
    recordSize,
    idlen,
    salt,
    serverPublicKey,
    delimiter: record[record.length - 1],
    plaintext: record.subarray(0, record.length - 1),
  };
}

/* ---------------- HTTP 辅助（子进程起真服务） ---------------- */

function startServer(dir, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PORT: '0', DATA_DIR: dir, ...extraEnv };
    if (!Object.hasOwn(extraEnv, 'EXPORT_KEY')) env.EXPORT_KEY = '';
    const child = spawn(process.execPath, [SERVER_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] });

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
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let payload;
  if (options.body !== undefined) {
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
  return { status: res.status, json, text };
}

before(() => {
  store.init();
});

after(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/* ================= VAPID ================= */

test('VAPID：首次启动生成 65/32 字节密钥并原子写入 vapid.json', () => {
  vapid.resetVapid();
  fs.rmSync(vapid.VAPID_FILE, { force: true });

  const keys = vapid.loadVapid();
  assert.equal(keys.source, 'generated');

  const publicBytes = decodeBase64Url(keys.publicKey);
  const privateBytes = decodeBase64Url(keys.privateKey);
  assert.equal(publicBytes.length, 65, 'publicKey 应是未压缩点 0x04||X||Y');
  assert.equal(publicBytes[0], 0x04);
  assert.equal(privateBytes.length, 32);

  const file = path.join(dataDir, 'vapid.json');
  assert.ok(fs.existsSync(file), 'vapid.json 应已生成');
  const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(payload.publicKey, keys.publicKey);
  assert.equal(payload.privateKey, keys.privateKey);
  assert.equal(typeof payload.createdAt, 'string');

  // 私钥推出来的公钥必须和存的公钥一致
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(privateBytes);
  assert.ok(ecdh.getPublicKey().equals(publicBytes));

  // 同一个进程内重复读取沿用缓存，不重新生成
  assert.equal(vapid.loadVapid().publicKey, keys.publicKey);
});

test('VAPID：进程重启后沿用 vapid.json 里的密钥（订阅不会因为重启失效）', () => {
  vapid.resetVapid();
  const first = vapid.loadVapid();
  vapid.resetVapid();
  const second = vapid.loadVapid();
  assert.equal(second.source, 'file');
  assert.equal(second.publicKey, first.publicKey);
  assert.equal(second.privateKey, first.privateKey);
});

test('VAPID：环境变量覆盖文件里的密钥；只给一半时忽略并回落', () => {
  vapid.resetVapid();
  const fileKeys = vapid.loadVapid();

  const replacement = vapid.generateVapidKeys();
  process.env.VAPID_PUBLIC_KEY = replacement.publicKey;
  process.env.VAPID_PRIVATE_KEY = replacement.privateKey;
  try {
    vapid.resetVapid();
    const fromEnv = vapid.loadVapid();
    assert.equal(fromEnv.source, 'env');
    assert.equal(fromEnv.publicKey, replacement.publicKey);
    assert.notEqual(fromEnv.publicKey, fileKeys.publicKey);

    // 只配置一半 → 视为不合法，回落到文件
    delete process.env.VAPID_PRIVATE_KEY;
    vapid.resetVapid();
    const half = vapid.loadVapid();
    assert.equal(half.source, 'file');
    assert.equal(half.publicKey, fileKeys.publicKey);
  } finally {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    vapid.resetVapid();
  }
});

test('VAPID：vapid.json 被删除后重新生成一对新密钥（旧订阅需要重新订阅）', () => {
  vapid.resetVapid();
  const before = vapid.loadVapid();
  fs.rmSync(vapid.VAPID_FILE, { force: true });
  vapid.resetVapid();
  const afterKeys = vapid.loadVapid();
  assert.equal(afterKeys.source, 'generated');
  assert.notEqual(afterKeys.publicKey, before.publicKey);
  assert.ok(fs.existsSync(vapid.VAPID_FILE), '新密钥应重新落盘');
});

test('VAPID JWT：ES256（ieee-p1363）签名可被公钥验证，claims 含 aud/exp/sub', () => {
  const keys = vapid.loadVapid();
  const jwt = vapid.signVapidJwt('https://fcm.googleapis.com');
  const [header, claims, signature] = jwt.split('.');
  assert.equal(Buffer.from(signature, 'base64url').length, 64, 'ES256 签名必须是 64 字节 r||s');

  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString('utf8')), { typ: 'JWT', alg: 'ES256' });
  const parsed = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
  assert.equal(parsed.aud, 'https://fcm.googleapis.com');
  assert.equal(parsed.sub, vapid.VAPID_SUBJECT);
  const expSeconds = parsed.exp;
  assert.ok(expSeconds > Math.floor(Date.now() / 1000), 'exp 必须在未来');
  assert.ok(expSeconds <= Math.floor(Date.now() / 1000) + 24 * 3600, 'exp 不能超过 RFC 8292 的 24 小时上限');

  const publicBytes = decodeBase64Url(keys.publicKey);
  const publicKeyObject = crypto.createPublicKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: encodeBase64Url(publicBytes.subarray(1, 33)),
      y: encodeBase64Url(publicBytes.subarray(33, 65)),
    },
  });
  assert.ok(
    crypto.verify(
      'sha256',
      Buffer.from(`${header}.${claims}`, 'utf8'),
      { key: publicKeyObject, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
    '用 VAPID 公钥必须能验签通过',
  );
});

/* ================= 加密往返 ================= */

test('加密往返：报文头为 salt(16)+rs(4096)+idlen(65)+公钥，明文可被独立实现解出', () => {
  const { ecdh, authSecret, subscription } = makeSubscriber();
  const plaintext = Buffer.from(
    JSON.stringify({ title: '行动开始前 30 分钟', body: '去图书馆占座 将在 14:30 开始', url: '/?action=act_1' }),
    'utf8',
  );

  const body = encryptNotification(plaintext, subscription);
  const decrypted = decryptNotification(body, { ecdh, authSecret });

  assert.equal(decrypted.salt.length, 16);
  assert.equal(decrypted.recordSize, 4096);
  assert.equal(decrypted.idlen, 65);
  assert.equal(decrypted.serverPublicKey.length, 65);
  assert.equal(decrypted.serverPublicKey[0], 0x04);
  assert.equal(decrypted.delimiter, 0x02, '单条记录的分隔符是 0x02');
  assert.equal(decrypted.plaintext.toString('utf8'), plaintext.toString('utf8'));
  // 头长度 + 密文长度 + 16 字节 tag：确认没有多余/缺失的字节
  assert.equal(body.length, 16 + 4 + 1 + 65 + plaintext.length + 1 + 16);
});

test('加密往返：每次发送的 salt 与临时密钥都不同（同一订阅两条报文不能相同）', () => {
  const { ecdh, authSecret, subscription } = makeSubscriber();
  const first = encryptNotification(Buffer.from('same payload', 'utf8'), subscription);
  const second = encryptNotification(Buffer.from('same payload', 'utf8'), subscription);
  assert.notEqual(first.subarray(0, 16).toString('hex'), second.subarray(0, 16).toString('hex'));
  assert.notEqual(first.subarray(21, 86).toString('hex'), second.subarray(21, 86).toString('hex'));
  assert.equal(decryptNotification(first, { ecdh, authSecret }).plaintext.toString('utf8'), 'same payload');
  assert.equal(decryptNotification(second, { ecdh, authSecret }).plaintext.toString('utf8'), 'same payload');
});

test('加密往返：auth secret 不对时 GCM 校验失败（不会静默返回垃圾数据）', () => {
  const { ecdh, subscription } = makeSubscriber();
  const body = encryptNotification(Buffer.from('secret', 'utf8'), subscription);
  assert.throws(() => decryptNotification(body, { ecdh, authSecret: crypto.randomBytes(16) }));
});

test('加密往返：订阅密钥长度不对时直接报错（不会发出无法解密的报文）', () => {
  assert.throws(
    () =>
      encryptNotification(Buffer.from('x'), {
        endpoint: 'https://push.example.test/send/v1',
        keys: { p256dh: encodeBase64Url(Buffer.alloc(64, 4)), auth: encodeBase64Url(Buffer.alloc(16)) },
      }),
    /p256dh/,
  );
  assert.throws(
    () =>
      encryptNotification(Buffer.from('x'), {
        endpoint: 'https://push.example.test/send/v1',
        keys: { p256dh: encodeBase64Url(Buffer.alloc(65, 4)), auth: encodeBase64Url(Buffer.alloc(8)) },
      }),
    /auth/,
  );
});

test('crypto.subtle 不可用时加密仍然可用（只用 node:crypto 的 ECDH/HKDF/AES-GCM）', () => {
  const { ecdh, authSecret, subscription } = makeSubscriber();
  const original = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
  try {
    const body = encryptNotification(Buffer.from('no-webcrypto', 'utf8'), subscription);
    assert.equal(decryptNotification(body, { ecdh, authSecret }).plaintext.toString('utf8'), 'no-webcrypto');
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: original, configurable: true, writable: true });
  }
});

/* ================= 定时扫描 ================= */

function seedSubscription(reminders, endpoint = 'https://push.example.test/send/tick') {
  const db = store.data();
  const { subscription } = makeSubscriber(endpoint);
  db.pushSubscriptions = [
    {
      endpoint,
      keys: subscription.keys,
      reminders,
      userId: 'u_test',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];
  return db.pushSubscriptions[0];
}

const silentLogger = { warn() {}, log() {}, error() {} };

test('扫描：at 已到的提醒只发一次，未到点的不发', async () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z');
  seedSubscription([
    { actionId: 'act-due', title: '去图书馆占座', at: '2026-12-12T11:59:00.000Z' },
    { actionId: 'act-future', title: '跑步搭子', at: '2026-12-12T12:30:00.000Z' },
  ]);

  const calls = [];
  const send = async (subscription, payload) => {
    calls.push({ endpoint: subscription.endpoint, payload });
    return { status: 201 };
  };

  const first = await push.scanOnce({ now, send, logger: silentLogger });
  assert.equal(first.sent, 1);
  assert.equal(first.failed, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.title, '行动开始前 30 分钟');
  assert.match(calls[0].payload.body, /去图书馆占座/);
  assert.equal(calls[0].payload.url, '/?action=act-due');
  assert.equal(calls[0].payload.tag, 'tonglu-action-act-due');
  assert.deepEqual(Object.keys(calls[0].payload).sort(), ['body', 'tag', 'title', 'url']);

  // 再扫一轮：已发过的不再发，未到点的仍不发
  const second = await push.scanOnce({ now: now + 30_000, send, logger: silentLogger });
  assert.equal(second.sent, 0);
  assert.equal(calls.length, 1);

  // 到点后再扫：第二条发出，且只会发一次
  const third = await push.scanOnce({ now: now + 31 * 60_000, send, logger: silentLogger });
  assert.equal(third.sent, 1);
  assert.equal(calls.length, 2);
  const fourth = await push.scanOnce({ now: now + 32 * 60_000, send, logger: silentLogger });
  assert.equal(fourth.sent, 0);
  assert.equal(calls.length, 2);

  const stored = store.data().pushSubscriptions[0].reminders;
  assert.ok(stored.every((reminder) => typeof reminder.sentAt === 'string'));
});

test('扫描：HTTP 410 / 404 自动删除该订阅，且不再尝试后面的提醒', async () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z');
  seedSubscription([
    { actionId: 'act-a', title: '第一张卡', at: '2026-12-12T11:00:00.000Z' },
    { actionId: 'act-b', title: '第二张卡', at: '2026-12-12T11:30:00.000Z' },
  ]);

  let called = 0;
  const result = await push.scanOnce({
    now,
    send: async () => {
      called += 1;
      return { status: 410 };
    },
    logger: silentLogger,
  });

  assert.equal(result.removed, 1);
  assert.equal(result.sent, 0);
  assert.equal(called, 1, '同一个 endpoint 失效后应立刻停止，不再尝试第二条');
  assert.deepEqual(store.data().pushSubscriptions, []);

  // 换 404 再验证一遍
  seedSubscription([{ actionId: 'act-c', title: '第三张卡', at: '2026-12-12T11:00:00.000Z' }]);
  const notFound = await push.scanOnce({ now, send: async () => ({ status: 404 }), logger: silentLogger });
  assert.equal(notFound.removed, 1);
  assert.deepEqual(store.data().pushSubscriptions, []);
});

test('扫描：发送抛异常或返回 5xx 只记日志，不崩、不标记已发（下轮重试）', async () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z');
  seedSubscription([{ actionId: 'act-flaky', title: '会失败的卡', at: '2026-12-12T11:00:00.000Z' }]);

  const warnings = [];
  const result = await push.scanOnce({
    now,
    send: async () => {
      throw new Error('getaddrinfo ENOTFOUND push.example.test');
    },
    logger: { warn: (line) => warnings.push(String(line)) },
  });
  assert.equal(result.failed, 1);
  assert.equal(result.sent, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\[push\] 投递失败/);
  assert.equal(store.data().pushSubscriptions.length, 1, '订阅不能被误删');
  assert.equal(store.data().pushSubscriptions[0].reminders[0].sentAt, undefined);

  const retried = await push.scanOnce({ now, send: async () => ({ status: 500 }), logger: silentLogger });
  assert.equal(retried.failed, 1);
  assert.equal(store.data().pushSubscriptions[0].reminders[0].sentAt, undefined);
});

/* ================= HTTP 路由 ================= */

test('路由：GET /api/push/public-key 无需鉴权，返回与 vapid.json 一致的 65 字节公钥', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-push-api-'));
  const srv = await startServer(dir);
  try {
    const res = await api(srv.baseUrl, 'GET', '/api/push/public-key');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(typeof res.json.data.publicKey, 'string');
    assert.equal(decodeBase64Url(res.json.data.publicKey).length, 65);

    const file = JSON.parse(fs.readFileSync(path.join(dir, 'vapid.json'), 'utf8'));
    assert.equal(res.json.data.publicKey, file.publicKey, '接口返回的必须是这次启动用的那把公钥');

    // 启动日志里也应说明私钥不落响应
    assert.equal(res.text.includes(file.privateKey), false);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('路由：订阅 / 退订需要登录，未登录 401', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-push-auth-'));
  const srv = await startServer(dir);
  try {
    const { subscription } = makeSubscriber();
    const denied = await api(srv.baseUrl, 'POST', '/api/push/subscribe', {
      body: { subscription, reminders: [] },
    });
    assert.equal(denied.status, 401);
    assert.equal(denied.json.error.code, 'UNAUTHORIZED');

    const deniedUnsub = await api(srv.baseUrl, 'POST', '/api/push/unsubscribe', {
      body: { endpoint: subscription.endpoint },
    });
    assert.equal(deniedUnsub.status, 401);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('路由：订阅按 endpoint 去重、提醒整表替换、退订后从 db.json 消失', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-push-db-'));
  const srv = await startServer(dir);
  try {
    const reg = await api(srv.baseUrl, 'POST', '/api/auth/register', {
      body: { username: 'push_user', password: 'pass123456' },
    });
    assert.equal(reg.status, 201);
    const token = reg.json.data.token;

    const first = makeSubscriber('https://push.example.test/send/dedupe');
    const second = makeSubscriber('https://push.example.test/send/other');

    const created = await api(srv.baseUrl, 'POST', '/api/push/subscribe', {
      token,
      body: {
        subscription: first.subscription,
        reminders: [
          { actionId: 'act_1', title: '去图书馆占座', at: '2026-12-20T06:00:00.000Z' },
          // 字段不全的条目应被丢掉，而不是整单失败
          { actionId: '', title: '缺 id', at: '2026-12-20T06:00:00.000Z' },
          { actionId: 'act_2', title: '', at: '2026-12-20T06:00:00.000Z' },
          { actionId: 'act_3', title: '时间坏了', at: '不是时间' },
        ],
      },
    });
    assert.equal(created.status, 200);
    assert.equal(created.json.data.subscribed, true);
    assert.equal(created.json.data.reminders, 1);
    assert.deepEqual(created.json.data.payloadFields, ['title', 'body', 'url', 'tag']);

    // 同一 endpoint 再上报：仍是一条记录，提醒被整体替换
    const updated = await api(srv.baseUrl, 'POST', '/api/push/subscribe', {
      token,
      body: {
        subscription: first.subscription,
        reminders: [
          { actionId: 'act_1', title: '去图书馆占座（改）', at: '2026-12-20T07:00:00.000Z' },
          { actionId: 'act_9', title: '新加的行动', at: '2026-12-20T08:00:00.000Z' },
        ],
      },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.data.reminders, 2);

    // 另一个 endpoint 是另一条记录（同一个人两台设备）
    const other = await api(srv.baseUrl, 'POST', '/api/push/subscribe', {
      token,
      body: { subscription: second.subscription, reminders: [] },
    });
    assert.equal(other.status, 200);

    const db = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(db.pushSubscriptions.length, 2, '同 endpoint 必须去重');
    const stored = db.pushSubscriptions.find((item) => item.endpoint === first.subscription.endpoint);
    assert.equal(stored.reminders.length, 2);
    assert.deepEqual(
      stored.reminders.map((reminder) => reminder.actionId).sort(),
      ['act_1', 'act_9'],
    );
    assert.equal(stored.reminders[0].at, '2026-12-20T07:00:00.000Z', 'at 统一成 ISO 字符串');
    assert.equal(stored.userId, reg.json.data.user.id);
    assert.equal(stored.keys.p256dh, first.subscription.keys.p256dh);

    // 退订
    const removed = await api(srv.baseUrl, 'POST', '/api/push/unsubscribe', {
      token,
      body: { endpoint: first.subscription.endpoint },
    });
    assert.equal(removed.status, 200);
    assert.equal(removed.json.data.removed, true);

    const afterUnsub = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
    assert.equal(afterUnsub.pushSubscriptions.length, 1);
    assert.equal(afterUnsub.pushSubscriptions[0].endpoint, second.subscription.endpoint);

    // 再退订同一个 endpoint：幂等，不报错
    const again = await api(srv.baseUrl, 'POST', '/api/push/unsubscribe', {
      token,
      body: { endpoint: first.subscription.endpoint },
    });
    assert.equal(again.status, 200);
    assert.equal(again.json.data.removed, false);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('路由：订阅参数不合法 → 400 INVALID_SUBSCRIPTION / INVALID_ENDPOINT', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-push-bad-'));
  const srv = await startServer(dir);
  try {
    const reg = await api(srv.baseUrl, 'POST', '/api/auth/register', {
      body: { username: 'push_bad', password: 'pass123456' },
    });
    const token = reg.json.data.token;

    const cases = [
      { subscription: null, reminders: [] },
      { subscription: { endpoint: '', keys: {} }, reminders: [] },
      { subscription: { endpoint: 'not-a-url', keys: {} }, reminders: [] },
      {
        subscription: {
          endpoint: 'https://push.example.test/send/v1',
          keys: { p256dh: encodeBase64Url(Buffer.alloc(64, 1)), auth: encodeBase64Url(Buffer.alloc(16)) },
        },
        reminders: [],
      },
      {
        subscription: {
          endpoint: 'https://push.example.test/send/v1',
          keys: { p256dh: encodeBase64Url(Buffer.alloc(65, 4)), auth: 'short' },
        },
        reminders: [],
      },
    ];

    for (const body of cases) {
      const res = await api(srv.baseUrl, 'POST', '/api/push/subscribe', { token, body });
      assert.equal(res.status, 400, `应拒绝：${JSON.stringify(body)}`);
      assert.equal(res.json.error.code, 'INVALID_SUBSCRIPTION');
    }

    const missingEndpoint = await api(srv.baseUrl, 'POST', '/api/push/unsubscribe', { token, body: {} });
    assert.equal(missingEndpoint.status, 400);
    assert.equal(missingEndpoint.json.error.code, 'INVALID_ENDPOINT');
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('路由：订阅只落库，不返回任何密钥/聊天内容字段', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tonglu-push-shape-'));
  const srv = await startServer(dir);
  try {
    const reg = await api(srv.baseUrl, 'POST', '/api/auth/register', {
      body: { username: 'push_shape', password: 'pass123456' },
    });
    const token = reg.json.data.token;
    const { subscription } = makeSubscriber();

    const res = await api(srv.baseUrl, 'POST', '/api/push/subscribe', {
      token,
      body: { subscription, reminders: [{ actionId: 'act_1', title: '自习', at: '2026-12-20T06:00:00.000Z' }] },
    });
    assert.equal(res.status, 200);
    assert.equal(res.text.includes(subscription.keys.auth), false, '响应里不能回显 auth');
    assert.equal(res.text.includes(subscription.keys.p256dh), false, '响应里不能回显 p256dh');

    // 存储里也不该出现聊天字段
    const db = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
    const stored = db.pushSubscriptions[0];
    assert.deepEqual(Object.keys(stored).sort(), [
      'createdAt',
      'endpoint',
      'keys',
      'reminders',
      'updatedAt',
      'userId',
    ]);
    assert.deepEqual(Object.keys(stored.reminders[0]).sort(), ['actionId', 'at', 'title']);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
