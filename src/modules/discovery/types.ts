export type DiscoveryPoint = { lng: number; lat: number };

/**
 * 行动卡中参与顺路计算的最小结构化子集。
 * 字段类型刻意保持宽松（联合类型统一为 string），App 里的 ActionItem 可以直接传入。
 * point 与 locationPoint 二者取其一即可，后者用于兼容 ActionItem 既有的坐标字段名。
 */
export type DiscoveryAction = {
  id: string;
  title: string;
  category: string;
  date: string;
  time: string;
  location: string;
  point?: DiscoveryPoint | null;
  locationPoint?: DiscoveryPoint | null;
};

export type CommuteResult = {
  actionId: string;
  minutes: number;
  km: number;
  source: 'route' | 'estimate';
  mode: 'driving' | 'walking';
};
