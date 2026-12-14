import type { DiscoveryPoint } from './types';

/** 与目的地方向相差不超过 60° 视为顺路（同一大方向）。 */
export const SAME_DIRECTION_DEGREES = 60;

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

/** 起点→目标的初始方位角，0 为正北，顺时针递增，返回 0–360 度。 */
export function bearingDegrees(a: DiscoveryPoint, b: DiscoveryPoint): number {
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const dLng = toRadians(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const degrees = (Math.atan2(y, x) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

/** 两个方位角的夹角，返回 0–180 度；输入非法时返回 NaN。 */
export function deviationDegrees(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
  const raw = Math.abs((((a - b) % 360) + 360) % 360);
  return Math.min(raw, 360 - raw);
}

/** 两个方位角相差不超过 60° 视为顺路（同一大方向）。 */
export function isSameDirection(originToActionDeg: number, originToDestinationDeg: number): boolean {
  const deviation = deviationDegrees(originToActionDeg, originToDestinationDeg);
  return Number.isFinite(deviation) && deviation <= SAME_DIRECTION_DEGREES;
}
