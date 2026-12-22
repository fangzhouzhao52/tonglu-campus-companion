// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PendingConfirms } from '../../pages/DetailPage';
import type { ActionItem, Participant } from '../../lib/types';

function makeAction(participants: Participant[]): ActionItem {
  return {
    id: 'act_pending',
    title: '帮取快递送到楼下',
    description: '北门驿站取件，送到桂六楼下前台。',
    category: '跑腿互助',
    date: '2026-12-20',
    time: '18:00',
    location: '北门菜鸟驿站',
    meetingPoint: '驿站门口',
    current: 1,
    total: 2,
    host: { name: '我', initials: '我', meta: '本机演示身份' },
    mode: '帮个忙',
    tags: ['当面点清'],
    steps: [],
    checklist: [],
    accent: 'lime',
    joinStatus: 'host',
    participants,
  };
}

describe('待确认报名卡片（RTL 主路径）', () => {
  afterEach(() => {
    cleanup();
  });

  it('列出待确认报名者，确认与婉拒分别把审批结果回调给发起人', () => {
    const onConfirm = vi.fn();
    const action = makeAction([
      { userId: 'u1', username: '小周', at: '2026-12-20T10:00:00.000Z', needsConfirm: true },
    ]);

    render(<PendingConfirms action={action} onConfirm={onConfirm} />);

    expect(screen.getByRole('heading', { name: /1 位报名者等你确认/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '确认参与' }));
    expect(onConfirm).toHaveBeenCalledWith('u1', true);

    fireEvent.click(screen.getByRole('button', { name: '婉拒' }));
    expect(onConfirm).toHaveBeenCalledWith('u1', false);
  });

  it('没有待确认报名时不渲染确认卡片', () => {
    render(
      <PendingConfirms
        action={makeAction([
          { userId: 'u1', username: '小周', at: '2026-12-20T10:00:00.000Z', needsConfirm: false, confirmedAt: '2026-12-20T11:00:00.000Z' },
        ])}
        onConfirm={() => undefined}
      />,
    );

    expect(screen.queryByRole('heading', { name: /位报名者等你确认/ })).toBeNull();
  });
});
