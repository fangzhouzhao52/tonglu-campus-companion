/**
 * HTTP 小工具：统一响应格式、CORS、带大小上限的 JSON 请求体解析。
 * 只用 node 内置能力，没有任何第三方依赖。
 */

/** 请求体上限：1MB */
export const MAX_BODY_BYTES = 1024 * 1024;

/** 业务异常：会被路由层转成 { ok:false, error:{ code, message } } */
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function corsHeaders(extra) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
    ...extra,
  };
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...corsHeaders(),
  });
  res.end(body);
}

export function sendOk(res, data, status = 200) {
  sendJson(res, status, { ok: true, data });
}

export function sendError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } });
}

/** 空响应（用于 OPTIONS 预检） */
export function sendNoContent(res, status = 204) {
  res.writeHead(status, corsHeaders());
  res.end();
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 读取并解析 JSON 请求体。
 * - 空 body 视作 {}
 * - 超过 1MB 抛 413
 * - 非法 JSON 抛 400 INVALID_JSON
 * - 顶层不是对象抛 400 INVALID_JSON
 */
export function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // 超限后不再缓存，但继续把流读完，才能正常把 413 回给客户端
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', '请求体超过 1MB 限制'));
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        reject(new ApiError(400, 'INVALID_JSON', '请求体不是合法 JSON'));
        return;
      }
      if (!isPlainObject(parsed)) {
        reject(new ApiError(400, 'INVALID_JSON', '请求体必须是 JSON 对象'));
        return;
      }
      resolve(parsed);
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(new ApiError(400, 'BAD_REQUEST', `读取请求体失败：${err.message}`));
    });
  });
}

/** 按字符（码点）计算长度，避免中文/emoji 被算成多倍 */
export function charLength(text) {
  return [...String(text)].length;
}

/** 截断字符串（按字符，不会切坏代理对） */
export function truncate(text, max) {
  if (typeof text !== 'string') return '';
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max).join('');
}
