import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../../lib/types';
import {
  actionStatus,
  createReceipt,
  receiptFromLegacy,
  receiptHeadline,
  sanitizeReceipt,
  statusLabel,
} from '../logic';

const base = {
  id: 'a1',
  title: '补办校园卡',
  description: '',
  category: '办事同行' as const,
  date: '2026-12-14',
  time: '14:30',
  location: '学生服务大厅',
  meetingPoint: '一楼大厅',
  current: 2,
  total: 3,
  host: { name: '林同学', initials: '林', meta: '' },
  mode: '一起办',
  tags: [],
  steps: [],
  checklist: [],
  accent: 'lime' as const,
  joinStatus: 'none' as const,
};

function at(iso: string) {
  return new Date(iso);
}

describe('actionStatus', () => {
  it('提前是待接取，人数满了进入进行中', () => {
    expect(actionStatus(base, at('2026-12-14T09:00:00'))).toBe('recruiting');
    expect(actionStatus({ ...base, current: 3 }, at('2026-12-14T09:00:00'))).toBe('full');
    expect(statusLabel(base, at('2026-12-14T09:00:00'))).toBe('待接取');
    expect(statusLabel({ ...base, current: 3 }, at('2026-12-14T09:00:00'))).toBe('进行中');
  });

  it('开始前两小时进入待执行（进行中）', () => {
    expect(actionStatus(base, at('2026-12-14T12:40:00'))).toBe('checkin');
  });

  it('开始后两小时内进行中，24 小时内待确认，之后归档', () => {
    expect(actionStatus(base, at('2026-12-14T15:00:00'))).toBe('ongoing');
    expect(actionStatus(base, at('2026-12-14T20:00:00'))).toBe('confirm');
    expect(actionStatus(base, at('2026-12-15T16:00:00'))).toBe('expired');
  });

  it('有回执即完结，取消优先于回执', () => {
    const receipt = createReceipt({ outcome: 'done', attendees: 2, note: '', role: 'guest', source: 'meet' }, base.total);
    expect(actionStatus({ ...base, receipt }, at('2026-12-14T22:00:00'))).toBe('closed');
    expect(actionStatus({ ...base, receipt, cancelledAt: '2026-12-14T10:00:00' }, at('2026-12-14T22:00:00'))).toBe('cancelled');
  });

  it('完结文案跟随回执结果', () => {
    const done = createReceipt({ outcome: 'done', attendees: 3, note: '', role: 'host', source: 'manual' }, 3);
    const partial = createReceipt({ outcome: 'partial', attendees: 2, note: '', role: 'host', source: 'manual' }, 3);
    const missed = createReceipt({ outcome: 'missed', attendees: 1, note: '', role: 'host', source: 'manual' }, 3);
    expect(statusLabel({ ...base, receipt: done })).toBe('已完成');
    expect(statusLabel({ ...base, receipt: partial })).toBe('部分完成');
    expect(statusLabel({ ...base, receipt: missed })).toBe('未完成');
  });
});

describe('createReceipt', () => {
  it('限制到场人数并裁剪一句话', () => {
    const receipt = createReceipt({
      outcome: 'done',
      attendees: 9,
      note: '  问清了材料，也顺便吃了顿饭，顺便把下周的流程也一起确认了  ',
      checklist: [0, 0, 2, -1],
      role: 'guest',
      source: 'meet',
      createdAt: '2026-12-14T08:00:00.000Z',
    }, 3);
    expect(receipt.attendees).toBe(3);
    expect(receipt.note.length).toBeLessThanOrEqual(40);
    expect(receipt.checklist).toEqual([0, 2]);
    expect(receipt.createdAt).toBe('2026-12-14T08:00:00.000Z');
  });

  it('损坏的回执数据能回退到可用结构', () => {
    const receipt = sanitizeReceipt({ outcome: 'weird', attendees: -3, role: 'x', source: 'x' }, 4);
    expect(receipt?.outcome).toBe('done');
    expect(receipt?.attendees).toBe(1);
    expect(receipt?.role).toBe('guest');
    expect(receipt?.source).toBe('legacy');
  });

  it('旧 completed 数据迁移成一张回执', () => {
    const legacy: Pick<ActionItem, 'id' | 'total' | 'current' | 'completed' | 'report' | 'completedAt' | 'userCreated'> = {
      id: 'old',
      total: 2,
      current: 2,
      completed: true,
      report: '问清了材料',
      completedAt: '2026-12-12',
      userCreated: true,
    };
    const receipt = receiptFromLegacy(legacy);
    expect(receipt?.outcome).toBe('done');
    expect(receipt?.note).toBe('问清了材料');
    expect(receipt?.role).toBe('host');
    expect(receiptFromLegacy({ ...legacy, completed: false })).toBeUndefined();
  });

  it('战报标题按结果区分', () => {
    const done = createReceipt({ outcome: 'done', attendees: 3, note: '', role: 'guest', source: 'meet' }, 3);
    const missed = createReceipt({ outcome: 'missed', attendees: 1, note: '', role: 'guest', source: 'meet' }, 3);
    expect(receiptHeadline(done)).toContain('3 个人');
    expect(receiptHeadline(missed)).toContain('没成行');
  });
});
