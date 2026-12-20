import type { ActionItem } from '../../lib/types';
import { tongluIndex } from './tongluIndex';

/** 广场排序方式。 */
export type BoardSort = 'latest' | 'index' | 'progress' | 'urgent';

/** 排序选项（供下拉框渲染，标签与逻辑一一对应）。 */
export const BOARD_SORT_OPTIONS: { value: BoardSort; label: string }[] = [
  { value: 'latest', label: '最新发布' },
  { value: 'index', label: '同路指数优先' },
  { value: 'progress', label: '成团进度优先' },
  { value: 'urgent', label: '时间最紧迫' },
];

function startMs(action: ActionItem): number {
  return new Date(`${action.date}T${action.time || '23:59'}:00`).getTime();
}

/**
 * 广场行动卡排序：全部基于卡片上已有的真实字段，不做任何加权或预测。
 * - latest：日期倒序，同日按时分倒序；
 * - index：同路指数倒序（成行度 60% + 时间合适度 40%）；
 * - progress：成团比例 current/total 倒序；
 * - urgent：距出发时间升序（最近的在最前）。
 */
export function sortActions(actions: ActionItem[], sortBy: BoardSort, now: Date = new Date()): ActionItem[] {
  const list = [...actions];
  switch (sortBy) {
    case 'index':
      return list.sort(
        (a, b) => tongluIndex(b, now).score - tongluIndex(a, now).score || b.date.localeCompare(a.date),
      );
    case 'progress':
      return list.sort(
        (a, b) => b.current / b.total - a.current / a.total || b.date.localeCompare(a.date),
      );
    case 'urgent':
      return list.sort((a, b) => startMs(a) - startMs(b));
    default:
      return list.sort(
        (a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || ''),
      );
  }
}

const WEEK_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/**
 * 把「YYYY-MM-DD + HH:MM」转成「今天 14:30 截止 / 明天 19:00 截止 / 周三 20:00 截止 / 5 天后 截止」。
 * 只做文案转换，不做任何时间推算或提醒。
 */
export function formatDeadline(dateStr: string, timeStr: string, now: Date = new Date()): string {
  const target = new Date(`${dateStr}T${timeStr || '23:59'}:00`);
  if (Number.isNaN(target.getTime())) return '';
  const startOfTarget = new Date(dateStr + 'T00:00:00').getTime();
  const startOfToday = new Date(now.toDateString()).getTime();
  const diffDays = Math.round((startOfTarget - startOfToday) / 86_400_000);
  const time = timeStr ? ` ${timeStr}` : '';
  const prefix = diffDays <= 0
    ? '今天'
    : diffDays === 1
      ? '明天'
      : diffDays <= 6
        ? WEEK_LABELS[new Date(dateStr + 'T00:00:00').getDay()]
        : `${diffDays} 天后`;
  return `${prefix}${time} 截止`;
}
