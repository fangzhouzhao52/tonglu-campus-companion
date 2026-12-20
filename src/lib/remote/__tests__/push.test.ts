import { describe, expect, it } from 'vitest';
import { base64UrlToUint8Array, buildReminders, REMINDER_LEAD_MS } from '../push';
import type { ActionItem } from '../../types';

function makeAction(id: string, date: string, time: string, title = `行动 ${id}`): ActionItem {
  return {
    id,
    title,
    description: '描述',
    category: '办事同行',
    date,
    time,
    location: '图书馆',
    meetingPoint: '正门',
    current: 1,
    total: 3,
    host: { name: '同路人', initials: '同', meta: '本机' },
    mode: '一起办',
    tags: [],
    steps: [],
    checklist: [],
    accent: 'lime',
    joinStatus: 'none',
  };
}

describe('base64UrlToUint8Array', () => {
  it('解码普通 base64url（含 - 与 _ 替换）', () => {
    // 0xfb 0xff 的 base64 是 +/8=，base64url 写作 -_8
    expect(Array.from(base64UrlToUint8Array('-_8'))).toEqual([251, 255]);
    expect(Array.from(base64UrlToUint8Array('AQAB'))).toEqual([1, 0, 1]);
  });

  it('自动补齐缺失的 = 填充，忽略内部空白', () => {
    expect(Array.from(base64UrlToUint8Array('AQ'))).toEqual([1]);
    expect(Array.from(base64UrlToUint8Array('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(base64UrlToUint8Array(' AQ AB '))).toEqual([1, 0, 1]);
  });

  it('解码 65 字节的 VAPID 公钥长度', () => {
    const bytes = new Uint8Array(65).fill(7);
    const base64 = btoa(Array.from(bytes).map((byte) => String.fromCharCode(byte)).join(''))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    expect(base64UrlToUint8Array(base64)).toHaveLength(65);
  });
});

describe('buildReminders 提醒换算', () => {
  // 固定「现在」：本地时间 2026-12-13 12:00
  const now = new Date(2026, 11, 13, 12, 0, 0).getTime();

  it('把 date + time 换算成开始前 30 分钟的 ISO 时间', () => {
    const reminders = buildReminders([makeAction('a1', '2026-12-13', '14:00', '一起去自习')], now);

    expect(reminders).toEqual([
      { actionId: 'a1', title: '一起去自习', at: new Date(2026, 11, 13, 13, 30, 0).toISOString() },
    ]);
    expect(new Date(reminders[0].at).getTime()).toBe(new Date(2026, 11, 13, 14, 0, 0).getTime() - REMINDER_LEAD_MS);
  });

  it('过滤提醒时间已过去的行动（含正好等于现在）', () => {
    const reminders = buildReminders(
      [
        makeAction('past', '2026-12-13', '11:00'),
        makeAction('edge', '2026-12-13', '12:30'),
        makeAction('future', '2026-12-13', '13:00'),
      ],
      now,
    );

    expect(reminders.map((item) => item.actionId)).toEqual(['future']);
  });

  it('过滤缺时间、时间格式不合法与不存在的日期', () => {
    const reminders = buildReminders(
      [
        makeAction('empty', '2026-12-20', ''),
        makeAction('dash', '待定', '14:00'),
        makeAction('bad-time', '2026-12-20', '25:00'),
        makeAction('bad-date', '2026-02-31', '14:00'),
        makeAction('ok', '2026-12-20', '09:00'),
      ],
      now,
    );

    expect(reminders.map((item) => item.actionId)).toEqual(['ok']);
    expect(reminders[0].at).toBe(new Date(2026, 11, 20, 8, 30, 0).toISOString());
  });

  it('空列表返回空数组，跨天时间也按本地时区换算', () => {
    expect(buildReminders([], now)).toEqual([]);

    const [reminder] = buildReminders([makeAction('midnight', '2026-12-14', '00:10')], now);
    expect(reminder.at).toBe(new Date(2026, 11, 13, 23, 40, 0).toISOString());
  });
});
