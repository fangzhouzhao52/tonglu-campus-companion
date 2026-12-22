/**
 * 首页：行动广场（筛选 / 搜索 / 排序 / AI 解读）、一句话找卡与一句话成卡入口、行动局与附近顺路 teaser。
 * 从 App.tsx 抽出，只负责展示与回调，不持有全局数据状态。
 */
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Check, Info, Map as MapIcon, Search, Sparkles, X } from 'lucide-react';
import type { ActionItem, Category, PublishInput } from '../lib/types';
import { formatDate } from '../lib/utils';
import { DiscoverySection } from '../modules/discovery';
import { tongluIndex } from '../modules/discovery/tongluIndex';
import { AssistantPanel } from '../modules/assistant/AssistantPanel';
import { getRecommendReasons, matchActionsWithAI } from '../lib/remote/api';
import type { AiMatch } from '../lib/remote/api';
import { getRemoteBase } from '../lib/remote/config';
import { getSession } from '../lib/remote/token';
import { ActionCard, Avatar } from '../components/ActionCard';
import { categories, eventTemplates } from '../data/catalog';

/** 首页「一句话找卡」的结果视图：error 只在请求失败或输入过短时出现，不冒充 AI。 */
type MatchView = {
  query: string;
  source: 'ai' | 'unavailable' | 'error';
  model?: string;
  reason?: string;
  matches: AiMatch[];
};

export function HomePage({
  actions,
  onOpen,
  onPublish,
  onEvents,
}: {
  actions: ActionItem[];
  onOpen: (id: string) => void;
  onPublish: (input?: PublishInput) => void;
  onEvents: () => void;
}) {
  const [category, setCategory] = useState<'全部' | Category>('全部');
  const [search, setSearch] = useState('');
  const [idea, setIdea] = useState('');
  const [assistOpen, setAssistOpen] = useState(false);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'latest' | 'index' | 'progress' | 'urgent'>('latest');
  const [aiReasons, setAiReasons] = useState<Record<string, string>>({});
  const [reasonBusy, setReasonBusy] = useState(false);
  const [reasonMsg, setReasonMsg] = useState('');
  const [match, setMatch] = useState<MatchView | null>(null);
  const [matchBusy, setMatchBusy] = useState(false);
  useEffect(() => {
    setAiReasons({});
    setReasonMsg('');
  }, [category, search, sortBy]);

  /** AI 只解释前 5 张候选卡为什么值得推荐，不改变同路指数排序。 */
  async function explainRecommendations() {
    const candidates = sorted.filter((action) => !tongluIndex(action).expired).slice(0, 5).map((action) => ({
      id: action.id,
      title: action.title,
      category: action.category,
      date: action.date,
      time: action.time,
      location: action.location,
      current: action.current,
      total: action.total,
      score: tongluIndex(action).score,
    }));
    if (!candidates.length) {
      setReasonMsg('当前没有可解读的卡片。');
      return;
    }
    setReasonBusy(true);
    setReasonMsg('');
    try {
      const result = await getRecommendReasons({ intent: search.trim(), candidates });
      if (result.source === 'ai') {
        setAiReasons(result.reasons);
        setReasonMsg(`理由由 AI 大模型（${result.model}）生成，只解释推荐，不改变排序；事实以卡片字段为准。`);
      } else {
        setReasonMsg('服务端未配置 AI 或模型暂时不可用，仍按同路指数规则排序。');
      }
    } catch {
      setReasonMsg('AI 解读请求失败，仍按同路指数规则排序。');
    } finally {
      setReasonBusy(false);
    }
  }
  const filtered = useMemo(() => actions.filter((action) => {
    const categoryMatch = category === '全部' || action.category === category;
    const keyword = search.trim().toLowerCase();
    const searchMatch = !keyword || `${action.title}${action.description}${action.location}${action.tags.join('')}`.toLowerCase().includes(keyword);
    return categoryMatch && searchMatch;
  }), [actions, category, search]);
  const sorted = useMemo(() => {
    const now = new Date();
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'index': {
          const ia = tongluIndex(a, now).score;
          const ib = tongluIndex(b, now).score;
          return ib - ia || b.date.localeCompare(a.date);
        }
        case 'progress': {
          const pa = a.current / a.total;
          const pb = b.current / b.total;
          return pb - pa || b.date.localeCompare(a.date);
        }
        case 'urgent': {
          const da = new Date(`${a.date}T${a.time || '23:59'}:00`).getTime();
          const db = new Date(`${b.date}T${b.time || '23:59'}:00`).getTime();
          return da - db;
        }
        default: // latest
          return b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '');
      }
    });
  }, [filtered, sortBy]);
  const routeActions = useMemo(() => actions.slice(0, 3), [actions]);
  const [routeIndex, setRouteIndex] = useState(0);
  const reduceMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const routeAction = routeActions.length ? routeActions[routeIndex % routeActions.length] : undefined;

  useEffect(() => {
    if (reduceMotion || routeActions.length < 2) return;
    const timer = window.setInterval(() => setRouteIndex((index) => index + 1), 4600);
    return () => window.clearInterval(timer);
  }, [reduceMotion, routeActions.length]);

  /**
   * 一句话找卡：规则先筛资格并按同路指数排序，AI 只在候选里挑出语义相关的 ≤3 张卡并写理由。
   * 没匹配到才引导把这句话直接变成卡（沿用原有发布入口）。
   */
  async function findMatches(event: FormEvent) {
    event.preventDefault();
    const query = idea.trim();
    if (query.length < 2) {
      setMatch({ query, source: 'error', reason: 'TOO_SHORT', matches: [] });
      return;
    }
    // 纯静态预览（未配置云端地址）没有配对接口，沿用原来的发起入口
    if (!getRemoteBase()) {
      onPublish(query);
      return;
    }
    setMatchBusy(true);
    try {
      const result = await matchActionsWithAI(query, getSession()?.token);
      setMatch({
        query,
        source: result.source,
        model: result.source === 'ai' ? result.model : undefined,
        reason: result.source === 'unavailable' ? result.reason : undefined,
        matches: result.matches,
      });
    } catch {
      setMatch({ query, source: 'error', reason: 'REQUEST_FAILED', matches: [] });
    } finally {
      setMatchBusy(false);
    }
  }

  const matchNote = !match
    ? ''
    : match.source === 'ai'
      ? match.matches.length
        ? `AI 大模型（${match.model}）在规则筛过的在架任务里匹配到 ${match.matches.length} 个；理由由模型生成，事实以任务字段为准。`
        : `AI 大模型（${match.model}）在规则筛过的在架任务里没有找到合适的；可以换个说法再试，或直接发布一个任务。`
      : match.source === 'unavailable'
        ? match.reason === 'NO_ELIGIBLE'
          ? '当前没有符合资格的在架任务（非你发布、未接满、未结束、满足信用门槛）。'
          : 'AI 暂不可用，以下是本地关键词与分类规则匹配的结果，未调用大模型。'
        : match.reason === 'TOO_SHORT'
          ? '先写一句你想做什么（至少 2 个字），例如：明天下课去补办校园卡。'
          : '配对请求失败，请稍后再试，或直接发布这个任务。';

  return (
    <>
      <section className="hero page-shell">
        <div className="hero-copy">
          <div className="eyebrow"><span /> 校园里的轻量任务</div>
          <h1>知道，到做到。<br />发个任务，<span>等一个接取的人。</span></h1>
          <p className="hero-description">任务卡，就是一件今天想完成的小事。<br />写清做什么、什么时候、在哪，发出去，等刚好顺路的人接取。</p>
          <div className="hero-start">
            <form className="quick-start hero-quick" onSubmit={findMatches}>
              <span className="quick-icon"><Sparkles size={20} /></span>
              <input id="quick-idea" value={idea} onChange={(event) => setIdea(event.target.value)} placeholder="一句话说想做什么，先找能接取的任务：明天下课去补办校园卡" aria-label="一句话描述你想做的事" />
              <button className="button button-primary" type="submit" disabled={matchBusy}>{matchBusy ? '找任务中…' : '帮我找任务'}<Search size={16} /></button>
            </form>
            {match && (
              <div className="hero-match" role="status" aria-live="polite">
                <div className="hero-match-head">
                  <span className="hero-match-tag">
                    <Sparkles size={13} />
                    {match.source === 'ai'
                      ? `AI 配对 · ${match.model}`
                      : match.source === 'unavailable' && match.matches.length > 0
                        ? '本地规则匹配（非 AI）'
                        : '一句话找任务'}
                  </span>
                  <button type="button" className="hero-match-close" onClick={() => setMatch(null)} aria-label="收起匹配结果"><X size={15} /></button>
                </div>
                {match.matches.length > 0 ? (
                  <>
                    <ul className="hero-match-list">
                      {match.matches.map((item) => {
                        const card = actions.find((action) => action.id === item.id);
                        return (
                          <li key={item.id}>
                            <button type="button" className="hero-match-item" onClick={() => onOpen(item.id)}>
                              <span className="hero-match-title"><strong>{card?.title ?? item.title}</strong><ArrowUpRight size={15} /></span>
                              {card && <span className="hero-match-meta">{card.category} · {formatDate(card.date)} {card.time} · {card.location} · 已接取 {card.current}/{card.total}</span>}
                              <span className="hero-match-reason">{item.reason}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <div className="hero-match-foot-row">
                      <span className="hero-match-foot">{matchNote}</span>
                      <button type="button" className="hero-match-publish" onClick={() => onPublish(match.query)}>都不合适？直接发布<ArrowRight size={14} /></button>
                    </div>
                  </>
                ) : (
                  <div className="hero-match-empty">
                    <p>{matchNote}</p>
                    {match.reason !== 'TOO_SHORT' && (
                      <button type="button" className="button button-primary" onClick={() => onPublish(match.query)}>发布这个任务<ArrowRight size={16} /></button>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="hero-start-foot">
              <a className="text-link" href="#action-square">先看看有哪些任务<ArrowRight size={16} /></a>
              <button type="button" className="hero-assist-toggle" onClick={() => setAssistOpen((open) => !open)} aria-expanded={assistOpen}>
                <Sparkles size={14} />{assistOpen ? '收起小助手' : '不会写？让小助手帮你拆'}
              </button>
            </div>
            {assistOpen && <AssistantPanel onUse={(draft) => { try { sessionStorage.setItem('tonglu-assist-draft', JSON.stringify(draft)); } catch { /* 隐私模式下可能不可用，忽略 */ } window.location.hash = '#publish'; }} />}
          </div>
          <div className="hero-proof">
            <div className="avatar-stack"><Avatar initials="林" small /><Avatar initials="周" small /><Avatar initials="陈" small /></div>
            <span>把「改天再说」，变成「发个任务，一起完成」</span>
          </div>
        </div>
        <div className="hero-side">
          <div className="route-poster" aria-label="同路任务路线示意图">
            <div className="poster-top"><span>同路任务单</span><span>NO. 001</span></div>
            <div className="poster-title">今天，<br />一起把事办了。</div>
            <svg className="route-line" viewBox="0 0 430 210" fill="none" aria-hidden="true">
              <path d="M35 164C88 170 79 70 145 80C210 90 179 183 251 159C321 136 269 45 393 45" stroke="currentColor" strokeWidth="2.5" strokeDasharray="7 8" />
              <circle cx="35" cy="164" r="8" fill="currentColor" />
              <circle cx="145" cy="80" r="7" fill="#E6EFC9" stroke="#F6F5EF" strokeWidth="4" />
              <circle cx="393" cy="45" r="11" fill="#D9ED9C" stroke="#F6F5EF" strokeWidth="4" />
              <circle cx="35" cy="164" r="6" fill="#D9ED9C" stroke="#1C2721" strokeWidth="3">
                {!reduceMotion && <animateMotion dur="16s" repeatCount="indefinite" path="M35 164C88 170 79 70 145 80C210 90 179 183 251 159C321 136 269 45 393 45" />}
              </circle>
            </svg>
            <div className="route-label label-start"><span>01</span><div><strong>各自准备</strong><small>带上问题与材料</small></div></div>
            <div className="route-label label-mid"><span>02</span><div><strong>大厅碰头</strong><small>14:20 · 不用破冰</small></div></div>
            <div className="route-label label-end"><Check size={16} /><div><strong>一起完成</strong><small>然后各自回到生活</small></div></div>
          </div>
          {routeAction && (
            <button type="button" className="route-live" onClick={() => onOpen(routeAction.id)} aria-label={`查看进行中的任务：${routeAction.title}`}>
              <span className="route-live-dot" aria-hidden="true" />
              <span className="route-live-text">
                <small>进行中 · {formatDate(routeAction.date)} {routeAction.time}</small>
                <strong>{routeAction.title}</strong>
                <span>{routeAction.location} · 已接取 {routeAction.current}/{routeAction.total}</span>
              </span>
              <ArrowUpRight size={16} />
            </button>
          )}
        </div>
      </section>

      <section className="square page-shell" id="action-square">
        <div className="section-heading">
          <div><div className="eyebrow"><span /> 任务广场</div><h2>此刻，有哪些任务等你接取？</h2></div>
          <div className="square-count"><strong>{filtered.length.toString().padStart(2, '0')}</strong><span>个任务<br />正在等你接取</span></div>
        </div>
        <div className="demo-notice"><Info size={16} /><span>广场含演示数据；登录云端后，你发布的任务可跨设备同步。</span></div>
        <div className="filter-bar">
          <div className="category-filters">
            {(['全部', ...categories.map((item) => item.name)] as const).map((item) => (
              <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)} aria-pressed={category === item}>{item}</button>
            ))}
          </div>
          <div className="sort-selector">
            <MapIcon size={14} />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label="排序方式">
              <option value="latest">最新发布</option>
              <option value="index">同路指数优先</option>
              <option value="progress">接取进度优先</option>
              <option value="urgent">截止时间最近</option>
            </select>
          </div>
          <label className="search-box"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜任务或地点" aria-label="搜索任务" />{search && <button onClick={() => setSearch('')} aria-label="清空搜索" type="button"><X size={15} /></button>}</label>
          {getRemoteBase() && (
            <button type="button" className="ai-reason-button" onClick={explainRecommendations} disabled={reasonBusy}>
              <Sparkles size={15} />{reasonBusy ? 'AI 解读中…' : 'AI 解读推荐'}
            </button>
          )}
        </div>
        {reasonMsg && <p className="ai-reason-note">{reasonMsg}</p>}

        <div className="square-layout">
          <div>
            {sorted.length ? (
              <div className="action-grid">{sorted.map((action) => <ActionCard key={action.id} action={action} onOpen={onOpen} reason={aiReasons[action.id]} />)}</div>
            ) : (
              <div className="empty-state"><Search size={30} /><h3>还没找到这个任务</h3><p>换个关键词，或者成为第一个发布的人。</p><button className="button button-primary" onClick={() => onPublish(search)}>发布任务</button></div>
            )}
          </div>
        </div>
      </section>

      <div className="zone-head page-shell"><div><h2>更多同路方式</h2></div></div>
      <section className="lab-teaser page-shell">
        <div className="lab-teaser-copy">
          <div className="eyebrow"><span />行动局</div>
          <h2>想玩大一点的？去行动局。</h2>
          <p>猫鼠游戏、校园寻迹、社团闯关，共用一套安全与战报底座。</p>
          <button className="text-link" onClick={onEvents}>进入行动局<ArrowRight size={17} /></button>
        </div>
        <div className="lab-teaser-cards">
          {eventTemplates.slice(0, 3).map((template) => {
            const Icon = template.icon;
            return (
              <button key={template.id} className={`lab-mini-card accent-${template.accent}`} onClick={onEvents}>
                <span className="lab-mini-icon"><Icon size={19} /></span>
                <span><strong>{template.name}</strong><small>{template.tagline}</small></span>
                {template.flagship && <em>旗舰</em>}
              </button>
            );
          })}
          <button className="lab-more" onClick={onEvents}>查看全部模板<ArrowRight size={16} /></button>
        </div>
      </section>

      <section className="nearby-teaser page-shell">
        <div className="nearby-teaser-text">
          <MapIcon size={19} />
          <div><strong>附近顺路</strong><span>用当前位置算 20 分钟内能到的任务，默认不请求定位。</span></div>
        </div>
        <button type="button" className="text-link" onClick={() => setNearbyOpen((open) => !open)} aria-expanded={nearbyOpen}>
          {nearbyOpen ? '收起' : '展开看看'}<ArrowRight size={16} />
        </button>
      </section>
      {nearbyOpen && <div className="nearby-body"><DiscoverySection actions={actions} onOpen={onOpen} /></div>}
    </>
  );
}
