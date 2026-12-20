import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../../lib/types';
import { BOARD_SORT_OPTIONS, formatDeadline, sortActions, type BoardSort } from '../boardSort';

const NOW = new Date('2026-12-20T10:00:00');

function dayString(offset: number): string {
  const d = new Date(NOW);
  d.setDate(d.getDate() + offset);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function action(over: Partial<ActionItem> = {}): ActionItem {
  return {
    id: 'a',
    title: '占图书馆座位',
    description: '',
    category: '学习',
    date: dayString(0),
    time: '14:30',
    location: '图书馆',
    meetingPoint: '大厅',
    current: 1,
    total: 4,
    host: { name: '林', initials: '林', meta: '' },
    mode: '线下',
    tags: [],
    steps: [],
    checklist: [],
    accent: 'mint',
    joinStatus: 'none',
    ...over,
  } as unknown as ActionItem;
}

describe('sortActions', () => {
  it('latest：日期倒序，同日按时分倒序', () => {
    const todayLate = action({ id: 'today-late', date: dayString(0), time: '18:00' });
    const todayEarly = action({ id: 'today-early', date: dayString(0), time: '09:00' });
    const tomorrow = action({ id: 'tomorrow', date: dayString(1), time: '08:00' });

    const ids = sortActions([todayEarly, tomorrow, todayLate], 'latest', NOW).map((a) => a.id);
    expect(ids).toEqual(['tomorrow', 'today-late', 'today-early']);
  });

  it('progress：成团比例高的在前，比例相同按日期倒序', () => {
    const low = action({ id: 'low', current: 1, total: 4, date: dayString(1) });
    const high = action({ id: 'high', current: 3, total: 4, date: dayString(2) });
    const lowNewer = action({ id: 'low-newer', current: 1, total: 4, date: dayString(3) });

    const ids = sortActions([low, lowNewer, high], 'progress', NOW).map((a) => a.id);
    expect(ids).toEqual(['high', 'low-newer', 'low']);
  });

  it('urgent：距出发越近越靠前', () => {
    const late = action({ id: 'late', date: dayString(3), time: '20:00' });
    const soon = action({ id: 'soon', date: dayString(0), time: '18:00' });
    const mid = action({ id: 'mid', date: dayString(1), time: '09:00' });

    const ids = sortActions([late, mid, soon], 'urgent', NOW).map((a) => a.id);
    expect(ids).toEqual(['soon', 'mid', 'late']);
  });

  it('index：成行度高且时间近的在前', () => {
    // 75% 成行 + 4 小时内出发 => 87 分左右
    const strong = action({ id: 'strong', current: 3, total: 4, date: dayString(0), time: '14:00' });
    // 25% 成行 + 4 天后 => 20 分左右
    const weak = action({ id: 'weak', current: 1, total: 4, date: dayString(4), time: '14:00' });

    const ids = sortActions([weak, strong], 'index', NOW).map((a) => a.id);
    expect(ids).toEqual(['strong', 'weak']);
  });

  it('不修改传入数组（纯函数）', () => {
    const input = [action({ id: 'b', date: dayString(1) }), action({ id: 'a', date: dayString(2) })];
    const snapshot = input.map((a) => a.id);
    sortActions(input, 'latest', NOW);
    expect(input.map((a) => a.id)).toEqual(snapshot);
  });

  it('选项常量与四种排序一一对应', () => {
    expect(BOARD_SORT_OPTIONS.map((o) => o.value)).toEqual(['latest', 'index', 'progress', 'urgent'] as BoardSort[]);
  });
});

describe('formatDeadline', () => {
  it('今天 / 明天', () => {
    expect(formatDeadline(dayString(0), '14:30', NOW)).toBe('今天 14:30 截止');
    expect(formatDeadline(dayString(1), '09:00', NOW)).toBe('明天 09:00 截止');
  });

  it('本周内显示周几', () => {
    const target = new Date(`${dayString(3)}T00:00:00`);
    const weekLabel = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][target.getDay()];
    expect(formatDeadline(dayString(3), '20:00', NOW)).toBe(`${weekLabel} 20:00 截止`);
  });

  it('超过一周显示 N 天后', () => {
    expect(formatDeadline(dayString(10), '12:00', NOW)).toBe('10 天后 12:00 截止');
  });

  it('没有具体时间时不出现多余空格', () => {
    expect(formatDeadline(dayString(0), '', NOW)).toBe('今天 截止');
  });

  it('非法日期返回空字符串', () => {
    expect(formatDeadline('not-a-date', '10:00', NOW)).toBe('');
  });
});
