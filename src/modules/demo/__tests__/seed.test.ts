import { describe, expect, it } from 'vitest';
import { buildDemoActions } from '../seed';

const REQUIRED_TEXT_FIELDS = ['id', 'title', 'description', 'date', 'time', 'location', 'meetingPoint', 'mode'] as const;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

describe('buildDemoActions', () => {
  const now = new Date(2026, 11, 13, 10, 0, 0);

  it('固定返回两张卡：学习成长与运动游戏', () => {
    const actions = buildDemoActions(now);
    expect(actions).toHaveLength(2);
    expect(actions.map((action) => action.category)).toEqual(['学习成长', '运动游戏']);
  });

  it('必填字段齐全且不为空', () => {
    for (const action of buildDemoActions(now)) {
      for (const field of REQUIRED_TEXT_FIELDS) {
        expect(typeof action[field], `${action.id}.${field} 应为字符串`).toBe('string');
        expect(action[field].trim().length, `${action.id}.${field} 不应为空`).toBeGreaterThan(0);
      }
      expect(action.tags.length).toBeGreaterThan(0);
      expect(action.steps.length).toBeGreaterThan(0);
      expect(action.checklist.length).toBeGreaterThan(0);
      expect(action.host.name.trim()).not.toBe('');
      expect(action.host.initials.trim()).not.toBe('');
      expect(action.host.meta.trim()).not.toBe('');
      expect(action.total).toBeGreaterThanOrEqual(2);
      expect(action.total).toBeLessThanOrEqual(5);
      expect(action.current).toBeGreaterThanOrEqual(1);
      expect(action.current).toBeLessThanOrEqual(action.total);
      expect(['lime', 'peach', 'blue', 'lavender']).toContain(action.accent);
      expect(action.joinStatus).toBe('host');
      expect(action.userCreated).toBe(true);
    }
  });

  it('标题与描述都标注「示例」', () => {
    for (const action of buildDemoActions(now)) {
      expect(action.title).toContain('示例');
      expect(action.description).toContain('示例');
    }
  });

  it('日期为 YYYY-MM-DD、时间为 HH:mm，且分别是明天与后天', () => {
    const [study, sport] = buildDemoActions(now);
    expect(study.date).toBe('2026-12-14');
    expect(study.time).toBe('19:00');
    expect(sport.date).toBe('2026-12-15');
    expect(sport.time).toBe('20:30');
    for (const action of [study, sport]) {
      expect(action.date).toMatch(DATE_PATTERN);
      expect(action.time).toMatch(TIME_PATTERN);
      expect(Number.isNaN(new Date(`${action.date}T12:00:00`).getTime())).toBe(false);
    }
  });

  it('locationPoint 有经纬度且在合理范围内', () => {
    for (const action of buildDemoActions(now)) {
      const point = action.locationPoint;
      expect(point).toBeDefined();
      expect(Number.isFinite(point?.lng)).toBe(true);
      expect(Number.isFinite(point?.lat)).toBe(true);
      expect(point?.lng).toBeGreaterThanOrEqual(-180);
      expect(point?.lng).toBeLessThanOrEqual(180);
      expect(point?.lat).toBeGreaterThanOrEqual(-90);
      expect(point?.lat).toBeLessThanOrEqual(90);
      // 武汉一带：两条卡都取 114.364514 / 30.536243 附近的点位。
      expect(point?.lng).toBeGreaterThan(114.3);
      expect(point?.lng).toBeLessThan(114.4);
      expect(point?.lat).toBeGreaterThan(30.5);
      expect(point?.lat).toBeLessThan(30.6);
      expect(point?.address.trim().length).toBeGreaterThan(0);
    }
  });

  it('id 以 demo- 开头且同一次调用内唯一', () => {
    const actions = buildDemoActions(now);
    for (const action of actions) expect(action.id.startsWith('demo-')).toBe(true);
    expect(new Set(actions.map((action) => action.id)).size).toBe(actions.length);
  });

  it('连续调用（同一时刻）不会产生相同 id', () => {
    const first = buildDemoActions(now);
    const second = buildDemoActions(now);
    const ids = [...first, ...second].map((action) => action.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
