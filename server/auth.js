/**
 * 鉴权核心：口令用 scrypt + 随机 salt 存储，token 用 32 字节随机数。
 * 明文口令与 hash/salt 永远不会出现在任何响应里。
 * token 只以 SHA-256 摘要落库：db.json 泄露时无法直接拿去冒用账号。
 */
import crypto from 'node:crypto';
import * as store from './store.js';
import { ApiError } from './http.js';

/** token 有效期：30 天 */
export const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const KEY_LENGTH = 64;
const SALT_BYTES = 16;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** 返回 { salt, hash }，两者都是 hex 字符串 */
export function hashPassword(password, salt = crypto.randomBytes(SALT_BYTES).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, KEY_LENGTH).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, hash) {
  if (typeof salt !== 'string' || typeof hash !== 'string' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  if (expected.length === 0) return false;
  const candidate = crypto.scryptSync(String(password), salt, expected.length);
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

/** 对外暴露的用户对象：不包含 salt / hash。 */
export function publicUser(user) {
  const channel = user.channel || (user.phone ? 'phone' : user.email ? 'email' : user.provider ? 'oauth' : 'password');
  const result = {
    id: user.id,
    username: user.username,
    nickname: user.nickname || user.username || '',
    channel,
    createdAt: user.createdAt,
  };
  if (user.phone) result.phone = user.phone;
  if (user.email) result.email = user.email;
  if (user.provider) result.provider = user.provider;
  return result;
}

/**
 * 生成 token 并写入内存/持久化映射。
 * 调用方负责把用户先放进 db。
 */
export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  const db = store.data();
  db.tokens[hashToken(token)] = { userId, createdAt: new Date().toISOString(), expiresAt };
  store.save();
  return { token, expiresAt };
}

/**
 * 历史明文 token 一次性迁移为 SHA-256 摘要。
 * 用 meta.tokensHashed 标记，保证只迁移一次（摘要与明文同为 64 位 hex，无法靠格式区分）。
 */
export function migrateLegacyTokens() {
  const db = store.data();
  if (db.meta?.tokensHashed) return 0;
  if (!db.tokens || typeof db.tokens !== 'object') db.tokens = {};
  const entries = Object.entries(db.tokens);
  const next = {};
  for (const [key, value] of entries) next[hashToken(key)] = value;
  db.tokens = next;
  db.meta.tokensHashed = true;
  store.save();
  return entries.length;
}

function readBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header) return '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

/**
 * 校验 Authorization 头，返回用户对象；失败抛 401。
 */
export function authenticate(req) {
  const token = readBearerToken(req);
  if (!token) throw new ApiError(401, 'UNAUTHORIZED', '缺少 Authorization: Bearer <token>');

  const db = store.data();
  const key = hashToken(token);
  const session = db.tokens[key];
  if (!session || typeof session !== 'object') throw new ApiError(401, 'UNAUTHORIZED', 'token 无效，请重新登录');

  const expiresAt = Date.parse(session.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    delete db.tokens[key];
    store.save();
    throw new ApiError(401, 'UNAUTHORIZED', 'token 已过期，请重新登录');
  }

  const user = db.users.find((item) => item.id === session.userId);
  if (!user) {
    delete db.tokens[key];
    store.save();
    throw new ApiError(401, 'UNAUTHORIZED', '账号不存在或已被清理');
  }
  return user;
}
