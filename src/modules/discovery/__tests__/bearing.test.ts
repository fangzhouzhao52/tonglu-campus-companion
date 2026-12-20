import { describe, expect, it } from 'vitest';
import { bearingDegrees, deviationDegrees, isSameDirection } from '../bearing';
import { rankCandidates } from '../ranking';
import type { RankCandidateInput } from '../ranking';

const at = (lng: number, lat: number) => ({ lng, lat });

function candidate(
  actionId: string,
  minutes: number,
  point: { lng: number; lat: number },
  origin = at(0, 0),
): RankCandidateInput {
  return {
    result: { actionId, minutes, km: minutes / 3, source: 'route', mode: 'driving' },
    origin,
    point,
  };
}

describe('bearingDegrees', () => {
  const origin = at(120, 30);

  it('正北返回 0 度', () => {
    expect(bearingDegrees(origin, at(120, 30.01))).toBeCloseTo(0, 6);
  });

  it('正东返回 90 度', () => {
    expect(bearingDegrees(at(0, 0), at(0.01, 0))).toBeCloseTo(90, 6);
  });

  it('正南返回 180 度、正西返回 270 度', () => {
    expect(bearingDegrees(at(0, 0.01), at(0, 0))).toBeCloseTo(180, 6);
    expect(bearingDegrees(at(0.01, 0), at(0, 0))).toBeCloseTo(270, 6);
  });

  it('略偏西的正北方向跨过 0 度边界，落在 350–360 之间', () => {
    const value = bearingDegrees(at(0, 0), at(-0.001, 0.01));
    expect(value).toBeGreaterThan(350);
    expect(value).toBeLessThan(360);
    expect(value).toBeCloseTo(354.3, 1);
  });

  it('任何输入都返回 0–360 的有限值', () => {
    const value = bearingDegrees(origin, at(119.9, 29.9));
    expect(Number.isFinite(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(360);
  });
});

describe('isSameDirection', () => {
  it('相差 0 度视为同向', () => {
    expect(isSameDirection(0, 0)).toBe(true);
    expect(isSameDirection(32, 32)).toBe(true);
  });

  it('±60 度边界内判为同向', () => {
    expect(isSameDirection(60, 0)).toBe(true);
    expect(isSameDirection(0, 60)).toBe(true);
    expect(isSameDirection(300, 0)).toBe(true);
    expect(isSameDirection(70, 10)).toBe(true);
  });

  it('超过 ±60 度判为不顺路', () => {
    expect(isSameDirection(61, 0)).toBe(false);
    expect(isSameDirection(0, 61)).toBe(false);
    expect(isSameDirection(71, 10)).toBe(false);
    expect(isSameDirection(180, 0)).toBe(false);
  });

  it('跨 0 度边界时按最短夹角比较', () => {
    expect(isSameDirection(359, 1)).toBe(true);
    expect(isSameDirection(354, 4)).toBe(true);
    expect(isSameDirection(20, 340)).toBe(true);
    expect(isSameDirection(200, 20)).toBe(false);
  });

  it('非法输入判为不顺路', () => {
    expect(isSameDirection(Number.NaN, 0)).toBe(false);
    expect(isSameDirection(0, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('deviationDegrees 返回 0–180 的夹角', () => {
    expect(deviationDegrees(10, 350)).toBeCloseTo(20, 6);
    expect(deviationDegrees(0, 180)).toBeCloseTo(180, 6);
    expect(deviationDegrees(32, 0)).toBeCloseTo(32, 6);
  });
});

describe('rankCandidates', () => {
  it('未指定目的地时按纯时长升序，且不带角度', () => {
    const ranked = rankCandidates([
      candidate('slow', 18, at(0, 0.05)),
      candidate('fast', 4, at(0.05, 0)),
      candidate('middle', 9, at(0.05, 0.05)),
    ]);

    expect(ranked.map((item) => item.actionId)).toEqual(['fast', 'middle', 'slow']);
    expect(ranked.every((item) => item.deviation === null)).toBe(true);
    expect(ranked.every((item) => item.sameDirection === false)).toBe(true);
  });

  it('指定目的地后同向条目排在前面，组内仍按时长升序', () => {
    const heading = at(0, 0.05); // 正北
    const ranked = rankCandidates(
      [
        candidate('east', 5, at(0.05, 0)),
        candidate('north', 12, at(0, 0.05)),
        candidate('northeast', 8, at(0.05, 0.05)),
      ],
      heading,
    );

    expect(ranked.map((item) => item.actionId)).toEqual(['northeast', 'north', 'east']);
    expect(ranked.map((item) => item.sameDirection)).toEqual([true, true, false]);
    expect(ranked[0].deviation).toBeCloseTo(45, 0);
    expect(ranked[1].deviation).toBeCloseTo(0, 6);
    expect(ranked[2].deviation).toBeCloseTo(90, 6);
    expect(ranked[2].bearing).toBeCloseTo(90, 6);
    expect(ranked[0].headingBearing).toBeCloseTo(0, 6);
  });

  it('跨 0 度边界的目的地也能识别同向', () => {
    const heading = at(-0.001, 0.05); // 略偏西的正北，方位角约 358.9 度
    const ranked = rankCandidates(
      [
        candidate('northwest', 20, at(-0.05, 0.05)),
        candidate('south', 6, at(0, -0.05)),
      ],
      heading,
    );

    expect(ranked[0].actionId).toBe('northwest');
    expect(ranked[0].sameDirection).toBe(true);
    expect(ranked[1].sameDirection).toBe(false);
  });

  it('不修改传入的数组与原顺序', () => {
    const input = [candidate('slow', 18, at(0, 0.05)), candidate('fast', 4, at(0.05, 0))];
    rankCandidates(input, at(0, 0.05));

    expect(input.map((item) => item.result.actionId)).toEqual(['slow', 'fast']);
    expect(input[0].result.minutes).toBe(18);
  });
});
