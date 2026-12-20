import type { CommuteResult, DiscoveryPoint } from './types';

const EARTH_RADIUS_KM = 6371.0088;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CONCURRENCY = 3;
const ROUTE_TIMEOUT_MS = 6000;
const DETOUR_FACTOR = 1.35;
const ESTIMATE_SPEED_KMH = 20;

type CachedRoute = { minutes: number; km: number; at: number };
const routeCache = new Map<string, CachedRoute>();

type DrivingRoute = { distance?: number; time?: number };
type DrivingResult = { routes?: DrivingRoute[] };
type DrivingInstance = {
  search: (
    start: [number, number],
    end: [number, number],
    callback: (status: string, result: DrivingResult) => void,
  ) => void;
};
type AmapDrivingNamespace = {
  Driving?: new (options?: { policy?: number }) => DrivingInstance;
  DrivingPolicy?: { LEAST_TIME?: number };
};

let drivingNamespacePromise: Promise<AmapDrivingNamespace | null> | null = null;

// 与 Amap.tsx 保持同一判断，但不引入其模块，避免地图代码被打进首屏包。
const amapConfigured = Boolean(
  (import.meta.env.VITE_AMAP_KEY ?? '').trim() && (import.meta.env.VITE_AMAP_SECURITY_CODE ?? '').trim(),
);

function loadDrivingNamespace(): Promise<AmapDrivingNamespace | null> {
  if (!amapConfigured) return Promise.resolve(null);
  if (drivingNamespacePromise) return drivingNamespacePromise;
  // 高德模块按需拉取，不进入首屏包；未配置时直接短路。
  drivingNamespacePromise = import('../../Amap')
    .then((mod) => {
      if (!mod.amapConfigured) return null;
      return mod.loadAmapWithPlugins(['AMap.Driving'])
        .then((api) => {
          const namespace = api as unknown as AmapDrivingNamespace;
          return typeof namespace.Driving === 'function' ? namespace : null;
        });
    })
    .catch(() => null)
    .then((namespace) => {
      if (!namespace) drivingNamespacePromise = null;
      return namespace;
    });
  return drivingNamespacePromise;
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function isValidPoint(point: DiscoveryPoint | null | undefined): point is DiscoveryPoint {
  return Boolean(point) && Number.isFinite(point!.lng) && Number.isFinite(point!.lat);
}

function coordinateKey(point: DiscoveryPoint) {
  return `${point.lng.toFixed(4)},${point.lat.toFixed(4)}`;
}

function routeKey(origin: DiscoveryPoint, target: DiscoveryPoint) {
  return `${coordinateKey(origin)}>${coordinateKey(target)}`;
}

function readCache(origin: DiscoveryPoint, target: DiscoveryPoint) {
  const hit = routeCache.get(routeKey(origin, target));
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    routeCache.delete(routeKey(origin, target));
    return null;
  }
  return hit;
}

function writeCache(origin: DiscoveryPoint, target: DiscoveryPoint, value: { minutes: number; km: number }) {
  routeCache.set(routeKey(origin, target), { ...value, at: Date.now() });
}

function haversineKm(a: DiscoveryPoint, b: DiscoveryPoint) {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 直线估算：距离按 haversine × 1.35 折算，时长按 20 km/h 车速折算。 */
function estimateCommute(origin: DiscoveryPoint, target: DiscoveryPoint) {
  const km = round1(haversineKm(origin, target) * DETOUR_FACTOR);
  const minutes = Math.max(1, Math.round((km / ESTIMATE_SPEED_KMH) * 60));
  return { km, minutes };
}

function estimateResult(origin: DiscoveryPoint, target: { id: string; point: DiscoveryPoint }): CommuteResult {
  const value = estimateCommute(origin, target.point);
  return { actionId: target.id, minutes: value.minutes, km: value.km, source: 'estimate', mode: 'driving' };
}

function searchDriving(
  namespace: AmapDrivingNamespace,
  origin: DiscoveryPoint,
  target: DiscoveryPoint,
): Promise<{ minutes: number; km: number } | null> {
  const Driving = namespace.Driving;
  if (!Driving) return Promise.resolve(null);
  const policy = namespace.DrivingPolicy?.LEAST_TIME;
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => finish(null), ROUTE_TIMEOUT_MS);
    function finish(value: { minutes: number; km: number } | null) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    }
    try {
      const instance = new Driving(policy === undefined ? {} : { policy });
      instance.search([origin.lng, origin.lat], [target.lng, target.lat], (status, result) => {
        if (status !== 'complete') {
          finish(null);
          return;
        }
        const route = result?.routes?.[0];
        const distance = typeof route?.distance === 'number' ? route.distance : Number.NaN;
        const seconds = typeof route?.time === 'number' ? route.time : Number.NaN;
        if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(seconds) || seconds <= 0) {
          finish(null);
          return;
        }
        finish({ km: round1(distance / 1000), minutes: Math.max(1, Math.round(seconds / 60)) });
      });
    } catch {
      finish(null);
    }
  });
}

/**
 * 计算起点到各目标点的驾车时长与距离。
 * 真实结果来自高德地图驾车路径规划；单条失败或超时（6 秒）时降级为直线估算并标记 source。
 * 并发上限 3，成功的真实结果缓存 10 分钟。
 */
export async function routeCommutes(
  origin: DiscoveryPoint,
  targets: { id: string; point: DiscoveryPoint }[],
  signal?: AbortSignal,
): Promise<CommuteResult[]> {
  const order = new Map(targets.map((target, index) => [target.id, index]));
  const sorted = (items: CommuteResult[]) =>
    items.sort((a, b) => (order.get(a.actionId) ?? 0) - (order.get(b.actionId) ?? 0));

  const results: CommuteResult[] = [];
  const queue: { id: string; point: DiscoveryPoint }[] = [];

  for (const target of targets) {
    if (!isValidPoint(target?.point) || !isValidPoint(origin)) continue;
    const cached = readCache(origin, target.point);
    if (cached) {
      results.push({ actionId: target.id, minutes: cached.minutes, km: cached.km, source: 'route', mode: 'driving' });
    } else {
      queue.push(target);
    }
  }

  if (!queue.length) return sorted(results);

  if (!amapConfigured || signal?.aborted) {
    return sorted([...results, ...queue.map((target) => estimateResult(origin, target))]);
  }

  const namespace = await loadDrivingNamespace();
  if (!namespace) {
    return sorted([...results, ...queue.map((target) => estimateResult(origin, target))]);
  }

  const pending = queue.slice();
  const worker = async () => {
    for (;;) {
      const target = pending.shift();
      if (!target) return;
      if (signal?.aborted) {
        results.push(estimateResult(origin, target));
        continue;
      }
      const routed = await searchDriving(namespace, origin, target.point);
      if (routed) {
        writeCache(origin, target.point, routed);
        results.push({ actionId: target.id, minutes: routed.minutes, km: routed.km, source: 'route', mode: 'driving' });
      } else {
        results.push(estimateResult(origin, target));
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => worker()));
  return sorted(results);
}

/** 方位角与同向判定由 bearing.ts 提供，这里保持原有导出路径不变。 */
export { bearingDegrees, deviationDegrees, isSameDirection } from './bearing';
