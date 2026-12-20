import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../../lib/types';
import { pruneCreated, CREATED_LIMIT } from '../created';

function makeAction(id: string, overrides: Partial<ActionItem> = {}): ActionItem {
  return {
    id,
    title: `示例卡 ${id}`,
    description: '仅用于单测的占位数据',
    category: '学习成长',
    date: '2026-12-14',
    time: '19:00',
    location: '图书馆南门',
    meetingPoint: '门口',
    current: 1,
    total: 2,
    host: { name: '示例发起人', initials: '示', meta: '演示账号' },
    mode: '一起学习',
    tags: ['示例数据'],
    steps: ['集合'],
    checklist: ['校园卡'],
    accent: 'blue',
    joinStatus: 'host',
    userCreated: true,
    ...overrides,
  };
}

describe('pruneCreated', () => {
  it('空数组：什么都没删时原样返回，且不修改入参', () => {
    const ids = ['demo-a', 'demo-b'];
    const actions = [makeAction('demo-a'), makeAction('demo-b'), makeAction('other-1')];

    const result = pruneCreated(ids, actions, []);

    expect(result.ids).toEqual(['demo-a', 'demo-b']);
    expect(result.actions.map((action) => action.id)).toEqual(['demo-a', 'demo-b', 'other-1']);
    // 返回的是新数组，入参保持原样
    expect(result.ids).not.toBe(ids);
    expect(result.actions).not.toBe(actions);
    expect(ids).toEqual(['demo-a', 'demo-b']);
    expect(actions).toHaveLength(3);
  });

  it('全部命中：记录与本机卡都被清空', () => {
    const ids = ['demo-a', 'demo-b'];
    const actions = [makeAction('demo-a'), makeAction('demo-b')];

    const result = pruneCreated(ids, actions, ['demo-a', 'demo-b']);

    expect(result.ids).toEqual([]);
    expect(result.actions).toEqual([]);
  });

  it('部分命中：只移除已删除的卡，其余记录与卡片原样保留', () => {
    const ids = ['demo-a', 'demo-b', 'demo-c'];
    const actions = [
      makeAction('demo-a'),
      makeAction('demo-b'),
      makeAction('demo-c'),
      makeAction('other-1', { userCreated: false }),
    ];

    const result = pruneCreated(ids, actions, ['demo-b']);

    expect(result.ids).toEqual(['demo-a', 'demo-c']);
    expect(result.actions.map((action) => action.id)).toEqual(['demo-a', 'demo-c', 'other-1']);
  });

  it('记录里有但本机卡里没有的 id 也会被移除，不留下悬空记录', () => {
    const result = pruneCreated(['demo-gone'], [], ['demo-gone']);
    expect(result.ids).toEqual([]);
    expect(result.actions).toEqual([]);
  });

  it('不在记录里的卡不会被误删', () => {
    const actions = [makeAction('other-1', { userCreated: false }), makeAction('other-2', { userCreated: false })];
    const result = pruneCreated([], actions, ['demo-x']);
    expect(result.ids).toEqual([]);
    expect(result.actions.map((action) => action.id)).toEqual(['other-1', 'other-2']);
  });
});

describe('CREATED_LIMIT', () => {
  it('记录上限是 50 条', () => {
    expect(CREATED_LIMIT).toBe(50);
  });
});
