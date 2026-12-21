import { describe, expect, it } from 'vitest';
import {
  clampNumber,
  cleanText,
  cleanTextList,
  isDateString,
  isTimeString,
  meetCodeFor,
  sanitizeAction,
  sanitizeMapPoint,
} from '../validation';

describe('sanitizeAction', () => {
  it('过滤缺字段、非对象和空白的输入', () => {
    expect(sanitizeAction(null)).toBeNull();
    expect(sanitizeAction(undefined)).toBeNull();
    expect(sanitizeAction('一个字符串')).toBeNull();
    expect(sanitizeAction(42)).toBeNull();
    expect(sanitizeAction({ title: '只有标题' })).toBeNull();
    expect(sanitizeAction({ id: 'only-id' })).toBeNull();
    expect(sanitizeAction({ id: '   ', title: '   ' })).toBeNull();
  });

  it('保留云端报名名单与受限档待确认标记，丢弃非法条目', () => {
    const action = sanitizeAction({
      id: 'a-confirm',
      title: '需要确认的卡',
      participants: [
        { userId: 'u1', username: '小明', at: '2026-12-21T10:00:00.000Z', needsConfirm: true, note: '我想参加' },
        { userId: 'u2', username: '小红', at: '2026-12-21T11:00:00.000Z', confirmedAt: '2026-12-21T12:00:00.000Z' },
        { username: '没有 id' },
        'not-an-object',
      ],
    });

    expect(action?.participants).toHaveLength(2);
    expect(action?.participants?.[0]).toEqual({
      userId: 'u1',
      username: '小明',
      at: '2026-12-21T10:00:00.000Z',
      note: '我想参加',
      needsConfirm: true,
    });
    expect(action?.participants?.[1].needsConfirm).toBeUndefined();
    expect(action?.participants?.[1].confirmedAt).toBe('2026-12-21T12:00:00.000Z');
    // 本机自建卡没有报名名单时不凭空造字段
    expect(sanitizeAction({ id: 'a-local', title: '本机卡' })?.participants).toBeUndefined();
  });

  it('对错误类型与超范围字段补齐默认值', () => {
    const action = sanitizeAction({
      id: 'a1',
      title: '  一起去自习  ',
      category: '不存在的分类',
      accent: 'pink',
      joinStatus: 'bogus',
      total: 99,
      current: 88,
      date: '2026-13-40',
      time: '25:00',
      tags: [' 期末 ', '', 3],
      completed: 'yes',
    });

    expect(action).not.toBeNull();
    expect(action?.title).toBe('一起去自习');
    expect(action?.category).toBe('办事同行');
    expect(action?.accent).toBe('lime');
    expect(action?.joinStatus).toBe('none');
    expect(action?.total).toBe(5);
    expect(action?.current).toBe(5);
    expect(action?.time).toBe('16:30');
    expect(isDateString(action?.date)).toBe(true);
    expect(action?.tags).toEqual(['期末']);
    expect(action?.completed).toBe(false);
    expect(action?.completedAt).toBeUndefined();
  });

  it('丢弃超范围或类型错误的坐标，保留合法坐标', () => {
    expect(sanitizeAction({ id: 'a2', title: '跑步', locationPoint: { lng: 200, lat: 30 } })?.locationPoint).toBeUndefined();
    expect(sanitizeAction({ id: 'a3', title: '跑步', locationPoint: { lng: '116.3', lat: 39.9 } })?.locationPoint).toBeUndefined();
    expect(sanitizeAction({ id: 'a4', title: '跑步', locationPoint: { lng: 116.3, lat: Number.NaN } })?.locationPoint).toBeUndefined();
    expect(sanitizeAction({ id: 'a5', title: '跑步', locationPoint: { lng: 116.3, lat: 39.9, address: '操场' } })?.locationPoint)
      .toEqual({ lng: 116.3, lat: 39.9, address: '操场' });
  });

  it('兼职协作分类会补齐职位信息', () => {
    const action = sanitizeAction({ id: 'job-1', title: '图书馆整理', category: '兼职协作' });
    expect(action?.job).toEqual({ organization: '发布主体待核实', compensation: '报酬待确认', settlement: '结算方式待确认' });
    expect(sanitizeAction({ id: 'normal-1', title: '一起吃饭' })?.job).toBeUndefined();
  });

  it('跑腿互助卡保留送达点与报酬，字段非法时逐项兜底', () => {
    const action = sanitizeAction({
      id: 'errand-1',
      title: '帮我取快递',
      category: '跑腿互助',
      delivery: {
        dropName: `宿舍${'楼'.repeat(80)}`,
        drop: { lng: 114.36, lat: 30.53, address: '宿舍楼下' },
        reward: `5 元${'辛苦费'.repeat(20)}`,
      },
    });
    expect(action?.delivery?.dropName).toHaveLength(60);
    expect(action?.delivery?.drop).toEqual({ lng: 114.36, lat: 30.53, address: '宿舍楼下' });
    expect(action?.delivery?.reward).toHaveLength(20);
  });

  it('跑腿卡缺坐标仍保留文字送达点，非跑腿分类丢弃 delivery', () => {
    const textOnly = sanitizeAction({
      id: 'errand-2',
      title: '帮我带饭',
      category: '跑腿互助',
      delivery: { dropName: '桂六楼下', drop: { lng: 200, lat: 0 }, reward: '' },
    });
    expect(textOnly?.delivery).toEqual({ dropName: '桂六楼下', reward: '' });

    const allEmpty = sanitizeAction({ id: 'errand-3', title: '帮我取件', category: '跑腿互助', delivery: { dropName: '  ', reward: '' } });
    expect(allEmpty?.delivery).toBeUndefined();

    expect(sanitizeAction({ id: 'mix-1', title: '一起自习', category: '学习成长', delivery: { dropName: '不该出现', reward: '1 元' } })?.delivery).toBeUndefined();
  });
});

describe('sanitizeMapPoint', () => {
  it('拒绝非对象与非法数值', () => {
    expect(sanitizeMapPoint(null)).toBeUndefined();
    expect(sanitizeMapPoint('x')).toBeUndefined();
    expect(sanitizeMapPoint({ lng: 181, lat: 0 })).toBeUndefined();
    expect(sanitizeMapPoint({ lng: 0, lat: -91 })).toBeUndefined();
    expect(sanitizeMapPoint({ lng: Number.POSITIVE_INFINITY, lat: 0 })).toBeUndefined();
  });

  it('裁剪地址长度并保留合法坐标', () => {
    const point = sanitizeMapPoint({ lng: 116.397, lat: 39.909, address: `${'长'.repeat(200)}` });
    expect(point?.lng).toBe(116.397);
    expect(point?.address).toHaveLength(160);
  });
});

describe('cleanText / cleanTextList', () => {
  it('cleanText 只在非空字符串时保留内容', () => {
    expect(cleanText('  一起吃饭 ')).toBe('一起吃饭');
    expect(cleanText('   ')).toBe('');
    expect(cleanText('', '兜底')).toBe('兜底');
    expect(cleanText('  ', '兜底')).toBe('兜底');
    expect(cleanText(123, '兜底')).toBe('兜底');
    expect(cleanText(null)).toBe('');
  });

  it('cleanTextList 过滤非字符串与空项', () => {
    expect(cleanTextList([' a ', '', '  ', 3, null, 'b'])).toEqual(['a', 'b']);
    expect(cleanTextList('not-array')).toEqual([]);
    expect(cleanTextList(undefined)).toEqual([]);
  });
});

describe('clampNumber', () => {
  it('取整并夹在区间内', () => {
    expect(clampNumber(3.6, 1, 2, 5)).toBe(4);
    expect(clampNumber(99, 2, 2, 5)).toBe(5);
    expect(clampNumber(-5, 2, 2, 5)).toBe(2);
  });

  it('非数值或非有限数值时使用兜底值', () => {
    expect(clampNumber('3', 2, 2, 5)).toBe(2);
    expect(clampNumber(Number.NaN, 3, 2, 5)).toBe(3);
    expect(clampNumber(Number.POSITIVE_INFINITY, 4, 2, 5)).toBe(4);
  });
});

describe('isDateString / isTimeString', () => {
  it('只接受 YYYY-MM-DD 且真实存在的日期', () => {
    expect(isDateString('2026-12-12')).toBe(true);
    expect(isDateString('2026-2-3')).toBe(false);
    expect(isDateString('2026-13-01')).toBe(false);
    expect(isDateString('')).toBe(false);
    expect(isDateString(20261212)).toBe(false);
  });

  it('只接受 24 小时制 HH:mm', () => {
    expect(isTimeString('00:00')).toBe(true);
    expect(isTimeString('23:59')).toBe(true);
    expect(isTimeString('24:00')).toBe(false);
    expect(isTimeString('9:30')).toBe(false);
    expect(isTimeString('09:60')).toBe(false);
    expect(isTimeString(930)).toBe(false);
  });
});

describe('meetCodeFor', () => {
  it('结果稳定且为四位数字', () => {
    expect(meetCodeFor('action-1')).toMatch(/^\d{4}$/);
    expect(meetCodeFor('action-1')).toBe(meetCodeFor('action-1'));
    expect(meetCodeFor('action-1')).not.toBe(meetCodeFor('action-2'));
  });
});
