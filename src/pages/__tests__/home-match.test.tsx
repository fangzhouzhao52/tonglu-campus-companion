// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ActionItem } from '../../lib/types';

const matchActionsWithAI = vi.fn();

vi.mock('../../lib/remote/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/remote/api')>();
  return {
    ...actual,
    matchActionsWithAI: (...args: unknown[]) => matchActionsWithAI(...args),
    getRecommendReasons: vi.fn(async () => ({ source: 'unavailable' as const, reasons: {} })),
  };
});

vi.mock('../../lib/remote/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/remote/config')>();
  return { ...actual, getRemoteBase: () => 'https://tonglu.test' };
});

import { HomePage } from '../HomePage';

function makeAction(id: string, title: string): ActionItem {
  return {
    id,
    title,
    description: '晚上图书馆三楼安静自习两小时。',
    category: '学习成长',
    date: '2026-12-25',
    time: '19:00',
    location: '图书馆三楼',
    meetingPoint: '三楼大厅',
    current: 1,
    total: 3,
    host: { name: '林同学', initials: '林', meta: '大二' },
    mode: '一起学',
    tags: ['自习'],
    steps: [],
    checklist: [],
    accent: 'lime',
    joinStatus: 'none',
  };
}

function renderHome(onOpen = vi.fn(), onPublish = vi.fn()) {
  const { container } = render(<HomePage actions={[makeAction('a1', '图书馆一起自习')]} onOpen={onOpen} onPublish={onPublish} onEvents={vi.fn()} />);
  return { onOpen, onPublish, container };
}

function submitIdea(text: string) {
  const input = screen.getByLabelText('一句话描述你想做的事');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: /帮我找任务/ }));
}

describe('首页一句话找任务', () => {
  beforeEach(() => {
    matchActionsWithAI.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('AI 命中时显示模型名、卡片与理由，点卡片进入详情', async () => {
    matchActionsWithAI.mockResolvedValue({
      source: 'ai',
      model: 'deepseek-chat',
      matches: [{ id: 'a1', title: '图书馆一起自习', reason: '你要找自习搭子，这张卡正好是图书馆自习。' }],
    });
    const { onOpen, onPublish, container } = renderHome();

    submitIdea('想找人一起自习');

    expect(await screen.findByText('AI 配对 · deepseek-chat')).toBeTruthy();
    expect(screen.getByText(/理由由模型生成，事实以任务字段为准/)).toBeTruthy();
    expect(matchActionsWithAI).toHaveBeenCalledWith('想找人一起自习', undefined);
    expect(onPublish).not.toHaveBeenCalled();

    const item = container.querySelector<HTMLButtonElement>('.hero-match-item');
    expect(item?.textContent).toContain('图书馆一起自习');
    expect(item?.textContent).toContain('你要找自习搭子');
    fireEvent.click(item!);
    expect(onOpen).toHaveBeenCalledWith('a1');
  });

  it('AI 没匹配到才引导发卡，发起时带上原话', async () => {
    matchActionsWithAI.mockResolvedValue({ source: 'ai', model: 'deepseek-chat', matches: [] });
    const { onPublish } = renderHome();

    submitIdea('想找人一起看流星雨');

    expect(await screen.findByText(/没有找到合适/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /发布这个任务/ }));
    expect(onPublish).toHaveBeenCalledWith('想找人一起看流星雨');
  });

  it('模型不可用时如实标注本地规则匹配，不冒充 AI', async () => {
    matchActionsWithAI.mockResolvedValue({
      source: 'unavailable',
      reason: 'MODEL_FAILED',
      matches: [{ id: 'a1', title: '图书馆一起自习', reason: '你在找「自习」，这张卡属于「学习成长」。' }],
    });
    renderHome();

    submitIdea('想找人一起自习');

    expect(await screen.findByText('本地规则匹配（非 AI）')).toBeTruthy();
    expect(screen.getByText(/未调用大模型/)).toBeTruthy();
    expect(screen.queryByText(/AI 配对/)).toBeNull();
  });

  it('输入不足 2 个字不发请求，请求失败也不会引导成 AI 结果', async () => {
    matchActionsWithAI.mockRejectedValueOnce(new Error('network'));
    const { onPublish } = renderHome();

    submitIdea('找');
    expect(await screen.findByText(/至少 2 个字/)).toBeTruthy();
    expect(matchActionsWithAI).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /发布这个任务/ })).toBeNull();

    submitIdea('想找人一起自习');
    await waitFor(() => expect(screen.getByText(/配对请求失败/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /发布这个任务/ }));
    expect(onPublish).toHaveBeenCalledWith('想找人一起自习');
  });
});
