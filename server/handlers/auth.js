/** 注册 / 登录 / 当前用户 / 服务端演示验证码 / 第三方演示授权 */
import crypto from 'node:crypto';
import * as store from '../store.js';
import * as auth from '../auth.js';
import { ApiError, charLength } from '../http.js';
import { limitPhoneCode } from '../ratelimit.js';
import { newId, nowIso } from '../ids.js';

const USERNAME_PATTERN = /^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^1[3-9]\d{9}$/;
const PROVIDER_LABELS = { wechat: '微信', douyin: '抖音' };
const PHONE_CODE_TTL_MS = 5 * 60 * 1000;
const PHONE_CODE_MAX_ATTEMPTS = 5;

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeNickname(value, fallback) {
  const raw = text(value).replace(/\s+/g, ' ');
  return [...raw].slice(0, 12).join('') || fallback;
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

function findUserByProvider(provider, subject) {
  return store.data().users.find(
    (user) => user.channel === 'oauth' && user.provider === provider && user.oauthSubject === subject,
  );
}

function issueSession(user, status = 200) {
  const session = auth.createSession(user.id);
  return { status, data: { token: session.token, user: auth.publicUser(user) } };
}

export function register(ctx) {
  const email = text(ctx.body.email).toLowerCase();
  const rawUsername = text(ctx.body.username);
  const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';

  if (email && (!EMAIL_PATTERN.test(email) || email.length > 64)) {
    throw new ApiError(400, 'INVALID_EMAIL', '请输入有效的邮箱地址');
  }

  const username = email || rawUsername;
  if (!username || (!email && !USERNAME_PATTERN.test(username))) {
    throw new ApiError(400, 'INVALID_USERNAME', '用户名需为 3~24 位字母、数字、下划线或中文');
  }
  const passwordLength = charLength(password);
  const minimumLength = email ? 8 : 6;
  if (passwordLength < minimumLength) {
    throw new ApiError(400, 'INVALID_PASSWORD', `密码至少 ${minimumLength} 位`);
  }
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

  store.data().users.push(user);
  return issueSession(user, 201);
}

export function login(ctx) {
  const identity = text(ctx.body.email).toLowerCase() || text(ctx.body.username);
  const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';
  const user = identity ? findUserByName(identity) || findUserByEmail(identity) : null;

  // 用户不存在与密码错误返回完全相同的错误，避免被用来枚举账号
  if (!user || !auth.verifyPassword(password, user.salt, user.hash)) {
    throw new ApiError(401, 'BAD_CREDENTIALS', '账号或密码不正确');
  }
  return issueSession(user);
}

/**
 * 演示短信发码：没有短信网关，因此显式返回 demoCode，由界面标明“演示”。
 * challenge 落在服务端数据库，5 分钟有效；新验证码会替换同一手机号的旧验证码。
 */
export function phoneCode(ctx) {
  const phone = text(ctx.body.phone).replace(/\D/g, '');
  if (!PHONE_PATTERN.test(phone)) {
    throw new ApiError(400, 'INVALID_PHONE', '请输入 11 位中国大陆手机号');
  }
  limitPhoneCode(phone);

  const db = store.data();
  for (const [id, challenge] of Object.entries(db.phoneChallenges)) {
    if (challenge.phone === phone || Date.parse(challenge.expiresAt) <= Date.now()) {
      delete db.phoneChallenges[id];
    }
  }

  const challengeId = newId('otp');
  const demoCode = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + PHONE_CODE_TTL_MS).toISOString();
  db.phoneChallenges[challengeId] = {
    phone,
    code: demoCode,
    attempts: 0,
    createdAt: nowIso(),
    expiresAt,
  };
  store.save();

  return {
    status: 201,
    data: {
      challengeId,
      expiresAt,
      demo: true,
      demoCode,
      message: '演示验证码由服务器生成，未发送短信，5 分钟内有效',
    },
  };
}

/** 验证服务端 challenge；连续错误 5 次作废，成功后立即消费，不能重放。 */
export function phone(ctx) {
  const phone = text(ctx.body.phone).replace(/\D/g, '');
  const code = text(ctx.body.code).replace(/\D/g, '');
  const challengeId = text(ctx.body.challengeId);
  if (!PHONE_PATTERN.test(phone)) {
    throw new ApiError(400, 'INVALID_PHONE', '请输入 11 位中国大陆手机号');
  }
  if (!/^\d{6}$/.test(code)) {
    throw new ApiError(400, 'INVALID_CODE', '验证码需为 6 位数字');
  }
  if (!challengeId) {
    throw new ApiError(400, 'INVALID_CHALLENGE', '请先获取验证码');
  }

  const db = store.data();
  const challenge = db.phoneChallenges[challengeId];
  if (!challenge || challenge.phone !== phone || Date.parse(challenge.expiresAt) <= Date.now()) {
    if (challenge) delete db.phoneChallenges[challengeId];
    store.save();
    throw new ApiError(400, 'CODE_EXPIRED', '验证码已失效，请重新获取');
  }

  if (challenge.code !== code) {
    challenge.attempts = Number(challenge.attempts || 0) + 1;
    const remaining = PHONE_CODE_MAX_ATTEMPTS - challenge.attempts;
    if (remaining <= 0) delete db.phoneChallenges[challengeId];
    store.save();
    if (remaining <= 0) {
      throw new ApiError(400, 'CODE_ATTEMPTS_EXCEEDED', '验证码错误次数已达 5 次，请重新获取');
    }
    throw new ApiError(400, 'INVALID_CODE', `验证码不正确，还可尝试 ${remaining} 次`);
  }

  delete db.phoneChallenges[challengeId];
  const existing = findUserByPhone(phone);
  if (existing) {
    store.save();
    return issueSession(existing);
  }

  const user = {
    id: newId('u'),
    username: `phone_${phone}`,
    nickname: normalizeNickname(ctx.body.nickname, `同行者${phone.slice(-4)}`),
    channel: 'phone',
    phone,
    createdAt: nowIso(),
  };
  db.users.push(user);
  return issueSession(user, 201);
}

/**
 * 第三方授权演示：不跳转真实平台、不校验平台凭证，界面必须明确标注。
 * subject 是前端为每个浏览器生成的随机标识：同一标识复用演示账号，
 * 不同标识相互独立，避免所有访客共用一个账号、互相看到对方的数据。
 */
export function oauth(ctx) {
  const provider = text(ctx.body.provider).toLowerCase();
  if (!PROVIDER_LABELS[provider]) {
    throw new ApiError(400, 'INVALID_PROVIDER', '不支持的第三方平台');
  }
  const subject = text(ctx.body.subject);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(subject)) {
    throw new ApiError(400, 'INVALID_SUBJECT', '演示授权缺少浏览器标识，请刷新页面后重试');
  }

  const existing = findUserByProvider(provider, subject);
  if (existing) return issueSession(existing);

  const user = {
    id: newId('u'),
    username: `demo_${provider}_${newId('x').slice(2)}`,
    nickname: `${PROVIDER_LABELS[provider]}用户${Math.floor(1000 + Math.random() * 9000)}`,
    channel: 'oauth',
    provider,
    oauthSubject: subject,
    createdAt: nowIso(),
  };
  store.data().users.push(user);
  return issueSession(user, 201);
}

export function me(ctx) {
  return { data: { user: auth.publicUser(ctx.user) } };
}
