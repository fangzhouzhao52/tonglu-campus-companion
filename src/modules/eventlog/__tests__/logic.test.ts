import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../../../lib/__tests__/memoryStorage';
import {
  SESSION_LIMIT,
  SESSION_STORAGE_KEY,
  addSession,
  createSession,
  loadSessions,
  recentSessions,
  sanitizeSession,
  saveSessions,
  sessionDay,
  sessionDuration,
  sessionMeta,
  sessionReportText,
} from '../logic';
import type { EventSession } from '../logic';

const now = new Date('2026-12-14T16:00:00.000Z');

function session(overrides: Partial<EventSession> = {}): EventSession {
  return {
    id: overrides.id ?? 'es-1',
    templateId: overrides.templateId ?? 'cat-mouse',
    templateName: overrides.templateName ?? '猫鼠游戏',
    mode: overrides.mode ?? 'trail',
    startedAt: overrides.startedAt ?? '2026-12-14T15:00:00.000Z',
    finishedAt: overrides.finishedAt ?? '2026-12-14T15:58:00.000Z',
    teamSize: overrides.teamSize ?? 3,
    checkpoints: overrides.checkpoints ?? 3,
    note: overrides.note ?? '',
  };
}

describe('createSession', () => {
  it('补齐默认值并裁剪一句话记录', () => {
    const created = createSession(
      {
        templateId: 'cat-mouse',
        templateName: '猫鼠游戏',
        mode: 'chase',
        note: `  ${'很'.repeat(50)}  `,
      },
      now,
    );
    expect(created.id).toMatch(/^es-/);
    expect(created.mode).toBe('chase');
    expect(created.finishedAt).toBe(now.toISOString());
    expect(created.startedAt).toBe(now.toISOString());
    expect(created.teamSize).toBe(1);
    expect(created.checkpoints).toBe(0);
    expect(created.note).toHaveLength(40);
  });

  it('开始时间晚于结束时回退到结束时间', () => {
    const created = createSession(
      {
        templateId: 'campus-trail',
        templateName: '校园寻迹',
        mode: 'trail',
        startedAt: '2026-12-14T18:00:00.000Z',
        finishedAt: '2026-12-14T17:00:00.000Z',
      },
      now,
    );
    expect(created.startedAt).toBe(created.finishedAt);
  });
});

describe('sanitizeSession', () => {
  it('拒绝缺字段或时间非法的记录', () => {
    expect(sanitizeSession(null)).toBeNull();
    expect(sanitizeSession({ id: 'a' })).toBeNull();
    expect(sanitizeSession({ id: 'a', templateId: 'b' })).toBeNull();
    expect(sanitizeSession({ ...session(), finishedAt: 'not-a-date' })).toBeNull();
  });

  it('回填模板名与人数下限', () => {
    const cleaned = sanitizeSession({
      ...session(),
      templateName: '  ',
      teamSize: 0,
      checkpoints: -2,
      mode: 'unknown',
      note: '  一起跑完  ',
    });
    expect(cleaned).not.toBeNull();
    expect(cleaned?.templateName).toBe('cat-mouse');
    expect(cleaned?.teamSize).toBe(1);
    expect(cleaned?.checkpoints).toBe(0);
    expect(cleaned?.mode).toBe('trail');
    expect(cleaned?.note).toBe('一起跑完');
  });
});

describe('addSession', () => {
  it('按结束时间倒序并去重，最多保留上限条', () => {
    const list: EventSession[] = Array.from({ length: SESSION_LIMIT }, (_, index) =>
      session({ id: `old-${index}`, finishedAt: new Date(now.getTime() - index * 60_000).toISOString() }),
    );
    const next = addSession(list, session({ id: 'fresh', finishedAt: '2026-12-15T09:00:00.000Z' }));
    expect(next[0].id).toBe('fresh');
    expect(next).toHaveLength(SESSION_LIMIT);
    expect(next.some((item) => item.id === list[list.length - 1].id)).toBe(false);

    const replaced = addSession(list, session({ id: 'old-3' }));
    expect(replaced.filter((item) => item.id === 'old-3')).toHaveLength(1);
  });
});

describe('loadSessions / saveSessions', () => {
  it('往返读写并跳过损坏条目', () => {
    const storage = createMemoryStorage();
    expect(loadSessions(storage)).toEqual([]);
    expect(saveSessions([session({ id: 'a' })], storage)).toBeNull();
    expect(loadSessions(storage)).toHaveLength(1);

    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify([session({ id: 'ok' }), { id: 'broken' }, 'x']));
    const loaded = loadSessions(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('ok');
  });

  it('存储不可用时给出提示且不抛错', () => {
    expect(loadSessions(null)).toEqual([]);
    expect(saveSessions([session()], null)).toContain('存储空间不可用');
    const broken = createMemoryStorage();
    broken.setItem(SESSION_STORAGE_KEY, '{oops');
    expect(loadSessions(broken)).toEqual([]);
  });
});

describe('展示与战报文案', () => {
  it('用时按分钟展示', () => {
    expect(sessionDuration(session())).toBe('58 分钟');
    expect(sessionDuration(session({ startedAt: '2026-12-14T14:00:00.000Z' }))).toBe('1 小时 58 分钟');
    expect(sessionDuration(session({ startedAt: '2026-12-14T15:58:00.000Z' }))).toBe('不到 1 分钟');
  });

  it('日期与信息行可读', () => {
    expect(sessionDay('2026-12-14T15:58:00.000Z')).toMatch(/月 \d+ 日 \d{2}:\d{2}/);
    expect(sessionDay('bad')).toBe('日期未知');
    expect(sessionMeta(session())).toBe('寻迹模式 · 3 人 · 3 站');
    expect(sessionMeta(session({ mode: 'chase' }))).toContain('追逐模式');
  });

  it('战报文本包含模板、模式与感受', () => {
    const text = sessionReportText(session({ note: '先把安全边界和队友照顾好' }));
    expect(text).toContain('【同路行动战报】');
    expect(text).toContain('猫鼠游戏（寻迹模式）');
    expect(text).toContain('3 人参与 · 3 个检查点');
    expect(text).toContain('先把安全边界和队友照顾好');
  });

  it('recentSessions 只取最近的几条', () => {
    const list = [
      session({ id: 'a', finishedAt: '2026-12-10T10:00:00.000Z' }),
      session({ id: 'b', finishedAt: '2026-12-12T10:00:00.000Z' }),
      session({ id: 'c', finishedAt: '2026-12-11T10:00:00.000Z' }),
    ];
    expect(recentSessions(list, 2).map((item) => item.id)).toEqual(['b', 'c']);
    expect(recentSessions(list, 0)).toEqual([]);
  });
});
