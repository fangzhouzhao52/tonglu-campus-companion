import type { MapPoint } from '../Amap';
import type { Accent, ActionItem, Category, ErrandDelivery, JoinStatus, Participant } from './types';
import { receiptFromLegacy, sanitizeReceipt } from '../modules/receipt';
import { tomorrow } from './utils';

const categoryNames: Category[] = ['办事同行', '学习成长', '运动游戏', '安静陪伴', '兼职协作', '跑腿互助'];
const joinStatuses: JoinStatus[] = ['none', 'requested', 'host'];
const accents: Accent[] = ['lime', 'peach', 'blue', 'lavender'];
const accentForCategory: Record<Category, Accent> = {
  办事同行: 'lime',
  学习成长: 'blue',
  运动游戏: 'lavender',
  安静陪伴: 'peach',
  兼职协作: 'lime',
  跑腿互助: 'peach',
};

export function isDateString(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(new Date(`${value}T12:00:00`).getTime());
}

export function isTimeString(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function cleanText(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function cleanTextList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : [];
}

export function sanitizeMapPoint(raw: unknown): MapPoint | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Record<string, unknown>;
  if (typeof item.lng !== 'number' || typeof item.lat !== 'number' || !Number.isFinite(item.lng) || !Number.isFinite(item.lat)) return undefined;
  if (item.lng < -180 || item.lng > 180 || item.lat < -90 || item.lat > 90) return undefined;
  return { lng: item.lng, lat: item.lat, address: cleanText(item.address).slice(0, 160) };
}

export function sanitizeAction(raw: unknown): ActionItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = cleanText(item.id);
  const title = cleanText(item.title);
  if (!id || !title) return null;
  const category = categoryNames.includes(item.category as Category) ? item.category as Category : '办事同行';
  const host: Record<string, unknown> = item.host && typeof item.host === 'object' ? item.host as Record<string, unknown> : {};
  const total = clampNumber(item.total, 2, 2, 5);
  const current = clampNumber(item.current, 1, 1, total);
  const completed = item.completed === true;
  const rawJob = item.job && typeof item.job === 'object' ? item.job as Record<string, unknown> : {};
  const job = category === '兼职协作' ? {
    organization: cleanText(rawJob.organization, '发布主体待核实').slice(0, 40),
    compensation: cleanText(rawJob.compensation, '报酬待确认').slice(0, 60),
    settlement: cleanText(rawJob.settlement, '结算方式待确认').slice(0, 60),
  } : undefined;
  const delivery = sanitizeDelivery(item.delivery, category);
  const receipts = Array.isArray(item.receipts)
    ? item.receipts.map((entry) => sanitizeReceipt(entry, total)).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    : [];
  const pairedHost = receipts.find((entry) => entry.role === 'host');
  const pairedGuest = receipts.find((entry) => entry.role === 'guest');
  const receipt = sanitizeReceipt(item.receipt, total) ?? (pairedHost && pairedGuest ? pairedHost : undefined) ?? receiptFromLegacy({
    id,
    total,
    current,
    completed,
    report: cleanText(item.report),
    completedAt: isDateString(item.completedAt) ? item.completedAt : undefined,
    userCreated: item.userCreated === true,
  });
  return {
    id,
    title,
    description: cleanText(item.description, '发起人还没有补充说明，可以在申请前先问清楚。'),
    category,
    date: isDateString(item.date) ? item.date : tomorrow(),
    time: isTimeString(item.time) ? item.time : '16:30',
    location: cleanText(item.location, '地点待确认'),
    locationPoint: sanitizeMapPoint(item.locationPoint),
    meetingPoint: cleanText(item.meetingPoint, '碰头位置待确认'),
    current,
    total,
    host: {
      name: cleanText(host.name, '同路人'),
      initials: cleanText(host.initials, '同').slice(0, 2),
      meta: cleanText(host.meta, '本机演示身份'),
    },
    mode: cleanText(item.mode, '一起办'),
    tags: cleanTextList(item.tags),
    steps: cleanTextList(item.steps),
    checklist: cleanTextList(item.checklist),
    accent: accents.includes(item.accent as Accent) ? item.accent as Accent : accentForCategory[category],
    joinStatus: joinStatuses.includes(item.joinStatus as JoinStatus) ? item.joinStatus as JoinStatus : 'none',
    completed: receipt ? receipt.outcome !== 'missed' : completed,
    completedAt: receipt ? receipt.createdAt.slice(0, 10) : completed && isDateString(item.completedAt) ? item.completedAt : undefined,
    report: receipt ? receipt.note : cleanText(item.report).slice(0, 40),
    receipt,
    receipts,
    participants: sanitizeParticipants(item.participants),
    cancelledAt: typeof item.cancelledAt === 'string' && !Number.isNaN(new Date(item.cancelledAt).getTime()) ? item.cancelledAt : undefined,
    userCreated: item.userCreated === true,
    job,
    delivery,
    minCredit: typeof item.minCredit === 'number' && Number.isFinite(item.minCredit) ? clampNumber(item.minCredit, 0, 1, 100) : undefined,
  };
}

/** 云端报名名单清洗：只保留展示与确认流程需要的字段，非法条目整条丢弃。 */
function sanitizeParticipants(raw: unknown): Participant[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      userId: cleanText(entry.userId),
      username: cleanText(entry.username, '同路人').slice(0, 40),
      at: typeof entry.at === 'string' && !Number.isNaN(new Date(entry.at).getTime()) ? entry.at : new Date().toISOString(),
      ...(cleanText(entry.note) ? { note: cleanText(entry.note).slice(0, 200) } : {}),
      ...(entry.needsConfirm === true ? { needsConfirm: true } : {}),
      ...(typeof entry.confirmedAt === 'string' && !Number.isNaN(new Date(entry.confirmedAt).getTime()) ? { confirmedAt: entry.confirmedAt } : {}),
    }))
    .filter((entry) => entry.userId.length > 0);
  return list.length ? list : undefined;
}

/** 跑腿互助的送达信息清洗：非跑腿卡一律丢弃；字段非法时逐项兜底，全空则不保留。 */
function sanitizeDelivery(raw: unknown, category: Category): ErrandDelivery | undefined {
  if (category !== '跑腿互助' || !raw || typeof raw !== 'object') return undefined;
  const item = raw as Record<string, unknown>;
  const dropName = cleanText(item.dropName).slice(0, 60);
  const drop = sanitizeMapPoint(item.drop);
  const reward = cleanText(item.reward).slice(0, 20);
  if (!dropName && !drop && !reward) return undefined;
  return { dropName, ...(drop ? { drop } : {}), reward };
}

export function meetCodeFor(id: string) {
  let hash = 7;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) % 10000;
  }
  return String(hash).padStart(4, '0');
}
