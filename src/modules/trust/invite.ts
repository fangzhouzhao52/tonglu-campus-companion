import { saveTrust } from './storage';
import type { TrustState } from './types';

/**
 * 同校邀请码认证：本地演示机制。
 *
 * 重要说明：这里的校验完全发生在当前浏览器内，没有接入任何学校的教务系统、
 * 统一身份认证或第三方实名服务。命中只代表「输入的串与内置演示码一致」，
 * 不代表学校背书，也不能作为真实身份证明。内置码与摘要都是人造数据。
 */

/** 固定盐值，仅用于避免源码里直接出现可被复用的裸摘要。 */
const INVITE_SALT = 'tonglu-local-invite-salt-v1';

type InviteEntry = {
  /** sha256(`${INVITE_SALT}::${code}`) 的十六进制摘要。 */
  digest: string;
  /** 演示学校名。 */
  school: string;
  /** 明文码，仅用于界面演示提示；校验过程不使用它。 */
  code: string;
};

const INVITES: InviteEntry[] = [
  { code: 'TONG-LU-2026', school: '示范大学·东校区', digest: '637e2086035a203c720ec1dd0f0ad33929eb64f9e98bb26bef15f1693987d1af' },
  { code: 'CAMPUS-NORTH', school: '示范大学·北校区', digest: 'f9f7d9ea7138954d9317153ea1fde836174e2471aa1b319fe7c71e3ff44d17a4' },
  { code: 'LIBRARY-7F', school: '示范大学·图书馆研习组', digest: 'a1f9e8487a76d24597ebf20d9359b918449a86ac6ff095f4382c94ee921a4e07' },
  { code: 'CLUB-A302', school: '明理学院·社团联合会', digest: 'd0045d4ec207b500aa79366bf5f327235492cdfb6443d2e1ab63fd98052a5be9' },
];

/** 界面上展示的演示码（本地校验，仅用于走通流程）。 */
export const DEMO_INVITE_SAMPLES: { code: string; school: string }[] = INVITES.map(({ code, school }) => ({ code, school }));

const CODE_PATTERN = /^[A-Z0-9-]+$/;

export function normalizeInviteCode(input: string): string {
  return input.replace(/\s+/g, '').toUpperCase();
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function digestOf(code: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${INVITE_SALT}::${code}`);
  const buffer = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(buffer);
}

/** 定长比较，避免按字符提前返回。 */
function digestEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

/** 只保留前 4 位用于界面展示，不把完整码留在本机。 */
export function maskCode(code: string): string {
  const normalized = normalizeInviteCode(code);
  if (normalized.length <= 4) return '****';
  return `${normalized.slice(0, 4)}****`;
}

export async function verifyInviteCode(code: string): Promise<{ ok: boolean; school?: string; error?: string }> {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return { ok: false, error: '请输入邀请码。' };
  if (normalized.length < 6 || normalized.length > 20) {
    return { ok: false, error: '邀请码长度应为 6 到 20 个字符，请检查是否输漏。' };
  }
  if (!CODE_PATTERN.test(normalized)) {
    return { ok: false, error: '邀请码只能包含字母、数字和短横线。' };
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return { ok: false, error: '当前环境不支持安全摘要校验，请通过 https 或 localhost 打开本页面。' };
  }

  let digest: string;
  try {
    digest = await digestOf(normalized);
  } catch {
    return { ok: false, error: '本地校验没有完成，请稍后再试。' };
  }

  const hit = INVITES.find((entry) => digestEquals(entry.digest, digest));
  if (!hit) {
    return { ok: false, error: '邀请码未通过本地校验，请向校内同伴确认后重试。' };
  }

  const state: TrustState = {
    verified: true,
    school: hit.school,
    code: maskCode(normalized),
    at: new Date().toISOString(),
  };
  saveTrust({ state });
  return { ok: true, school: hit.school };
}
