/** 注册 / 登录 / 当前用户 / 手机号演示登录 / 第三方演示授权 */
import * as store from '../store.js';
import * as auth from '../auth.js';
import { ApiError } from '../http.js';
import { newId, nowIso } from '../ids.js';

const USERNAME_PATTERN = /^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^1[3-9]\d{9}$/;
const PROVIDER_LABELS = { wechat: '微信', douyin: '抖音' };

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeNickname(value, fallback) {
  const raw = text(value).replace(/\s+/g, ' ');
  const chars = [...raw].slice(0, 12).join('');
  return chars || fallback;
}

function findUserByName(username) {
  const key = username.toLowerCase();
  return store.data().users.find((user) => String(user.username || '').toLowerCase() === key);
}

function findUserByEmail(email) {
  const key = email.toLowerCase();
  return store.data().users.find((user) => String(user.email || '').toLowerCase() === key);
}

function findUserByPhone(phone) {
  return store.data().users.find((user) => user.phone === phone);
}

function findUserByProvider(provider) {
  return store.data().users.find((user) => user.channel === 'oauth' && user.provider === provider);
}

function issueSession(user, status) {
  const session = auth.createSession(user.id);
  return { status, data: { token: session.token, user: auth.publicUser(user) } };
}

export function register(ctx) {
  const email = text(ctx.body.email).toLowerCase();
  const rawUsername = text(ctx.body.username);
  const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';

  if (email) {
    if (!EMAIL_PATTERN.test(email) || email.length > 64) {
      throw new ApiError(400, 'INVALID_EMAIL', '请输入有效的邮箱地址');
    }
  }

  // 邮箱注册直接用邮箱作为用户名，登录时同样按邮箱查找。
  const username = email || rawUsername;
  if (!username) {
    throw new ApiError(400, 'INVALID_USERNAME', '用户名需为 3~24 位字母、数字、下划线或中文');
  }
  if (!email && !USERNAME_PATTERN.test(username)) {
    throw new ApiError(400, 'INVALID_USERNAME', '用户名需为 3~24 位字母、数字、下划线或中文');
  }
  const passwordLength = [...password].length;
  if (passwordLength < 6) throw new ApiError(400, 'INVALID_PASSWORD', '密码至少 6 位');
  if (passwordLength > 128) throw new ApiError(400, 'INVALID_PASSWORD', '密码最长 128 位');

  if (findUserByName(username) || (email && findUserByEmail(email))) {
    throw new ApiError(409, 'USER_EXISTS', '该账号已被注册');
  }

  const { salt, hash } = auth.hashPassword(password);
  const fallbackNickname = email ? email.split('@')[0].slice(0, 12) : username.slice(0, 12);
  const user = {
    id: newId('u'),
    username,
    nickname: normalizeNickname(ctx.body.nickname, fallbackNickname),
    channel: email ? 'email' : 'password',
    createdAt: nowIso(),
    salt,
    hash,
  };
  if (email) user.email = email;

  const db = store.data();
  db.users.push(user);
  return issueSession(user, 201);
}

export function login(ctx) {
  const identity = text(ctx.body.email).toLowerCase() || text(ctx.body.username);
  const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';

  const user = identity ? findUserByName(identity) : null;
  // 用户不存在与密码错误返回完全相同的错误，避免被用来枚举账号
  if (!user || !auth.verifyPassword(password, user.salt, user.hash)) {
    throw new ApiError(401, 'BAD_CREDENTIALS', '用户名或密码不正确');
  }

  return issueSession(user, 200);
}

/**
 * 手机号验证码登录/注册。
 * 诚实说明：原型没有接入短信网关，6 位验证码由前端生成并校验；
 * 服务端这里只校验格式，真正的价值是账号和 token 落在服务器，换浏览器也能用同一账号。
 */
export function phone(ctx) {
  const phone = text(ctx.body.phone).replace(/\D/g, '');
  const code = text(ctx.body.code).replace(/\D/g, '');
  if (!PHONE_PATTERN.test(phone)) {
    throw new ApiError(400, 'INVALID_PHONE', '请输入 11 位中国大陆手机号');
  }
  if (!/^\d{6}$/.test(code)) {
    throw new ApiError(400, 'INVALID_CODE', '演示验证码需为 6 位数字');
  }

  const existing = findUserByPhone(phone);
  if (existing) return issueSession(existing, 200);

  const user = {
    id: newId('u'),
    username: `phone_${phone}`,
    nickname: normalizeNickname(ctx.body.nickname, `同行者${phone.slice(-4)}`),
    channel: 'phone',
    phone,
    createdAt: nowIso(),
  };
  const db = store.data();
  db.users.push(user);
  return issueSession(user, 201);
}

/**
 * 第三方授权登录的演示实现：不跳转真实平台，也不校验任何平台凭证，
 * 只按 provider 复用一个本地演示账号，保证退出后能再次登录。
 */
export function oauth(ctx) {
  const provider = text(ctx.body.provider).toLowerCase();
  if (!PROVIDER_LABELS[provider]) {
    throw new ApiError(400, 'INVALID_PROVIDER', '不支持的第三方平台');
  }

  const existing = findUserByProvider(provider);
  if (existing) return issueSession(existing, 200);

  const user = {
    id: newId('u'),
    username: `demo_${provider}_${newId('x').slice(2)}`,
    nickname: `${PROVIDER_LABELS[provider]}用户${Math.floor(1000 + Math.random() * 9000)}`,
    channel: 'oauth',
    provider,
    createdAt: nowIso(),
  };
  const db = store.data();
  db.users.push(user);
  return issueSession(user, 201);
}

export function me(ctx) {
  return { data: { user: auth.publicUser(ctx.user) } };
}
