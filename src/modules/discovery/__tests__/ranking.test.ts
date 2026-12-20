import { describe, expect, it } from 'vitest';
import { rankCandidates } from '../ranking';
import type { CommuteResult, DiscoveryPoint } from '../types';

const origin: DiscoveryPoint = { lng: 116.3, lat: 39.98 };
/** 正北方向的目的地。 */
const north: DiscoveryPoint = { lng: 116.3, lat: 40.0 };
/** 正东方向的目的地（与正北夹角约 90°，不同向）。 */
const east: DiscoveryPoint = { lng: 116.32, lat: 39.98 };

function candidate(id: string, point: DiscoveryPoint, minutes: number) {
  const result: CommuteResult = { actionId: id, minutes, km: 1, source: 'estimate', mode: 'walking' };
  return { result, origin, point };
}

describe('rankCandidates', () => {
  it('指定目的地时，同向候选排在非同向之前（即使更慢）', () => {
    const ranked = rankCandidates(
      [candidate('east-fast', east, 5), candidate('north-slow', north, 15)],
      north,
    );
    expect(ranked.map((r) => r.actionId)).toEqual(['north-slow', 'east-fast']);
    expect(ranked[0].sameDirection).toBe(true);
    expect(ranked[1].sameDirection).toBe(false);
  });

  it('同向组内按时长升序', () => {
    const ranked = rankCandidates(
      [candidate('a', north, 20), candidate('b', north, 8), candidate('c', north, 12)],
      north,
    );
    expect(ranked.map((r) => r.actionId)).toEqual(['b', 'c', 'a']);
  });

  it('不指定目的地时按纯时长升序', () => {
    const ranked = rankCandidates(
      [candidate('slow', east, 30), candidate('fast', north, 4), candidate('mid', east, 11)],
      null,
    );
    expect(ranked.map((r) => r.actionId)).toEqual(['fast', 'mid', 'slow']);
    expect(ranked.every((r) => r.headingBearing === null && r.deviation === null)).toBe(true);
  });

  it('空列表返回空列表', () => {
    expect(rankCandidates([], north)).toEqual([]);
  });

  it('保留原始算路字段并补齐方位角信息', () => {
    const [item] = rankCandidates([candidate('x', north, 9)], north);
    expect(item.minutes).toBe(9);
    expect(item.km).toBe(1);
    expect(item.source).toBe('estimate');
    expect(typeof item.bearing).toBe('number');
    expect(typeof item.deviation).toBe('number');
  });
});
