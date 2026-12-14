import { useEffect, useMemo, useRef, useState } from 'react';
import { Info, LocateFixed, MapPin, Route } from 'lucide-react';
import './discovery.css';
import { routeCommutes } from './commute';
import { useGeolocation } from './geo';
import { rankCandidates } from './ranking';
import type { RankedCandidate } from './ranking';
import type { CommuteResult, DiscoveryAction, DiscoveryPoint } from './types';

type LocatedAction = { action: DiscoveryAction; point: DiscoveryPoint };

/** 目的地选择在 localStorage 里的键，值为行动卡 id。 */
export const HEADING_STORAGE_KEY = 'tonglu-discovery-v1:heading';

const SHORT_TRIP_MINUTES = 20;

function readStoredHeading(): string {
  try {
    return window.localStorage.getItem(HEADING_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function storeHeading(actionId: string) {
  try {
    if (actionId) window.localStorage.setItem(HEADING_STORAGE_KEY, actionId);
    else window.localStorage.removeItem(HEADING_STORAGE_KEY);
  } catch {
    // 隐私模式等写入失败的情况忽略，只是不再记住选择
  }
}

function readPoint(action: DiscoveryAction): DiscoveryPoint | null {
  const value = action.point ?? action.locationPoint ?? null;
  if (!value) return null;
  if (!Number.isFinite(value.lng) || !Number.isFinite(value.lat)) return null;
  if (value.lng < -180 || value.lng > 180 || value.lat < -90 || value.lat > 90) return null;
  return value;
}

function hasPoint(entry: { point: DiscoveryPoint | null }): entry is LocatedAction {
  return entry.point !== null;
}

export function DiscoverySection({
  actions,
  onOpen,
  headingTo,
}: {
  actions: DiscoveryAction[];
  onOpen: (id: string) => void;
  /** 可选：知道自己要去哪里时传入，用方位角判断哪些行动在同一个方向上（顺路）。 */
  headingTo?: DiscoveryPoint;
}) {
  const geo = useGeolocation();
  const [requested, setRequested] = useState(false);
  const [manualOriginId, setManualOriginId] = useState('');
  const [headingId, setHeadingId] = useState(readStoredHeading);
  const [results, setResults] = useState<CommuteResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [runError, setRunError] = useState('');
  const [showCollapsed, setShowCollapsed] = useState(false);
  const runIdRef = useRef(0);
  const manualSelectRef = useRef<HTMLSelectElement>(null);

  const located = useMemo(
    () => actions.map((action) => ({ action, point: readPoint(action) })),
    [actions],
  );
  const pickable = useMemo(() => located.filter(hasPoint), [located]);
  const unlocated = useMemo(() => located.filter((entry) => entry.point === null).map((entry) => entry.action), [located]);
  const actionById = useMemo(
    () => new Map(pickable.map((entry) => [entry.action.id, entry] as const)),
    [pickable],
  );

  // 记住的目的地已经从行动卡里消失时，回退到「不指定」
  useEffect(() => {
    if (headingId && !actionById.has(headingId)) {
      setHeadingId('');
      storeHeading('');
    }
  }, [actionById, headingId]);

  const manualAction = pickable.find((entry) => entry.action.id === manualOriginId)?.action ?? null;
  const manualPoint = manualAction?.point ?? null;
  const origin = manualOriginId ? manualPoint : geo.origin;
  const originLng = origin?.lng;
  const originLat = origin?.lat;
  const originLabel = manualOriginId ? manualAction?.title || '手动选择的行动地点' : '设备定位';

  const headingAction = pickable.find((entry) => entry.action.id === headingId)?.action ?? null;
  const headingPoint = headingAction ? readPoint(headingAction) : null;
  const effectiveHeading = headingPoint ?? headingTo ?? null;

  const ranked = useMemo(() => {
    if (!origin) return [];
    const items = (results ?? []).flatMap((item) => {
      const entry = actionById.get(item.actionId);
      return entry ? [{ result: item, origin, point: entry.point }] : [];
    });
    return rankCandidates(items, effectiveHeading);
  }, [actionById, effectiveHeading, origin, results]);

  const shortTrips = ranked.filter((item) => item.minutes <= SHORT_TRIP_MINUTES);
  const longTrips = ranked.filter((item) => item.minutes > SHORT_TRIP_MINUTES);
  const sameDirectionItems = ranked.filter((item) => item.sameDirection);
  const offDirectionItems = ranked.filter((item) => !item.sameDirection);

  async function execute(originPoint: DiscoveryPoint, excludeId: string) {
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const targets = pickable
      .filter((entry) => entry.action.id !== excludeId)
      .map((entry) => ({ id: entry.action.id, point: entry.point }));
    setRunError('');
    if (!targets.length) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await routeCommutes(originPoint, targets);
      if (runId !== runIdRef.current) return;
      setResults(next);
    } catch {
      if (runId !== runIdRef.current) return;
      setResults(null);
      setRunError('算路请求失败，请稍后重试。定位与本地数据都没有问题时可再点一次按钮。');
    } finally {
      if (runId === runIdRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (!requested) return;
    if (typeof originLng !== 'number' || typeof originLat !== 'number') {
      // 起点丢失（定位失败或已切回设备定位）时，清掉上一轮基于其他起点的结果
      setResults(null);
      return;
    }
    void execute({ lng: originLng, lat: originLat }, manualOriginId);
    // 只在起点坐标或起点来源变化时重算，actions 变化不重复算路
  }, [requested, manualOriginId, originLng, originLat]);

  function startWithDevice() {
    setManualOriginId('');
    setRequested(true);
    setShowCollapsed(false);
    if (geo.status !== 'granted' || !geo.origin) geo.request();
  }

  function chooseManualOrigin(id: string) {
    setRequested(true);
    setShowCollapsed(false);
    setManualOriginId(id);
    if (!id) setResults(null);
  }

  function chooseHeading(id: string) {
    setHeadingId(id);
    storeHeading(id);
    setShowCollapsed(false);
  }

  function renderList(items: RankedCandidate[]) {
    return (
      <ul className="discovery-list">
        {items.map((item) => {
          const entry = actionById.get(item.actionId);
          if (!entry) return null;
          return (
            <li key={item.actionId} className="discovery-item">
              <button type="button" className="discovery-item-main" onClick={() => onOpen(entry.action.id)}>
                <span className="discovery-item-head">
                  <strong>{entry.action.title}</strong>
                  {item.sameDirection && <em className="discovery-badge">顺路</em>}
                </span>
                <span className="discovery-meta">
                  <span><MapPin size={14} />{entry.action.location || '未填写地点'}</span>
                  <span>{[entry.action.date, entry.action.time].filter(Boolean).join(' · ') || '时间待定'}</span>
                </span>
                {item.deviation !== null && (
                  <span className={item.sameDirection ? 'discovery-bearing is-same' : 'discovery-bearing'}>
                    {item.sameDirection ? '同向' : '偏离'} {Math.round(item.deviation)}°
                  </span>
                )}
              </button>
              <span className="discovery-metrics">
                <span><strong>{item.km.toFixed(1)}</strong> 公里</span>
                <span><strong>{Math.round(item.minutes)}</strong> 分钟</span>
                <em className={item.source === 'route' ? 'discovery-source is-route' : 'discovery-source is-estimate'}>
                  {item.source === 'route' ? '实时算路' : '直线估算'}
                </em>
              </span>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section className="discovery page-shell" aria-labelledby="discovery-heading">
      <div className="section-heading">
        <div>
          <div className="eyebrow"><span /> NEARBY ROUTE</div>
          <h2 id="discovery-heading">附近顺路，先算清楚再出发</h2>
        </div>
        {ranked.length > 0 && !loading && (
          <div className="discovery-count"><strong>{shortTrips.length.toString().padStart(2, '0')}</strong><span>个地点在<br />20 分钟车程内</span></div>
        )}
      </div>

      <p className="discovery-lede">以你的真实定位为起点，用高德地图驾车路径规划算出行时长与距离，再按时长排出「20 分钟内可到」的行动卡。</p>

      <div className="discovery-destination">
        <label className="discovery-select">
          <span>我接下来要去</span>
          <select
            value={headingAction ? headingAction.id : ''}
            onChange={(event) => chooseHeading(event.target.value)}
            aria-describedby="discovery-destination-note"
          >
            <option value="">不指定</option>
            {pickable.map((entry) => (
              <option key={entry.action.id} value={entry.action.id}>{entry.action.title}</option>
            ))}
          </select>
        </label>
        <p className="discovery-destination-note" id="discovery-destination-note">
          {headingAction
            ? `已按「${headingAction.title}」的方向标出顺路：与之相差 60° 以内的地点会排在前面，并显示真实角度。`
            : '选择目的地后可标出顺路。'}
        </p>
      </div>

      <div className="discovery-controls">
        <button type="button" className="button button-dark" onClick={startWithDevice} disabled={geo.status === 'locating'}>
          <LocateFixed size={17} />
          {geo.status === 'locating' ? '正在获取当前位置…' : '用当前位置找 20 分钟内顺路'}
        </button>
        <label className="discovery-select">
          <span>或手动选择起点</span>
          <select
            ref={manualSelectRef}
            value={manualOriginId}
            onChange={(event) => chooseManualOrigin(event.target.value)}
          >
            <option value="">使用设备定位</option>
            {pickable.map((entry) => (
              <option key={entry.action.id} value={entry.action.id}>{entry.action.title}</option>
            ))}
          </select>
        </label>
      </div>

      <p className="discovery-origin" role="status">
        {origin
          ? `当前起点：${originLabel || '手动选择的行动地点'}（${origin.lng.toFixed(4)}, ${origin.lat.toFixed(4)}）`
          : '尚未确定起点。点击上方按钮请求设备定位，或从下拉框挑一个已标注坐标的行动作为起点。'}
      </p>

      {(geo.status === 'denied' || geo.status === 'unavailable') && geo.error && (
        <div className="discovery-notice" role="alert">
          <Info size={16} />
          <div>
            <p>{geo.error}</p>
            <div className="discovery-notice-actions">
              {geo.status === 'denied' && (
                <button type="button" className="discovery-link-button" onClick={startWithDevice}>重新请求定位</button>
              )}
              <button type="button" className="discovery-link-button" onClick={() => manualSelectRef.current?.focus()}>改用手动起点</button>
            </div>
          </div>
        </div>
      )}

      {geo.status === 'locating' && (
        <p className="discovery-hint" role="status">正在请求浏览器定位授权，请在弹出的提示里选择允许。</p>
      )}

      {runError && <p className="discovery-notice" role="alert"><Info size={16} /><span>{runError}</span></p>}

      {!requested && (
        <p className="discovery-hint">默认不会请求定位。点击按钮后才向浏览器申请权限；直接从下拉框选起点则不触发任何权限弹窗。</p>
      )}

      {loading && (
        <div className="discovery-loading" role="status">
          <p>正在用高德驾车路径规划计算 {pickable.length - (manualOriginId ? 1 : 0)} 个地点的真实时长…</p>
          <ul className="discovery-list" aria-hidden="true">
            <li className="discovery-skeleton" />
            <li className="discovery-skeleton" />
            <li className="discovery-skeleton" />
          </ul>
        </div>
      )}

      {!loading && requested && results && results.length === 0 && (
        <div className="discovery-empty">
          <Route size={26} />
          <h3>还没有可算路的行动</h3>
          <p>这些行动卡都没有标注坐标。发布行动时在高德地图上选定地点后，就能参与这里的顺路计算。</p>
        </div>
      )}

      {!loading && results && results.length > 0 && (
        <div className="discovery-results">
          {effectiveHeading ? (
            <>
              <section className="discovery-group" aria-labelledby="discovery-same-heading">
                <h3 id="discovery-same-heading">同向顺路<span>{sameDirectionItems.length}</span></h3>
                {sameDirectionItems.length > 0
                  ? renderList(sameDirectionItems)
                  : <p className="discovery-hint">这个方向暂时没有顺路的行动，可以换一个目的地，或展开「不顺路」看看。</p>}
              </section>

              {offDirectionItems.length > 0 && (
                <section className="discovery-group" aria-labelledby="discovery-off-heading">
                  <h3 id="discovery-off-heading">
                    <button
                      type="button"
                      className="discovery-toggle"
                      aria-expanded={showCollapsed}
                      aria-controls="discovery-off-list"
                      onClick={() => setShowCollapsed((value) => !value)}
                    >
                      不顺路<span>{offDirectionItems.length}</span><em className="discovery-toggle-hint">{showCollapsed ? '收起' : '展开'}</em>
                    </button>
                  </h3>
                  <div id="discovery-off-list">{showCollapsed && renderList(offDirectionItems)}</div>
                </section>
              )}
            </>
          ) : (
            <>
              <section className="discovery-group" aria-labelledby="discovery-near-heading">
                <h3 id="discovery-near-heading">20 分钟内可到<span>{shortTrips.length}</span></h3>
                {shortTrips.length > 0 ? renderList(shortTrips) : <p className="discovery-hint">20 分钟内暂时没有合适的地点，展开「更远一些」看看。</p>}
              </section>

              {longTrips.length > 0 && (
                <section className="discovery-group" aria-labelledby="discovery-far-heading">
                  <h3 id="discovery-far-heading">
                    <button
                      type="button"
                      className="discovery-toggle"
                      aria-expanded={showCollapsed}
                      aria-controls="discovery-far-list"
                      onClick={() => setShowCollapsed((value) => !value)}
                    >
                      更远一些<span>{longTrips.length}</span><em className="discovery-toggle-hint">{showCollapsed ? '收起' : '展开'}</em>
                    </button>
                  </h3>
                  <div id="discovery-far-list">{showCollapsed && renderList(longTrips)}</div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {!loading && requested && unlocated.length > 0 && (
        <section className="discovery-group discovery-unlocated" aria-labelledby="discovery-unlocated-heading">
          <h3 id="discovery-unlocated-heading">未标注地点<span>{unlocated.length}</span></h3>
          <ul className="discovery-list">
            {unlocated.map((action) => (
              <li key={action.id} className="discovery-item">
                <button type="button" className="discovery-item-main" onClick={() => onOpen(action.id)}>
                  <span className="discovery-item-head"><strong>{action.title}</strong></span>
                  <span className="discovery-meta">
                    <span><MapPin size={14} />{action.location || '未填写地点'}</span>
                    <span>{[action.date, action.time].filter(Boolean).join(' · ') || '时间待定'}</span>
                  </span>
                </button>
                <span className="discovery-metrics">
                  <em className="discovery-source">无坐标，未参与算路</em>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="discovery-footnote">
        <Info size={14} />
        <span>时长与距离来自高德地图驾车路径规划，会随实时路况变化；标注「直线估算」的条目没有取到真实结果，按直线距离 × 1.35 与 20 km/h 折算，仅作参考，不代表真实路况。</span>
      </p>
    </section>
  );
}
