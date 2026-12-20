import { parseStartAt } from '../fulfillment/logic';

/**
 * 同路指数：帮助用户快速判断「这张卡现在加入值不值」。
 * 全部由卡片上真实可见的数据计算，不做任何预测或虚构：
 * - 成行度：报名进度 current/total，人越满越接近成行；
 * - 时间合适度：距出发越近，越适合「今天就想动」的用户。
 * 权重固定并对外公开（60% / 40%），保证解释性。
 */
export type IndexInput = {
  date: string;
  time: string;
  current: number;
  total: number;
  cancelledAt?: string;
};

export type IndexPart = { label: string; value: number; weight: number };

export type IndexResult = {
  /** 0–100 的综合指数；已取消或已过期时为 0。 */
  score: number;
  parts: IndexPart[];
  /** 是否已经无法加入（取消或开始时间已过）。 */
  expired: boolean;
};

const MINUTE_MS = 60_000;
const SEAT_WEIGHT = 0.6;
const TIME_WEIGHT = 0.4;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function seatScore(current: number, total: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return 0;
  return clamp(Math.round((current / total) * 100), 0, 100);
}

function timeScore(hoursUntil: number): number {
  if (hoursUntil <= 0) return 0;
  if (hoursUntil <= 4) return 100;
  if (hoursUntil <= 12) return 85;
  if (hoursUntil <= 24) return 70;
  if (hoursUntil <= 48) return 55;
  if (hoursUntil <= 72) return 40;
  return 25;
}

export function tongluIndex(input: IndexInput, now: Date = new Date()): IndexResult {
  const cancelled = typeof input.cancelledAt === 'string' && input.cancelledAt.length > 0;
  const start = parseStartAt(input.date, input.time);
  const expired = cancelled || !start || start.getTime() <= now.getTime();
  if (expired) {
    return { score: 0, parts: [], expired: true };
  }

  const seat = seatScore(input.current, input.total);
  const hoursUntil = Math.max(0, (start!.getTime() - now.getTime()) / MINUTE_MS / 60);
  const time = timeScore(hoursUntil);
  const score = Math.round(seat * SEAT_WEIGHT + time * TIME_WEIGHT);
  return {
    score: clamp(score, 0, 100),
    parts: [
      { label: '成行度（报名进度）', value: seat, weight: SEAT_WEIGHT },
      { label: '时间合适度', value: time, weight: TIME_WEIGHT },
    ],
    expired: false,
  };
}
