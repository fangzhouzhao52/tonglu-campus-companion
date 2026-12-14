import { describe, expect, it } from 'vitest';
import { tongluIndex } from '../tongluIndex';

function futureDate(daysAhead: number, hour = 18, minute = 0, now = new Date()): { date: string; time: string; now: Date } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, hour, minute);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`,
    time: `${pad(hour)}:${pad(minute)}`,
    now,
  };
}

describe('tongluIndex', () => {
  it('已取消的行动指数为 0 且标记 expired', () => {
    const { date, time } = futureDate(1);
    const result = tongluIndex({ date, time, current: 1, total: 3, cancelledAt: '2026-01-01T00:00:00Z' }, new Date());
    expect(result.score).toBe(0);
    expect(result.expired).toBe(true);
    expect(result.parts).toEqual([]);
  });

  it('开始时间已过的行动指数为 0', () => {
    const { date, time, now } = futureDate(-1);
    const result = tongluIndex({ date, time, current: 2, total: 3 }, now);
    expect(result.score).toBe(0);
    expect(result.expired).toBe(true);
  });

  it('满员且临近出发时指数最高', () => {
    const { date, time, now } = futureDate(0, 20, 0, new Date(2026, 0, 1, 18, 0));
    const result = tongluIndex({ date, time, current: 4, total: 4 }, now);
    expect(result.expired).toBe(false);
    expect(result.score).toBe(100);
  });

  it('报名进度和时间共同决定分数', () => {
    const { date, time, now } = futureDate(0, 20, 0, new Date(2026, 0, 1, 18, 0));
    const half = tongluIndex({ date, time, current: 2, total: 4 }, now);
    expect(half.parts[0]).toEqual({ label: '成行度（报名进度）', value: 50, weight: 0.6 });
    expect(half.score).toBe(Math.round(50 * 0.6 + 100 * 0.4));
  });

  it('远期行动时间分下降但仍有基础分', () => {
    const { date, time, now } = futureDate(10);
    const result = tongluIndex({ date, time, current: 1, total: 3 }, now);
    expect(result.parts[1]).toEqual({ label: '时间合适度', value: 25, weight: 0.4 });
    expect(result.score).toBeGreaterThan(0);
  });

  it('日期时间无法解析时按过期处理', () => {
    const result = tongluIndex({ date: 'not-a-date', time: '25:99', current: 1, total: 3 }, new Date());
    expect(result.expired).toBe(true);
    expect(result.score).toBe(0);
  });
});
