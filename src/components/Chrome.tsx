/**
 * 应用外框导航：桌面侧栏、顶部 Header、移动端底部导航。
 * 从 App.tsx 抽出来的纯展示组件，当前视图与跳转全部由 props 传入。
 */
import { BookOpen, Compass, Download, Flag, Info, Plus, Route, UserRound } from 'lucide-react';
import type { View } from '../lib/types';
import { Avatar } from './ActionCard';

export function AppRail({ view, onHome, onPublish, onGuide, onMe, onEvents, onAbout }: { view: View; onHome: () => void; onPublish: () => void; onGuide: () => void; onMe: () => void; onEvents: () => void; onAbout: () => void }) {
  const eventsActive = view === 'events' || view === 'event';
  const items = [
    { key: 'home', label: '行动广场', icon: Compass, active: view === 'home', action: onHome },
    { key: 'publish', label: '发起同路', icon: Plus, active: view === 'publish', action: onPublish },
    { key: 'events', label: '行动局', icon: Flag, active: eventsActive, action: onEvents },
    { key: 'me', label: '我的同路', icon: UserRound, active: view === 'me', action: onMe },
  ];
  return (
    <aside className="app-rail" aria-label="应用导航">
      <button className="rail-brand" onClick={onHome} aria-label="同路首页">
        <span className="rail-brand-mark"><Route size={20} /></span>
        <span>同路<small>TOGETHER, CAMPUS.</small></span>
      </button>
      <nav className="rail-nav">
        {items.map(({ key, label, icon: Icon, active, action }) => (
          <button key={key} className={active ? 'active' : ''} onClick={action} aria-current={active ? 'page' : undefined}>
            <Icon size={18} /><span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="rail-foot">
        <button className="rail-sub" onClick={onGuide}><BookOpen size={16} />同行手册</button>
        <button className="rail-sub" onClick={onAbout}><Info size={16} />项目说明</button>
        <span className="rail-chip"><span />交互原型 · 本地数据</span>
      </div>
    </aside>
  );
}

export function Header({ view, onHome, onPublish, onGuide, onMe, onEvents }: { view: View; onHome: () => void; onPublish: () => void; onGuide: () => void; onMe: () => void; onEvents: () => void }) {
  const eventsActive = view === 'events' || view === 'event';
  return (
    <header className="site-header"><div className="header-inner page-shell"><button className="brand" onClick={onHome} aria-label="同路首页"><span className="brand-mark"><Route size={23} /></span><span className="brand-name">同路<small>TOGETHER, CAMPUS.</small></span></button><nav className="desktop-nav" aria-label="主导航"><button className={view === 'home' ? 'active' : ''} onClick={onHome} aria-current={view === 'home' ? 'page' : undefined}>行动广场</button><button className={view === 'publish' ? 'active' : ''} onClick={onPublish} aria-current={view === 'publish' ? 'page' : undefined}>发起同路</button><button className={eventsActive ? 'active' : ''} onClick={onEvents} aria-current={eventsActive ? 'page' : undefined}>行动局</button><button className={view === 'me' ? 'active' : ''} onClick={onMe} aria-current={view === 'me' ? 'page' : undefined}>我的同路</button><button onClick={onGuide}>同行手册</button></nav><div className="header-right"><span className="prototype-chip"><span />交互原型</span><a className="header-install" href="/download/tonglu.zip" download="tonglu.zip" title="下载同路应用离线包（204KB）"><Download size={16} /><span>下载</span></a><button className={`profile-button ${view === 'me' ? 'active' : ''}`} onClick={onMe} aria-label="我的同路" aria-current={view === 'me' ? 'page' : undefined}><Avatar initials="我" small /></button></div></div></header>
  );
}

export function MobileNav({ view, onHome, onPublish, onEvents, onMe }: { view: View; onHome: () => void; onPublish: () => void; onEvents: () => void; onMe: () => void }) {
  const eventsActive = view === 'events' || view === 'event';
  return <nav className="mobile-nav" aria-label="移动端主导航"><button className={view === 'home' ? 'active' : ''} onClick={onHome} aria-current={view === 'home' ? 'page' : undefined}><Compass size={21} /><span>广场</span></button><button className={eventsActive ? 'active' : ''} onClick={onEvents} aria-current={eventsActive ? 'page' : undefined}><Flag size={21} /><span>行动局</span></button><button className={view === 'publish' ? 'active publish-mobile' : 'publish-mobile'} onClick={onPublish} aria-current={view === 'publish' ? 'page' : undefined}><Plus size={23} /><span>发起</span></button><button className={view === 'me' ? 'active' : ''} onClick={onMe} aria-current={view === 'me' ? 'page' : undefined}><UserRound size={21} /><span>我的</span></button></nav>;
}
