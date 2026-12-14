import type { EventMode } from '../../lib/types';

export const SESSION_STORAGE_KEY = 'tonglu-event-sessions-v1';
export const SESSION_LIMIT = 12;
export const SESSION_ERROR = '浏览器存储空间不可用，这次场次只在当前页面保留';

/** 一场跑完的行动局：战报与「我的同路」共用的场次记录。 */
export type EventSession = {
  id: string;
  templateId: string;
  templateName: string;
  mode: EventMode;
  /** ISO 时间 */
  startedAt: string;
  /** ISO 时间 */
  finishedAt: string;
  teamSize: number;
  checkpoints: number;
  note: string;
};

export type SessionInput = {
  templateId: string;
  templateName: string;
  mode: EventMode;
  startedAt?: string;
  finishedAt?: string;
  teamSize?: number;
  checkpoints?: number;
  note?: string;
};

function defaultStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function validIso(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !Number.isNaN(new Date(value).getTime());
}

function clampCount(value: unknown, fallback: number, min: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.round(value));
}

export function modeLabel(mode: EventMode) {
  return mode === 'chase' ? '追逐模式' : '寻迹模式';
}

export function createSession(input: SessionInput, now: Date = new Date()): EventSession {
  const finishedAt = validIso(input.finishedAt) ? input.finishedAt : now.toISOString();
  const startedAt = validIso(input.startedAt) && new Date(input.startedAt).getTime() <= new Date(finishedAt).getTime()
    ? input.startedAt
    : finishedAt;
  return {
    id: `es-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    templateId: input.templateId,
    templateName: input.templateName,
    mode: input.mode === 'chase' ? 'chase' : 'trail',
    startedAt,
    finishedAt,
    teamSize: clampCount(input.teamSize, 1, 1),
    checkpoints: clampCount(input.checkpoints, 0, 0),
    note: (input.note ?? '').trim().slice(0, 40),
  };
}

export function sanitizeSession(raw: unknown): EventSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return null;
  if (typeof item.templateId !== 'string' || !item.templateId.trim()) return null;
  if (!validIso(item.finishedAt)) return null;
  const finishedAt = item.finishedAt;
  const startedAt = validIso(item.startedAt) && new Date(item.startedAt).getTime() <= new Date(finishedAt).getTime()
    ? item.startedAt
    : finishedAt;
  const name = typeof item.templateName === 'string' && item.templateName.trim() ? item.templateName.trim() : item.templateId;
  return {
    id: item.id.trim(),
    templateId: item.templateId.trim(),
    templateName: name,
    mode: item.mode === 'chase' ? 'chase' : 'trail',
    startedAt,
    finishedAt,
    teamSize: clampCount(item.teamSize, 1, 1),
    checkpoints: clampCount(item.checkpoints, 0, 0),
    note: typeof item.note === 'string' ? item.note.trim().slice(0, 40) : '',
  };
}

export function addSession(list: EventSession[], session: EventSession): EventSession[] {
  return [session, ...list.filter((item) => item.id !== session.id)]
    .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
    .slice(0, SESSION_LIMIT);
}

export function loadSessions(storage: Storage | null = defaultStorage()): EventSession[] {
  if (!storage) return [];
  try {
    const saved = storage.getItem(SESSION_STORAGE_KEY);
    if (!saved) return [];
    const parsed: unknown = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeSession)
      .filter((item): item is EventSession => item !== null)
      .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
      .slice(0, SESSION_LIMIT);
  } catch {
    return [];
  }
}

export function saveSessions(list: EventSession[], storage: Storage | null = defaultStorage()): string | null {
  if (!storage) return SESSION_ERROR;
  try {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(list.slice(0, SESSION_LIMIT)));
    return null;
  } catch {
    return SESSION_ERROR;
  }
}

export function sessionMinutes(session: Pick<EventSession, 'startedAt' | 'finishedAt'>) {
  const start = new Date(session.startedAt).getTime();
  const end = new Date(session.finishedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.max(1, Math.round((end - start) / 60000));
}

export function sessionDuration(session: Pick<EventSession, 'startedAt' | 'finishedAt'>) {
  const minutes = sessionMinutes(session);
  if (minutes <= 0) return '不到 1 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

export function sessionDay(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '日期未知';
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${time}`;
}

export function sessionMeta(session: Pick<EventSession, 'mode' | 'teamSize' | 'checkpoints'>) {
  return `${modeLabel(session.mode)} · ${session.teamSize} 人 · ${session.checkpoints} 站`;
}

export function recentSessions(list: EventSession[], limit = 3) {
  return [...list].sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)).slice(0, Math.max(0, limit));
}

/** 供复制、分享用的纯文本战报。 */
export function sessionReportText(session: EventSession) {
  const lines = [
    '【同路行动战报】',
    `${session.templateName}（${modeLabel(session.mode)}）`,
    `${sessionDay(session.finishedAt)} · 用时 ${sessionDuration(session)}`,
    `${session.teamSize} 人参与 · ${session.checkpoints} 个检查点`,
  ];
  if (session.note) lines.push(`“${session.note}”`);
  lines.push('—— 同路·校园同行');
  return lines.join('\n');
}
