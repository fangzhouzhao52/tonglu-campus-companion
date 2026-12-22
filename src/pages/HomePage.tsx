/**
 * 首页：行动广场（筛选 / 搜索 / 排序 / AI 解读）、一句话成卡入口、行动局与附近顺路 teaser。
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
import { getRecommendReasons } from '../lib/remote/api';
import { getRemoteBase } from '../lib/remote/config';
import { ActionCard, Avatar } from '../components/ActionCard';
import { categories, eventTemplates } from '../data/catalog';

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

  function submitIdea(event: FormEvent) {
    event.preventDefault();
    onPublish(idea.trim());
  }

  return (
    <>
      <section className="hero page-shell">
        <div className="hero-copy">
          <div className="eyebrow"><span /> 校园里的轻量同行</div>
          <h1>知道，到做到。<br />只差一个<span>同路的人。</span></h1>
          <p className="hero-description">行动卡，就是一件今天想完成的小事。<br />写清做什么、什么时候、在哪，再找刚好同路的人。</p>
          <div className="hero-start">
            <form className="quick-start hero-quick" onSubmit={submitIdea}>
              <span className="quick-icon"><Sparkles size={20} /></span>
              <input id="quick-idea" value={idea} onChange={(event) => setIdea(event.target.value)} placeholder="你现在想做什么？例如：明天下课去补办校园卡" aria-label="一句话描述你想做的事" />
              <button className="button button-primary" type="submit">发起<ArrowRight size={17} /></button>
            </form>
            <div className="hero-start-foot">
              <a className="text-link" href="#action-square">先看看谁在路上<ArrowRight size={16} /></a>
              <button type="button" className="hero-assist-toggle" onClick={() => setAssistOpen((open) => !open)} aria-expanded={assistOpen}>
                <Sparkles size={14} />{assistOpen ? '收起小助手' : '不会写？让小助手帮你拆'}
              </button>
            </div>
            {assistOpen && <AssistantPanel onUse={(draft) => { try { sessionStorage.setItem('tonglu-assist-draft', JSON.stringify(draft)); } catch { /* 隐私模式下可能不可用，忽略 */ } window.location.hash = '#publish'; }} />}
          </div>
          <div className="hero-proof">
            <div className="avatar-stack"><Avatar initials="林" small /><Avatar initials="周" small /><Avatar initials="陈" small /></div>
            <span>把「改天再说」，变成「一起走吧」</span>
          </div>
        </div>
        <div className="hero-side">
          <div className="route-poster" aria-label="同路行动路线示意图">
            <div className="poster-top"><span>同路行动单</span><span>NO. 001</span></div>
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
            <button type="button" className="route-live" onClick={() => onOpen(routeAction.id)} aria-label={`查看正在出发的行动卡：${routeAction.title}`}>
              <span className="route-live-dot" aria-hidden="true" />
              <span className="route-live-text">
                <small>正在出发 · {formatDate(routeAction.date)} {routeAction.time}</small>
                <strong>{routeAction.title}</strong>
                <span>{routeAction.location} · {routeAction.current}/{routeAction.total} 人</span>
              </span>
              <ArrowUpRight size={16} />
            </button>
          )}
        </div>
      </section>

      <section className="square page-shell" id="action-square">
        <div className="section-heading">
          <div><div className="eyebrow"><span /> 行动广场</div><h2>此刻，谁和你同路？</h2></div>
          <div className="square-count"><strong>{filtered.length.toString().padStart(2, '0')}</strong><span>张行动卡<br />正在等你翻开</span></div>
        </div>
        <div className="demo-notice"><Info size={16} /><span>广场含演示数据；登录云端后，你发布的卡片可跨设备同步。</span></div>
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
              <option value="progress">成团进度优先</option>
              <option value="urgent">时间最紧迫</option>
            </select>
          </div>
          <label className="search-box"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜目标或地点" aria-label="搜索行动卡" />{search && <button onClick={() => setSearch('')} aria-label="清空搜索" type="button"><X size={15} /></button>}</label>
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
              <div className="empty-state"><Search size={30} /><h3>还没找到这张行动卡</h3><p>换个关键词，或者成为第一个发起的人。</p><button className="button button-primary" onClick={() => onPublish(search)}>发起这次同路</button></div>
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
          <div><strong>附近顺路</strong><span>用当前位置算 20 分钟内能到的行动，默认不请求定位。</span></div>
        </div>
        <button type="button" className="text-link" onClick={() => setNearbyOpen((open) => !open)} aria-expanded={nearbyOpen}>
          {nearbyOpen ? '收起' : '展开看看'}<ArrowRight size={16} />
        </button>
      </section>
      {nearbyOpen && <div className="nearby-body"><DiscoverySection actions={actions} onOpen={onOpen} /></div>}
    </>
  );
}
