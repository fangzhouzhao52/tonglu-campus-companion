/**
 * Web Push 载荷加密：RFC 8291（消息加密）+ RFC 8188（aes128gcm 内容编码）。
 *
 * 只用 node:crypto，没有任何第三方依赖，也不依赖 WebCrypto（crypto.subtle）：
 * - 瞬时 ECDH 密钥对：crypto.createECDH('prime256v1')
 * - HKDF-SHA256：crypto.hkdfSync
 * - 对称加密：crypto.createCipheriv('aes-128-gcm')
 *
 * 加密后的请求体结构（RFC 8188 §2.1）：
 *   salt(16) || rs(4, 大端) || idlen(1) || keyid(idlen) || 密文+16 字节 GCM tag
 * 这里 keyid 放的是本端（服务端）临时公钥的 65 字节未压缩点，接收方用它做 ECDH。
 */
import crypto from 'node:crypto';

/** 单条记录上限（RFC 8291 推荐 4096） */
export const RECORD_SIZE = 4096;

const PUBLIC_KEY_BYTES = 65;
const AUTH_SECRET_BYTES = 16;
const SALT_BYTES = 16;

/** RFC 8188 §2：最后一条记录的分隔符 */
const LAST_RECORD_DELIMITER = 0x02;

/** RFC 8291 §3.3 / §3.4 的固定 info 前缀，末尾的 0x00 是分隔符 */
const KEY_INFO_PREFIX = Buffer.from('WebPush: info\0', 'utf8');
const CEK_INFO = Buffer.from('Content-Encoding: aes128gcm\0', 'utf8');
const NONCE_INFO = Buffer.from('Content-Encoding: nonce\0', 'utf8');

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/;

/**
 * base64url → Buffer；不合法（含非法字符、空串）时返回 null。
 * 浏览器的 PushSubscription 给的是无 padding 的 base64url。
 */
export function decodeBase64Url(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || !BASE64URL_PATTERN.test(trimmed)) return null;
  return Buffer.from(trimmed, 'base64url');
}

/** Buffer → 无 padding 的 base64url（VAPID 公钥、JWT 段都用这个编码） */
export function encodeBase64Url(value) {
  return Buffer.from(value).toString('base64url');
}

/**
 * RFC 8291 §3.4 的密钥派生。
 *
 * prk  = HMAC-SHA-256(auth_secret, ecdh_secret)
 * ikm  = HKDF-Expand(prk, "WebPush: info" || 0x00 || ua_public || as_public, 32)
 * prk2 = HMAC-SHA-256(salt, ikm)
 * cek   = HKDF-Expand(prk2, "Content-Encoding: aes128gcm" || 0x00, 16)
 * nonce = HKDF-Expand(prk2, "Content-Encoding: nonce" || 0x00, 12)
 *
 * hkdfSync(digest, ikm, salt, info, len) 内部就是 Extract(salt, ikm) 再 Expand(info, len)，
 * 所以上面两步「先 Extract 再 Expand」可以各用一次 hkdfSync 表达。
 */
export function deriveKeyMaterial({ ecdhSecret, authSecret, uaPublicKey, localPublicKey, salt }) {
  const keyInfo = Buffer.concat([KEY_INFO_PREFIX, uaPublicKey, localPublicKey]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, CEK_INFO, 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, NONCE_INFO, 12));
  return { cek, nonce };
}

/** 订阅对象里的 keys 解析 + 校验（长度不对就直接报错，交给调用方记录日志） */
export function readSubscriptionKeys(subscription) {
  const uaPublicKey = decodeBase64Url(subscription?.keys?.p256dh);
  const authSecret = decodeBase64Url(subscription?.keys?.auth);
  if (!uaPublicKey || uaPublicKey.length !== PUBLIC_KEY_BYTES || uaPublicKey[0] !== 0x04) {
    throw new Error('订阅的 p256dh 不是合法的 65 字节 P-256 公钥');
  }
  if (!authSecret || authSecret.length !== AUTH_SECRET_BYTES) {
    throw new Error('订阅的 auth 不是合法的 16 字节密钥');
  }
  return { uaPublicKey, authSecret };
}

/**
 * 把一段明文加密成可以直接 POST 给推送服务的请求体。
 * 每次调用都生成新的临时 ECDH 密钥对和 salt（RFC 8291 要求）。
 */
export function encryptNotification(payload, subscription) {
  const plaintext = Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? '');
  const { uaPublicKey, authSecret } = readSubscriptionKeys(subscription);

  const localKeys = crypto.createECDH('prime256v1');
  localKeys.generateKeys();
  const localPublicKey = localKeys.getPublicKey();
  const ecdhSecret = localKeys.computeSecret(uaPublicKey);

  const salt = crypto.randomBytes(SALT_BYTES);
  const { cek, nonce } = deriveKeyMaterial({ ecdhSecret, authSecret, uaPublicKey, localPublicKey, salt });

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const record = Buffer.concat([plaintext, Buffer.from([LAST_RECORD_DELIMITER])]);
  const ciphertext = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1 + localPublicKey.length);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(localPublicKey.length, 20);
  localPublicKey.copy(header, 21);

  return Buffer.concat([header, ciphertext]);
}
