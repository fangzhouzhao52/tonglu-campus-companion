/**
 * 我的页面：我发布的 / 我接取的任务筛选、线下场次战报、账户信用入口、成长册与数据同步面板。
 * 从 App.tsx 抽出，列表数据与跳转回调由壳层通过 props 传入。
 */
import { useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Inbox,
  Info,
  ShieldAlert,
} from 'lucide-react';
import type { ActionItem } from '../lib/types';
import { formatDate } from '../lib/utils';
import { loadSessions, recentSessions, sessionDay, sessionMeta, sessionReportText } from '../modules/eventlog';
import type { EventSession } from '../modules/eventlog';
import { receiptHeadline, statusLabel } from '../modules/receipt';
import { SyncPanel } from '../modules/sync';
import { PushPanel } from '../modules/push';
import { DemoPanel } from '../modules/demo';
import { GrowthPanel } from '../modules/growth';
import { Avatar, formatDeadline } from '../components/ActionCard';
import { InstallAppPanel } from '../components/InstallAppPanel';

export function MePage({ actions, unreadCount, onOpen, onHome, onPublish, onInbox, onTrust, onEvents, onToast }: { actions: ActionItem[]; unreadCount: number; onOpen: (id: string) => void; onHome: () => void; onPublish: () => void; onInbox: () => void; onTrust: () => void; onEvents: () => void; onToast: (message: string) => void }) {
  const [tab, setTab] = useState<'all' | 'host' | 'joined' | 'done'>('all');
  const [sessions] = useState<EventSession[]>(() => loadSessions());
  const myActions = actions.filter((action) => action.userCreated || action.joinStatus !== 'none' || action.receipt);
  const hostCount = myActions.filter((action) => action.userCreated || action.joinStatus === 'host').length;
  const joinedCount = myActions.filter((action) => action.joinStatus === 'requested').length;
  const doneCount = myActions.filter((action) => action.receipt && action.receipt.outcome !== 'missed').length;
  const tabs = [
    { key: 'all' as const, label: '全部', count: myActions.length },
    { key: 'host' as const, label: '我发布的', count: hostCount },
    { key: 'joined' as const, label: '我接取的', count: joinedCount },
    { key: 'done' as const, label: '已完成', count: doneCount },
  ];
  const visible = myActions
    .filter((action) => {
      if (tab === 'host') return action.userCreated || action.joinStatus === 'host';
      if (tab === 'joined') return action.joinStatus === 'requested';
      if (tab === 'done') return Boolean(action.receipt && action.receipt.outcome !== 'missed');
      return true;
    })
    .sort((a, b) => Number(Boolean(a.receipt)) - Number(Boolean(b.receipt)) || a.date.localeCompare(b.date));

  async function copySessionReport(item: EventSession) {
    try {
      await navigator.clipboard.writeText(sessionReportText(item));
      onToast('行动战报已复制');
    } catch {
      onToast('浏览器未允许复制，请手动选中战报文本');
    }
  }

  return (
    <section className="me-page page-shell">
      <div className="me-hero">
        <div className="me-identity">
          <Avatar initials="我" />
          <div><span>我的任务</span><h1>我的任务</h1><p>发布出去的、接取到的，都留在这条线上。</p></div>
        </div>
        <div className="me-stats">
          <div><strong>{String(hostCount).padStart(2, '0')}</strong><span>我发布的</span></div>
          <div><strong>{String(joinedCount).padStart(2, '0')}</strong><span>我接取的</span></div>
          <div><strong>{String(doneCount).padStart(2, '0')}</strong><span>已完成</span></div>
        </div>
      </div>
      <div className="zone-head"><div><h2>我的任务</h2></div></div>
      <div className="me-tabs" role="group" aria-label="我的任务筛选">
        {tabs.map((item) => <button key={item.key} className={tab === item.key ? 'active' : ''} onClick={() => setTab(item.key)} aria-pressed={tab === item.key}>{item.label}<small>{item.count}</small></button>)}
      </div>
      {visible.length ? (
        <div className="my-list">
          {visible.map((action) => {
            const status = statusLabel(action);
            const isDone = Boolean(action.receipt && action.receipt.outcome !== 'missed');
            return (
              <button key={action.id} className="my-action" onClick={() => onOpen(action.id)}>
                <div className="my-action-date"><strong>{formatDate(action.date).replace(/周.*$/, '').trim()}</strong><span>{action.time}</span></div>
                <div className="my-action-main">
                  <div className="my-action-top"><span className={`my-status ${isDone ? 'done' : action.joinStatus === 'requested' ? 'joined' : 'host'}`}>{status}</span><span>{action.category}</span></div>
                  <h2>{action.title}</h2>
                  <p>{action.location} · {action.receipt ? action.receipt.note || receiptHeadline(action.receipt) : action.joinStatus === 'requested' ? `已接取 · ${formatDeadline(action.date, action.time)} · 任务清单 ${action.steps.length || 1} 步` : `等待有人接取 · ${formatDeadline(action.date, action.time)}`}</p>
                </div>
                <ArrowRight size={18} />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="my-empty"><Compass size={30} /><h2>这里还没有你的任务</h2><p>先去任务广场接取一个，或者发布自己的第一个任务。</p><div><button className="button button-primary" onClick={onHome}>去任务广场</button><button className="button button-ghost" onClick={onPublish}>发布任务</button></div></div>
      )}
      <section className="me-sessions" aria-label="我的行动局场次">
        <div className="me-sessions-head">
          <div><span>ACTION LAB · 行动局</span><h2>线下场次</h2></div>
          <button className="text-link" onClick={onEvents}>去行动局<ArrowRight size={16} /></button>
        </div>
        {sessions.length ? (
          <div className="me-session-list">
            {recentSessions(sessions, 2).map((item) => (
              <div key={item.id} className="me-session">
                <div className="me-session-top">
                  <strong>{item.templateName}</strong>
                  <button className="me-session-copy" onClick={() => copySessionReport(item)}><Copy size={13} />复制战报</button>
                </div>
                <span>{sessionDay(item.finishedAt)} · {sessionMeta(item)}</span>
                {item.note && <em>“{item.note}”</em>}
              </div>
            ))}
          </div>
        ) : (
          <p className="me-session-empty">还没有场次。行动局跑完一次并安全收尾，战报会出现在这里。</p>
        )}
      </section>
      <section className="me-account" aria-label="账户与信用">
        <div className="zone-head"><div><h2>账户与信用</h2></div></div>
        <div className="me-account-list">
          <button onClick={onInbox}><Inbox size={17} /><span>消息与信用</span>{unreadCount > 0 && <span className="unread-badge" aria-label={`${unreadCount} 条未读消息`}>{unreadCount > 99 ? '99+' : unreadCount}</span>}<ChevronRight size={16} /></button>
          <button onClick={onTrust}><ShieldAlert size={17} /><span>信任与合规</span><ChevronRight size={16} /></button>
        </div>
      </section>
      <details className="me-fold">
        <summary><span>成长册</span><small>每月小结、签名与完成记录</small><ChevronDown size={17} /></summary>
        <div className="me-fold-body"><GrowthPanel actions={myActions} onOpen={onOpen} /></div>
      </details>
      <InstallAppPanel onToast={onToast} />
      <details className="me-fold">
        <summary><span>数据与同步</span><small>云端登录、备份恢复、演示数据与关页提醒，均为可选</small><ChevronDown size={17} /></summary>
        <div className="me-fold-body">
          <p className="me-footnote"><Info size={14} />默认只保存在当前浏览器；连接自建服务并用同一账号登录后，可与你的其他设备同步。</p>
          <SyncPanel onToast={onToast} />
          <DemoPanel onToast={onToast} />
          <PushPanel actions={actions} onToast={onToast} />
        </div>
      </details>
    </section>
  );
}
