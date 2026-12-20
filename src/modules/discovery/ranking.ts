import { bearingDegrees, deviationDegrees, isSameDirection } from './bearing';
import type { CommuteResult, DiscoveryPoint } from './types';

/** 参与排序的单条候选：算路结果 + 起点 + 行动卡地点。 */
export type RankCandidateInput = {
  result: CommuteResult;
  /** 当前起点，用于计算方位角。 */
  origin: DiscoveryPoint;
  /** 行动卡地点。 */
  point: DiscoveryPoint;
};

export type RankedCandidate = CommuteResult & {
  /** 起点→地点的方位角（0 为正北）。 */
  bearing: number;
  /** 起点→目的地的方位角，未指定目的地时为 null。 */
  headingBearing: number | null;
  /** 与目的地方向的夹角（0–180 度），未指定目的地时为 null。 */
  deviation: number | null;
  /** 是否落在目的地 ±60° 的同向范围内。 */
  sameDirection: boolean;
};

/**
 * 顺路优先排序：指定目的地时先按「同向」分组、组内按时长升序，未同向的排在后面；
 * 不指定目的地时保持纯时长升序。
 */
export function rankCandidates(
  items: RankCandidateInput[],
  heading?: DiscoveryPoint | null,
): RankedCandidate[] {
  const ranked = items.map((item) => {
    const bearing = bearingDegrees(item.origin, item.point);
    const headingBearing = heading ? bearingDegrees(item.origin, heading) : null;
    const deviation = headingBearing === null ? null : deviationDegrees(bearing, headingBearing);
    const sameDirection = headingBearing === null ? false : isSameDirection(bearing, headingBearing);
    return { ...item.result, bearing, headingBearing, deviation, sameDirection };
  });

  ranked.sort((a, b) => {
    if (a.sameDirection !== b.sameDirection) return a.sameDirection ? -1 : 1;
    return a.minutes - b.minutes;
  });

  return ranked;
}
