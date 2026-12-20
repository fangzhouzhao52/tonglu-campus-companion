/**
 * VAPID 密钥（RFC 8292）——Web Push 的服务端身份，零依赖只用 node:crypto。
 *
 * 存放位置：<DATA_DIR>/vapid.json，明文 JSON，形如
 *   { "publicKey": "<base64url 65 字节>", "privateKey": "<base64url 32 字节>", "createdAt": "ISO 时间" }
 * publicKey 是 P-256 未压缩点 0x04||X||Y（65 字节），privateKey 是标量 d（32 字节）。
 * 写入用「临时文件 + rename」原子替换，避免写一半被读到。
 *
 * 也可以用环境变量 VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY 直接覆盖（两个都要给且都合法才生效），
 * 适合把密钥放在平台的 Secret 里，而不落在数据目录。
 *
 * 失效影响（务必让用户知道）：
 * - 换掉密钥后，浏览器里已有的订阅记录还在，但新 JWT 的 k= 与订阅时登记的 applicationServerKey 不一致，
 *   推送服务会返回 401/403，提醒静默失败（服务端只会记日志）。
 * - 恢复办法：在页面上点一次「关闭提醒」再「开启关闭页也能收到的提醒」，用新公钥重新订阅。
 * - vapid.json 被删除会重新生成一对新密钥，效果同上；同一个 DATA_DIR 下不要多实例各自签发不同密钥。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DATA_DIR } from './store.js';
import { decodeBase64Url, encodeBase64Url } from './webpush.js';

export const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');

/** JWT 的 sub 声明：RFC 8292 要求是 mailto: 或 https: 地址，用来说明「谁在推」 */
export const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || 'mailto:push@tonglu.local').trim();

/** 每个 JWT 最长 24 小时有效，这里取 12 小时，避免时钟漂移导致 401 */
export const JWT_TTL_SECONDS = 12 * 60 * 60;

const PUBLIC_KEY_BYTES = 65;
const PRIVATE_KEY_BYTES = 32;

let cached = null;
let cachedPrivateKeyObject = null;
let cachedPrivateKeySource = '';

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 校验一对裸密钥；不合法返回 null，不抛异常 */
export function validateKeys(raw) {
  if (!isPlainObject(raw)) return null;
  const publicKey = typeof raw.publicKey === 'string' ? raw.publicKey.trim() : '';
  const privateKey = typeof raw.privateKey === 'string' ? raw.privateKey.trim() : '';
  const pub = decodeBase64Url(publicKey);
  const priv = decodeBase64Url(privateKey);
  if (!pub || pub.length !== PUBLIC_KEY_BYTES || pub[0] !== 0x04) return null;
  if (!priv || priv.length !== PRIVATE_KEY_BYTES) return null;
  return { publicKey, privateKey, publicBytes: pub, privateBytes: priv };
}

/** 用私钥推出公钥，确认两者是同一对（防止手抄错一半） */
function keysMatch({ publicBytes, privateBytes }) {
  try {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(privateBytes);
    return ecdh.getPublicKey().equals(publicBytes);
  } catch {
    return false;
  }
}

/** 生成一对新的 VAPID 密钥（未持久化） */
export function generateVapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const publicBytes = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
  const privateBytes = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');
  return {
    publicKey: encodeBase64Url(publicBytes),
    privateKey: encodeBase64Url(privateBytes),
    bytes: { publicBytes, privateBytes },
  };
}

/** 同步读文件；读不到/读坏了都返回 null（坏文件不删，交给运维排查） */
function readVapidFile(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    const keys = validateKeys(parsed);
    if (!keys) return null;
    if (!keysMatch(keys)) return null;
    return { publicKey: keys.publicKey, privateKey: keys.privateKey, createdAt: parsed.createdAt };
  } catch {
    return null;
  }
}

function fromEnv() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey && !privateKey) return null;
  const keys = validateKeys({ publicKey, privateKey });
  if (!keys || !keysMatch(keys)) {
    console.warn('[push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY 不合法（需要成对的 base64url P-256 密钥），已忽略环境变量');
    return null;
  }
  return { publicKey: keys.publicKey, privateKey: keys.privateKey };
}

/**
 * 取当前进程使用的 VAPID 密钥（带缓存，进程内只解析一次）。
 * 解析顺序：环境变量 → vapid.json → 新生成并落盘。
 */
export function loadVapid() {
  if (cached) return cached;

  const envKeys = fromEnv();
  if (envKeys) {
    cached = { ...envKeys, source: 'env' };
    return cached;
  }

  const fileKeys = readVapidFile(VAPID_FILE);
  if (fileKeys) {
    cached = { ...fileKeys, source: 'file' };
    return cached;
  }

  const generated = generateVapidKeys();
  const payload = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    createdAt: new Date().toISOString(),
  };
  // 落盘失败（只读目录）不阻塞启动：本次进程用内存里的密钥照常工作，重启后会变。
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${VAPID_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, VAPID_FILE);
    cached = { ...payload, source: 'generated' };
  } catch (err) {
    console.warn(`[push] 写入 ${VAPID_FILE} 失败（${err.message}），本次进程使用临时 VAPID 密钥，重启后会变`);
    cached = { ...payload, source: 'memory' };
  }
  return cached;
}

/** 仅测试 / 需要重新读取环境变量时使用 */
export function resetVapid() {
  cached = null;
  cachedPrivateKeyObject = null;
  cachedPrivateKeySource = '';
}

/** 私钥 KeyObject（缓存，避免每次发送都解析一遍 JWK） */
function privateKeyObject(keys) {
  if (cachedPrivateKeyObject && cachedPrivateKeySource === keys.privateKey) return cachedPrivateKeyObject;
  const pub = decodeBase64Url(keys.publicKey);
  const key = crypto.createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: encodeBase64Url(pub.subarray(1, 33)),
      y: encodeBase64Url(pub.subarray(33, 65)),
    },
  });
  cachedPrivateKeyObject = key;
  cachedPrivateKeySource = keys.privateKey;
  return key;
}

/**
 * 生成 VAPID JWT（ES256）。
 * 注意：ES256 的签名必须是 64 字节 r||s（ieee-p1363），
 * 默认的 DER 编码会让推送服务直接判 401，所以这里显式指定 dsaEncoding。
 */
export function signVapidJwt(audience, { nowMs = Date.now(), subject = VAPID_SUBJECT } = {}) {
  if (typeof audience !== 'string' || !audience) throw new Error('VAPID JWT 缺少 audience');
  const keys = loadVapid();
  const header = encodeBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8'));
  const claims = encodeBase64Url(
    Buffer.from(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(nowMs / 1000) + JWT_TTL_SECONDS,
        sub: subject,
      }),
      'utf8',
    ),
  );
  const signingInput = `${header}.${claims}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privateKeyObject(keys),
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${encodeBase64Url(signature)}`;
}

/** 组装 RFC 8292 的 Authorization 头值：vapid t=<jwt>, k=<公钥> */
export function vapidAuthorization(endpoint, options) {
  const keys = loadVapid();
  const audience = new URL(endpoint).origin;
  return `vapid t=${signVapidJwt(audience, options)}, k=${keys.publicKey}`;
}

/** 给客户端订阅用的公钥（base64url 65 字节） */
export function vapidPublicKey() {
  return loadVapid().publicKey;
}
