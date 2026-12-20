/// <reference types="vite/client" />

import { useEffect, useRef, useState } from 'react';
import { load } from '@amap/amap-jsapi-loader';
import { ArrowUpRight, Check, Info, MapPin, Navigation, Search } from 'lucide-react';

export type MapPoint = {
  lng: number;
  lat: number;
  address: string;
};

type LngLatLike = {
  lng?: number;
  lat?: number;
  getLng?: () => number;
  getLat?: () => number;
};

type AmapTip = {
  id?: string;
  name?: string;
  district?: string;
  address?: string | string[];
  location?: LngLatLike;
};

type AmapPoi = {
  id?: string;
  name?: string;
  address?: string | string[];
  location?: LngLatLike;
};

type AmapMarker = {
  setPosition: (position: [number, number]) => void;
};

type AmapPolyline = Record<string, never>;

type AmapMap = {
  add: (overlay: AmapMarker | AmapPolyline) => void;
  remove: (overlay: AmapMarker | AmapPolyline) => void;
  setCenter: (position: [number, number]) => void;
  setFitView: () => void;
  destroy: () => void;
  on: (event: 'click', handler: (event: { lnglat: LngLatLike }) => void) => void;
  off: (event: 'click', handler: (event: { lnglat: LngLatLike }) => void) => void;
};

type AmapApi = {
  Map: new (container: HTMLDivElement, options: { zoom: number; center?: [number, number] }) => AmapMap;
  Marker: new (options: { position: [number, number]; content?: string }) => AmapMarker;
  Polyline: new (options: {
    path: [number, number][];
    strokeColor?: string;
    strokeWeight?: number;
    strokeStyle?: 'solid' | 'dashed';
    strokeDasharray?: number[];
  }) => AmapPolyline;
  AutoComplete: new (options: { city: string }) => {
    search: (keyword: string, callback: (status: string, result: { tips?: AmapTip[] }) => void) => void;
  };
  PlaceSearch: new () => {
    getDetails: (id: string, callback: (status: string, result: { poiList?: { pois?: AmapPoi[] } }) => void) => void;
  };
  Geocoder: new () => {
    getAddress: (position: [number, number], callback: (status: string, result: { regeocode?: { formattedAddress?: string } }) => void) => void;
  };
};

declare global {
  interface Window {
    _AMapSecurityConfig?: { securityJsCode: string };
  }
}

const amapKey = import.meta.env.VITE_AMAP_KEY?.trim() ?? '';
const securityJsCode = import.meta.env.VITE_AMAP_SECURITY_CODE?.trim() ?? '';
export const amapConfigured = Boolean(amapKey && securityJsCode);
let amapPromise: Promise<AmapApi> | null = null;

function loadAmap() {
  if (!amapConfigured) return Promise.reject(new Error('高德地图尚未配置'));
  if (!amapPromise) {
    window._AMapSecurityConfig = { securityJsCode };
    amapPromise = (load({
      key: amapKey,
      version: '2.0',
      plugins: ['AMap.AutoComplete', 'AMap.PlaceSearch', 'AMap.Geocoder'],
    }) as Promise<AmapApi>).catch((error: unknown) => {
      amapPromise = null;
      throw error;
    });
  }
  return amapPromise;
}

export type AmapApiNamespace = Record<string, unknown>;

function pluginLoaded(namespace: AmapApiNamespace, name: string) {
  return Boolean(namespace[name.replace(/^AMap\./, '')]);
}

/**
 * 在已初始化的高德 JSAPI 上按需加载插件（如 AMap.Driving / AMap.Walking / AMap.Geolocation）。
 * 已加载的插件不会重复加载；未配置密钥时直接 reject，由调用方决定降级策略。
 */
export async function loadAmapWithPlugins(plugins: string[]): Promise<AmapApiNamespace> {
  const api = await loadAmap();
  const namespace = api as unknown as AmapApiNamespace;
  const missing = plugins.filter((name) => !pluginLoaded(namespace, name));
  if (!missing.length) return namespace;
  const plugin = (namespace as { plugin?: (names: string[], callback: () => void) => void }).plugin;
  if (typeof plugin !== 'function') return namespace;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('高德插件加载超时'));
    }, 8000);
    try {
      plugin(missing, () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      });
    } catch (error) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(error instanceof Error ? error : new Error('高德插件加载失败'));
    }
  });
  return namespace;
}

function readCoordinates(value?: LngLatLike) {
  if (!value) return null;
  const lng = value.getLng ? value.getLng() : value.lng;
  const lat = value.getLat ? value.getLat() : value.lat;
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return { lng, lat };
}

function textAddress(...parts: (string | string[] | undefined)[]) {
  return parts.filter((part): part is string => typeof part === 'string' && part.trim().length > 0).join('').trim();
}

export function amapNavigationUrl(name: string, point: MapPoint) {
  const params = new URLSearchParams({
    to: `${point.lng},${point.lat},${name}`,
    mode: 'walk',
    src: 'tonglu.campus',
    callnative: '1',
  });
  return `https://uri.amap.com/navigation?${params.toString()}`;
}

function AmapCanvas({ point, onPick }: { point: MapPoint | null; onPick?: (point: { lng: number; lat: number }) => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<AmapMap | null>(null);
  const markerRef = useRef<AmapMarker | null>(null);
  const apiRef = useRef<AmapApi | null>(null);
  const onPickRef = useRef(onPick);
  const pointRef = useRef(point);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    onPickRef.current = onPick;
    pointRef.current = point;
  }, [onPick, point]);

  useEffect(() => {
    if (!amapConfigured || !containerRef.current) return;
    let active = true;
    let map: AmapMap | null = null;
    const clickHandler = (event: { lnglat: LngLatLike }) => {
      const coordinates = readCoordinates(event.lnglat);
      if (coordinates && onPickRef.current) onPickRef.current(coordinates);
    };

    loadAmap().then((api) => {
      if (!active || !containerRef.current) return;
      apiRef.current = api;
      const initialPoint = pointRef.current;
      map = new api.Map(containerRef.current, {
        zoom: initialPoint ? 17 : 11,
        center: initialPoint ? [initialPoint.lng, initialPoint.lat] : undefined,
      });
      mapRef.current = map;
      if (onPickRef.current) map.on('click', clickHandler);
      if (initialPoint) markerRef.current = new api.Marker({ position: [initialPoint.lng, initialPoint.lat] });
      if (markerRef.current) map.add(markerRef.current);
      setReady(true);
    }).catch(() => {
      if (active) setError(onPickRef.current ? '地图暂时不可用，可以直接输入地点名称。' : '地图暂时不可用，可以用下方按钮直接打开高德导航。');
    });

    return () => {
      active = false;
      if (map && onPickRef.current) map.off('click', clickHandler);
      map?.destroy();
      mapRef.current = null;
      markerRef.current = null;
      apiRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !point || !mapRef.current || !apiRef.current) return;
    if (!markerRef.current) markerRef.current = new apiRef.current.Marker({ position: [point.lng, point.lat] });
    markerRef.current.setPosition([point.lng, point.lat]);
    mapRef.current.add(markerRef.current);
    mapRef.current.setCenter([point.lng, point.lat]);
  }, [point, ready]);

  return (
    <div className="amap-canvas-wrap">
      <div ref={containerRef} className="amap-canvas" aria-label={onPick ? '高德地图选点，点击地图可调整位置' : '行动地点高德地图'} />
      {!ready && !error && <div className="amap-state"><MapPin size={20} /><span>正在加载高德地图…</span></div>}
      {error && <div className="amap-state amap-error"><Info size={20} /><span>{error}</span></div>}
    </div>
  );
}

export function LocationPicker({
  value,
  point,
  onChange,
  isJob,
  labelText,
  placeholderText,
}: {
  value: string;
  point: MapPoint | null;
  onChange: (location: string, point: MapPoint | null) => void;
  isJob: boolean;
  /** 覆盖默认标签文案（如跑腿卡的「取货地点 / 送达地点」）。 */
  labelText?: string;
  placeholderText?: string;
}) {
  const apiRef = useRef<AmapApi | null>(null);
  const autoCompleteRef = useRef<InstanceType<AmapApi['AutoComplete']> | null>(null);
  const placeSearchRef = useRef<InstanceType<AmapApi['PlaceSearch']> | null>(null);
  const geocoderRef = useRef<InstanceType<AmapApi['Geocoder']> | null>(null);
  const requestRef = useRef(0);
  const valueRef = useRef(value);
  const selectedValueRef = useRef('');
  const [tips, setTips] = useState<AmapTip[]>([]);
  const [searching, setSearching] = useState(false);
  const [servicesReady, setServicesReady] = useState(false);
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    if (!amapConfigured) return;
    let active = true;
    loadAmap().then((api) => {
      if (!active) return;
      apiRef.current = api;
      autoCompleteRef.current = new api.AutoComplete({ city: '全国' });
      placeSearchRef.current = new api.PlaceSearch();
      geocoderRef.current = new api.Geocoder();
      setServicesReady(true);
    }).catch(() => {
      if (active) setSearchError('地点搜索暂不可用，可以直接手动填写地点。');
    });
    return () => {
      active = false;
      requestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const keyword = value.trim();
    if (!amapConfigured || !servicesReady || !autoCompleteRef.current || keyword.length < 2 || keyword === selectedValueRef.current) {
      setTips([]);
      setSearching(false);
      return;
    }
    const requestId = ++requestRef.current;
    setSearching(true);
    setSearchError('');
    const timer = window.setTimeout(() => {
      autoCompleteRef.current?.search(keyword, (status, result) => {
        if (requestId !== requestRef.current) return;
        setSearching(false);
        if (status === 'complete') {
          setTips((result.tips ?? []).filter((tip) => tip.name && tip.id).slice(0, 6));
          if (!result.tips?.length) setSearchError('没有找到匹配地点，换个关键词试试。');
        } else {
          setTips([]);
          setSearchError('地点搜索没有返回结果，请稍后重试。');
        }
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [value, servicesReady]);

  function changeText(location: string) {
    selectedValueRef.current = '';
    requestRef.current += 1;
    setTips([]);
    setSearchError('');
    onChange(location, null);
  }

  function selectTip(tip: AmapTip) {
    if (!tip.name) return;
    const coordinates = readCoordinates(tip.location);
    const address = textAddress(tip.district, tip.address);
    selectedValueRef.current = tip.name;
    const requestId = ++requestRef.current;
    setTips([]);
    setSearchError('');
    if (coordinates) {
      onChange(tip.name, { ...coordinates, address });
      return;
    }
    if (!tip.id || !placeSearchRef.current) {
      setSearchError('这条提示没有可用坐标，请改选其他结果或直接在地图上选点。');
      return;
    }
    setSearching(true);
    placeSearchRef.current.getDetails(tip.id, (status, result) => {
      if (requestId !== requestRef.current) return;
      setSearching(false);
      const poi = result.poiList?.pois?.[0];
      const poiCoordinates = readCoordinates(poi?.location);
      if (status !== 'complete' || !poiCoordinates) {
        setSearchError('暂未取得该地点坐标，请改选其他结果或直接在地图上选点。');
        return;
      }
      const name = poi?.name || tip.name!;
      selectedValueRef.current = name;
      onChange(name, { ...poiCoordinates, address: textAddress(poi?.address, address) });
    });
  }

  function pickOnMap(coordinates: { lng: number; lat: number }) {
    const currentName = valueRef.current.trim();
    const requestId = ++requestRef.current;
    selectedValueRef.current = currentName || '地图选点';
    onChange(currentName || '地图选点', { ...coordinates, address: '' });
    setTips([]);
    geocoderRef.current?.getAddress([coordinates.lng, coordinates.lat], (status, result) => {
      if (requestId !== requestRef.current || status !== 'complete') return;
      const address = result.regeocode?.formattedAddress?.trim() ?? '';
      if (!address) return;
      const name = valueRef.current.trim();
      const location = name === '地图选点' || !name ? address : name;
      selectedValueRef.current = location;
      onChange(location, { ...coordinates, address });
    });
  }

  const label = labelText ?? (isJob ? '工作地点' : '主要地点');
  const placeholder = placeholderText ?? (isJob ? '搜索可核实的门店或工作场所' : '搜索校园、建筑或公共场所');
  return (
    <div className="field location-picker">
      <span>{label} <b>必填</b>{amapConfigured && <small>搜索真实地点或在地图上选点</small>}</span>
      <div className="input-with-icon location-search-input">
        <MapPin size={18} />
        <input
          value={value}
          onChange={(event) => changeText(event.target.value)}
          placeholder={placeholder}
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={tips.length > 0}
          aria-controls="location-suggestions"
          autoComplete="off"
        />
        {point && <Check size={17} className="location-selected-icon" aria-label="已选定坐标" />}
      </div>
      {!amapConfigured && (
        <div className="amap-config-notice"><Info size={16} /><p>高德地图尚未配置，当前仅保存文字地点。配置 Web 端 JS API Key 与安全密钥后，即可启用真实搜索和地图选点。</p></div>
      )}
      {searching && <p className="location-search-status">正在搜索高德真实地点…</p>}
      {searchError && <p className="location-search-error" role="alert">{searchError}</p>}
      {tips.length > 0 && (
        <div className="location-suggestions" id="location-suggestions" role="listbox" aria-label="高德地点搜索结果">
          {tips.map((tip) => (
            <button type="button" key={tip.id} onClick={() => selectTip(tip)} role="option" aria-selected="false">
              <Search size={16} /><span><strong>{tip.name}</strong><small>{textAddress(tip.district, tip.address) || '查看高德地点详情'}</small></span>
            </button>
          ))}
        </div>
      )}
      {amapConfigured && (
        <div className="location-map-picker">
          <AmapCanvas point={point} onPick={pickOnMap} />
          <p><MapPin size={14} />{point ? `已选 ${point.lng.toFixed(6)}, ${point.lat.toFixed(6)}${point.address ? ` · ${point.address}` : ''}` : '点击地图可直接选点；也可以先搜索，再微调位置。'}</p>
        </div>
      )}
    </div>
  );
}

export function ActionLocationMap({ name, point }: { name: string; point: MapPoint }) {
  const [mapOpen, setMapOpen] = useState(false);
  return (
    <div className="action-location-map">
      {amapConfigured ? (
        <>
          <button type="button" className="map-toggle" onClick={() => setMapOpen((open) => !open)} aria-expanded={mapOpen}>
            地图预览<span>{mapOpen ? '收起' : '展开'}</span>
          </button>
          {mapOpen && <AmapCanvas point={point} />}
        </>
      ) : (
        <div className="amap-config-notice"><Info size={16} /><p>这张行动卡已保存真实坐标。配置高德地图后可查看地图，仍可直接打开高德导航。</p></div>
      )}
      <div className="action-location-map-footer">
        <span><MapPin size={15} />{point.address || `${point.lng.toFixed(6)}, ${point.lat.toFixed(6)}`}</span>
        <a className="button button-dark" href={amapNavigationUrl(name, point)} target="_blank" rel="noreferrer">
          <Navigation size={16} />在高德中导航<ArrowUpRight size={15} />
        </a>
      </div>
    </div>
  );
}

/** 直线距离（公里，保留 1 位小数）：算路不可用时的兜底展示。 */
function directDistanceKm(a: MapPoint, b: MapPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)) * 10) / 10;
}

type WalkingRouteStep = { path?: LngLatLike[] };
type WalkingRoute = { distance?: number; time?: number; steps?: WalkingRouteStep[] };
type WalkingInstance = {
  search: (
    origin: [number, number],
    target: [number, number],
    callback: (status: string, result: { routes?: WalkingRoute[] }) => void,
  ) => void;
};

/** 步行算路：成功返回路线点列与距离/时长；失败或 8 秒超时返回 null，由调用方降级为虚线直线。 */
function searchWalkingRoute(origin: MapPoint, target: MapPoint): Promise<{ path: [number, number][]; km: number; minutes: number } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => finish(null), 8000);
    function finish(value: { path: [number, number][]; km: number; minutes: number } | null) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    }
    loadAmapWithPlugins(['AMap.Walking']).then((namespace) => {
      if (settled) return;
      const Walking = (namespace as { Walking?: new () => WalkingInstance }).Walking;
      if (typeof Walking !== 'function') return finish(null);
      try {
        new Walking().search([origin.lng, origin.lat], [target.lng, target.lat], (status, result) => {
          if (status !== 'complete') return finish(null);
          const route = result?.routes?.[0];
          const distance = typeof route?.distance === 'number' ? route.distance : Number.NaN;
          const seconds = typeof route?.time === 'number' ? route.time : Number.NaN;
          if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(seconds) || seconds <= 0) return finish(null);
          const path: [number, number][] = [];
          for (const step of route?.steps ?? []) {
            for (const point of step.path ?? []) {
              const coordinates = readCoordinates(point);
              if (coordinates) path.push([coordinates.lng, coordinates.lat]);
            }
          }
          finish({ path, km: Math.round((distance / 1000) * 10) / 10, minutes: Math.max(1, Math.round(seconds / 60)) });
        });
      } catch {
        finish(null);
      }
    }).catch(() => finish(null));
  });
}

/**
 * 猫鼠游戏双方位置同图演示：一张图上同时显示猫队与鼠队标记（双方互相可见），
 * 虚线连接并标注两队直线距离。仅渲染演示坐标，不请求设备定位、不做实时轨迹。
 */
export function ChaseTeamsMap({ catPoint, mousePoint }: { catPoint: MapPoint; mousePoint: MapPoint }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!amapConfigured || !containerRef.current) return;
    let active = true;
    let map: AmapMap | null = null;
    loadAmap().then((api) => {
      if (!active || !containerRef.current) return;
      map = new api.Map(containerRef.current, { zoom: 16, center: [catPoint.lng, catPoint.lat] });
      map.add(new api.Marker({ position: [catPoint.lng, catPoint.lat], content: '<div class="errand-map-marker cat">猫</div>' }));
      map.add(new api.Marker({ position: [mousePoint.lng, mousePoint.lat], content: '<div class="errand-map-marker mouse">鼠</div>' }));
      map.add(new api.Polyline({
        path: [[catPoint.lng, catPoint.lat], [mousePoint.lng, mousePoint.lat]],
        strokeColor: '#c0492f',
        strokeWeight: 3,
        strokeStyle: 'dashed',
        strokeDasharray: [6, 8],
      }));
      map.setFitView();
      setReady(true);
    }).catch(() => {
      if (active) setError('地图暂时不可用，双方位置为演示坐标。');
    });
    return () => {
      active = false;
      map?.destroy();
      map = null;
    };
  }, [catPoint.lng, catPoint.lat, mousePoint.lng, mousePoint.lat]);

  if (!amapConfigured) {
    return <div className="amap-config-notice"><Info size={16} /><p>配置高德地图后可同图查看猫鼠双方演示位置；本页不请求真实定位。</p></div>;
  }

  const km = directDistanceKm(catPoint, mousePoint);
  const distanceText = km < 1 ? `${Math.round(km * 1000)} 米` : `${km} 公里`;
  return (
    <div className="errand-route-map chase-teams-map">
      <div className="errand-route-head">
        <span className="errand-route-endpoint"><i className="errand-map-marker cat">猫</i>猫队（演示位置）</span>
        <span className="errand-route-endpoint"><i className="errand-map-marker mouse">鼠</i>鼠队（演示位置）</span>
      </div>
      <div className="amap-canvas-wrap chase-teams-canvas-wrap">
        <div ref={containerRef} className="amap-canvas" aria-label="猫鼠游戏双方位置同图演示" />
        {!ready && !error && <div className="amap-state"><MapPin size={20} /><span>正在加载高德地图…</span></div>}
        {error && <div className="amap-state amap-error"><Info size={20} /><span>{error}</span></div>}
      </div>
      <div className="errand-route-foot">
        <span className="errand-route-summary">两队直线距离约 {distanceText} · 演示坐标，双方互相可见</span>
      </div>
    </div>
  );
}
export function ErrandRouteMap({ pickupName, pickup, dropName, drop }: { pickupName: string; pickup: MapPoint; dropName: string; drop: MapPoint }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<{ km: number; minutes: number | null; real: boolean } | null>(null);

  useEffect(() => {
    if (!amapConfigured || !containerRef.current) return;
    let active = true;
    let map: AmapMap | null = null;

    loadAmap().then(async (api) => {
      if (!active || !containerRef.current) return;
      map = new api.Map(containerRef.current, { zoom: 15, center: [pickup.lng, pickup.lat] });
      map.add(new api.Marker({ position: [pickup.lng, pickup.lat], content: '<div class="errand-map-marker pickup">取</div>' }));
      map.add(new api.Marker({ position: [drop.lng, drop.lat], content: '<div class="errand-map-marker drop">送</div>' }));
      // 先画虚线直线并标注直线距离；真实路线返回后替换为实线
      let line = new api.Polyline({
        path: [[pickup.lng, pickup.lat], [drop.lng, drop.lat]],
        strokeColor: '#3d7a52',
        strokeWeight: 4,
        strokeStyle: 'dashed',
        strokeDasharray: [8, 8],
      });
      map.add(line);
      map.setFitView();
      setReady(true);
      setSummary({ km: directDistanceKm(pickup, drop), minutes: null, real: false });

      const route = await searchWalkingRoute(pickup, drop);
      if (!active || !route || !map) return;
      map.remove(line);
      line = new api.Polyline({
        path: route.path.length >= 2 ? route.path : [[pickup.lng, pickup.lat], [drop.lng, drop.lat]],
        strokeColor: '#3d7a52',
        strokeWeight: 5,
        strokeStyle: 'solid',
      });
      map.add(line);
      map.setFitView();
      setSummary({ km: route.km, minutes: route.minutes, real: true });
    }).catch(() => {
      if (active) setError('地图暂时不可用，可用下方链接打开高德导航。');
    });

    return () => {
      active = false;
      map?.destroy();
      map = null;
    };
  }, [pickup.lng, pickup.lat, drop.lng, drop.lat]);

  if (!amapConfigured) {
    return <div className="amap-config-notice"><Info size={16} /><p>这张跑腿卡已保存取送两点坐标。配置高德地图后可在一张图上查看行动路线，仍可直接打开高德导航。</p></div>;
  }

  return (
    <div className="errand-route-map">
      <div className="errand-route-head">
        <span className="errand-route-endpoint"><i className="errand-map-marker pickup">取</i>{pickupName}</span>
        <span className="errand-route-arrow" aria-hidden="true">→</span>
        <span className="errand-route-endpoint"><i className="errand-map-marker drop">送</i>{dropName}</span>
      </div>
      <div className="amap-canvas-wrap">
        <div ref={containerRef} className="amap-canvas errand-route-canvas" aria-label="取货点到送达点的行动路线图" />
        {!ready && !error && <div className="amap-state"><MapPin size={20} /><span>正在加载高德地图…</span></div>}
        {error && <div className="amap-state amap-error"><Info size={20} /><span>{error}</span></div>}
      </div>
      <div className="errand-route-foot">
        {summary && (
          <span className="errand-route-summary">
            {summary.real
              ? `步行约 ${summary.km} 公里 · 约 ${summary.minutes} 分钟（高德步行规划）`
              : `直线距离约 ${summary.km} 公里（步行路线规划中或暂不可用）`}
          </span>
        )}
        <span className="errand-route-navs">
          <a href={amapNavigationUrl(pickupName, pickup)} target="_blank" rel="noreferrer"><Navigation size={13} />导航到取货点</a>
          <a href={amapNavigationUrl(dropName, drop)} target="_blank" rel="noreferrer"><Navigation size={13} />导航到送达点</a>
        </span>
      </div>
    </div>
  );
}
