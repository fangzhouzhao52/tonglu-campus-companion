import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Route,
} from 'lucide-react';
import type {
  ActionItem,
  PublishInput,
  Receipt,
  View,
} from './lib/types';
import { receiptText } from './modules/receipt';
import { routeFromHash } from './lib/utils';
import { loadActions, saveActions } from './lib/storage';
import { InboxPage } from './modules/fulfillment';
import { appendMessage, appendReceiptCredits, loadFulfillment, mergeCreditEvents } from './modules/fulfillment/store';
import { CREDIT_RULES, CREDIT_RULE_LABELS, computeCredit, creditTierKey } from './modules/fulfillment/logic';
import { TrustCenterPage, addReport, filterBlocked } from './modules/trust';
import type { ReportReason } from './modules/trust';
import { AboutPage } from './modules/about';
import { confirmParticipant, markCounterpartViolation, sendReport, submitActionReceipt } from './lib/remote/api';
import type { CounterpartViolation } from './lib/remote/api';
import { getRemoteBase } from './lib/remote/config';
import { getSession } from './lib/remote/token';
import { syncNow } from './lib/remote/sync';
import { joinAction as joinRemoteAction, listThread, type ThreadMessage } from './lib/remote/threads';
import { countUnread, getReadMap, latestFromOthers, markThreadRead } from './modules/threads/unread';
import { applyUpdate, onUpdateAvailable } from './pwa';
import { AppRail, Header, MobileNav } from './components/Chrome';
import { DetailPage } from './pages/DetailPage';
import { HomePage } from './pages/HomePage';
import { PublishPage } from './pages/PublishPage';
import { MePage } from './pages/MePage';
import { EventDetailPage, EventsPage } from './pages/EventsPage';
import { GuideModal, JoinModal, ReportModal } from './components/Modals';

import { demoActions, eventTemplates } from './data/catalog';
//




export default function App() {
  const initialRoute = routeFromHash();
  const [actions, setActions] = useState<ActionItem[]>(() => loadActions(demoActions));
  const [view, setView] = useState<View>(initialRoute.view);
  const [selectedId, setSelectedId] = useState(initialRoute.view === 'event' ? demoActions[0].id : initialRoute.id ?? demoActions[0].id);
  const [selectedEventId, setSelectedEventId] = useState(initialRoute.view === 'event' ? initialRoute.id ?? 'cat-mouse' : 'cat-mouse');
  const [publishInput, setPublishInput] = useState<PublishInput>('');
  const [guideOpen, setGuideOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [copied, setCopied] = useState(false);
  const [reportTarget, setReportTarget] = useState<ActionItem | null>(null);
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => onUpdateAvailable(() => setUpdateReady(true)), []);

  useEffect(() => {
    function reloadFromStorage() {
      setActions(loadActions(demoActions));
    }
    window.addEventListener('tonglu:actions-synced', reloadFromStorage);
    return () => window.removeEventListener('tonglu:actions-synced', reloadFromStorage);
  }, []);

  useEffect(() => {
    if (saveActions(actions)) setToast('浏览器存储空间不可用，本次改动只在当前页面生效');
  }, [actions]);

  useEffect(() => {
    function syncRoute() {
      const route = routeFromHash();
      setView(route.view);
      if (route.id && route.view === 'detail') setSelectedId(route.id);
      if (route.id && route.view === 'event') setSelectedEventId(route.id);
      setJoinOpen(false);
      if (window.location.hash === '#action-square') {
        window.requestAnimationFrame(() => document.getElementById('action-square')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        return;
      }
      window.scrollTo({ top: 0 });
    }
    window.addEventListener('hashchange', syncRoute);
    return () => window.removeEventListener('hashchange', syncRoute);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const selectedAction = actions.find((action) => action.id === selectedId) ?? actions[0];
  const selectedEvent = eventTemplates.find((template) => template.id === selectedEventId) ?? eventTemplates[0];

  useEffect(() => {
    if (view === 'detail' && selectedAction) document.title = `${selectedAction.title}｜同路`;
    else if (view === 'publish') document.title = '发布任务｜同路';
    else if (view === 'me') document.title = '我的任务｜同路';
    else if (view === 'events') document.title = '行动局｜同路';
    else if (view === 'event') document.title = `${selectedEvent.name}｜同路行动局`;
    else if (view === 'inbox') document.title = '消息与信用｜同路';
    else if (view === 'trust') document.title = '信任与合规｜同路';
    else if (view === 'about') document.title = '项目说明｜同路';
    else document.title = '同路｜校园同行，从此简单';
  }, [view, selectedAction, selectedEvent]);

  function goHome() {
    setView('home');
    window.location.hash = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goPublish(input: PublishInput = '') {
    setPublishInput(input);
    setView('publish');
    window.location.hash = 'publish';
    window.scrollTo({ top: 0 });
  }

  function goDetail(id: string) {
    setSelectedId(id);
    setView('detail');
    setCopied(false);
    window.location.hash = `action/${id}`;
    window.scrollTo({ top: 0 });
  }

  function goMe() {
    setView('me');
    window.location.hash = 'me';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goEvents() {
    setView('events');
    window.location.hash = 'events';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goEvent(id: string) {
    setSelectedEventId(id);
    setView('event');
    window.location.hash = `event/${id}`;
    window.scrollTo({ top: 0 });
  }

  function goInbox() {
    setView('inbox');
    window.location.hash = 'inbox';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goAbout() {
    setView('about');
    window.location.hash = 'about';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goTrust() {
    setView('trust');
    window.location.hash = 'trust';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function patchAction(id: string, patch: Partial<ActionItem>) {
    setActions((current) => current.map((action) => action.id === id ? { ...action, ...patch } : action));
  }

  function submitReport(reason: ReportReason, detail: string) {
    if (!reportTarget) return;
    const target = reportTarget;
    const trimmed = detail.trim();
    addReport({ target: target.id, targetTitle: target.title, reason, detail: trimmed });
    setReportTarget(null);
    const session = getSession();
    if (!session) {
      setToast('举报已保存在本机；登录云端同步后才会提交到服务端');
      return;
    }
    sendReport(session.token, { target: target.id, targetTitle: target.title, reason, detail: trimmed })
      .then((result) => setToast(`举报已提交到服务端：${result.note}`))
      .catch(() => setToast('举报已保存在本机，但提交到服务端失败，请稍后重试'));
  }

  /** 跑腿违规只能由对方标记，扣分记在对方名下；本机无法扣他人分，未登录时只留一条本机线索。 */
  async function markViolation(type: CounterpartViolation, reason: string) {
    const action = selectedAction;
    const note = reason.trim().slice(0, 200);
    const label = CREDIT_RULE_LABELS[type];
    const session = getSession();
    if (!session || !getRemoteBase()) {
      appendMessage(action.id, 'system', `想标记「${label}」，但没有登录云端，未提交${note ? `（说明：${note}）` : ''}。本机无法扣减他人信用分。`);
      setToast('标记对方违约需要登录云端：本机无法扣他人信用分，已把这条记录留在本机线程');
      return;
    }
    try {
      const result = await markCounterpartViolation(session.token, action.id, type, note);
      appendMessage(action.id, 'system', `已标记「${label}」，${CREDIT_RULES[type]} 分记在对方名下，对方当前 ${result.score} 分；如有异议可申诉，成立后撤销。`);
      setToast(`已提交到服务端：${label} ${CREDIT_RULES[type]} 分记在对方名下，对方可申诉`);
    } catch (error) {
      setToast(`标记未成功：${error instanceof Error ? error.message : '请稍后重试'}`);
    }
  }

  function publishAction(action: ActionItem) {
    // 发布前本地预检，与服务端分级拦截一致；服务端仍会二次校验。
    const myEvents = loadFulfillment().events;
    const my = computeCredit(myEvents);
    const tier = creditTierKey(my);
    if (tier === 'frozen' || tier === 'limited') {
      setToast('当前信用档位暂不能发布任务，先完成几次任务积累信用。');
      return;
    }
    if (action.category === '兼职协作' && tier === 'new') {
      const completed = myEvents.some((event) => event.type === 'complete' && !event.reversedAt);
      if (!completed) {
        setToast('新手期发布兼职任务需先完成 1 次任务，先去任务广场接一个吧。');
        return;
      }
    }
    setActions((current) => [action, ...current]);
    goDetail(action.id);
    // 登录了云端就发布即同步：不让用户误以为“还要手动点一次立即同步别人才能看到”
    if (!getSession() || !getRemoteBase()) {
      setToast('任务已发布，并保存在当前浏览器（登录云端后可同步到其他设备）');
      return;
    }
    setToast('任务已发布，正在同步到云端…');
    void syncNow()
      .then((result) => {
        if (result.needsReauth) {
          setToast('已保存在本机；云端登录已失效，请重新登录后同步');
          return;
        }
        if (result.failed.length > 0) {
          setToast(`已保存在本机；${result.failed.length} 项同步失败，可到「数据与同步」重试`);
          return;
        }
        setToast('任务已发布并同步到云端，其他设备也能看到');
      })
      .catch(() => {
        setToast('已保存在本机；云端同步失败，可到「数据与同步」重试');
      });
  }

  const [cloudThreads, setCloudThreads] = useState<Record<string, { unread: number; latest?: ThreadMessage }>>({});

  // 真实云端未读：只查自己发布/已接取的任务，别人发来的新消息计入未读
  useEffect(() => {
    let cancelled = false;
    async function loadUnread() {
      const session = getSession();
      if (!session || !getRemoteBase()) {
        if (!cancelled) setCloudThreads({});
        return;
      }
      const myId = session.user.id;
      const candidates = actions.filter((item) => item.joinStatus === 'host' || item.joinStatus === 'requested').slice(0, 8);
      const readMap = getReadMap();
      const next: Record<string, { unread: number; latest?: ThreadMessage }> = {};
      await Promise.all(candidates.map(async (item) => {
        try {
          const messages = await listThread(item.id);
          next[item.id] = {
            unread: countUnread(messages, myId, readMap[item.id] || 0),
            latest: latestFromOthers(messages, myId),
          };
        } catch {
          // 卡片还没同步到云端或没有权限时，不参与未读统计
        }
      }));
      if (!cancelled) setCloudThreads(next);
    }
    void loadUnread();
    const timer = window.setInterval(() => void loadUnread(), 60000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [actions]);

  const unreadTotal = Object.values(cloudThreads).reduce((sum, item) => sum + item.unread, 0);

  async function saveJoinRequest(message: string) {
    const action = selectedAction;
    const note = message.trim() || '我想接取这个任务，方便的话请确认一下。';
    if (getSession() && getRemoteBase()) {
      try {
        await joinRemoteAction(action.id, note);
        setActions((current) => current.map((item) => item.id === action.id ? { ...item, joinStatus: 'requested', current: Math.min(item.total, item.current + 1) } : item));
        setJoinOpen(false);
        setToast('已接取任务并通知发布人，可在消息线程里继续商量');
        return;
      } catch (error) {
        setJoinOpen(false);
        setActions((current) => current.map((item) => item.id === action.id ? { ...item, joinStatus: 'requested' } : item));
        setToast(`云端接取未成功：${error instanceof Error ? error.message : '请稍后再试'}。已保留本机意向，可先在「数据与同步」上传这个任务再接取`);
        return;
      }
    }
    setActions((current) => current.map((item) => item.id === action.id ? { ...item, joinStatus: 'requested' } : item));
    setJoinOpen(false);
    setToast('未登录云端：接取意向仅保存在本机，登录并同步后才能真实发送');
  }

  async function completeMeet(receipt: Receipt) {
    const actionId = selectedAction.id;
    const original = selectedAction;
    const session = getSession();

    function saveLocalPair() {
      const receipts = [...(original.receipts ?? []).filter((item) => item.role !== receipt.role), receipt];
      const host = receipts.find((item) => item.role === 'host');
      const guest = receipts.find((item) => item.role === 'guest');
      const confirmed = Boolean(host && guest);
      appendReceiptCredits(original, receipts, receipt.role);
      setActions((current) => current.map((action) => action.id === actionId ? {
        ...action,
        receipts,
        receipt: confirmed ? host : undefined,
        completed: confirmed ? host?.outcome !== 'missed' && guest?.outcome !== 'missed' : false,
        completedAt: confirmed ? receipt.createdAt.slice(0, 10) : undefined,
        report: confirmed ? host?.note || guest?.note || '' : '',
      } : action));
      return confirmed;
    }

    if (session && getRemoteBase()) {
      try {
        const result = await submitActionReceipt(session.token, actionId, receipt);
        mergeCreditEvents(result.creditEvents);
        const receipts = result.action.receipts ?? original.receipts ?? [];
        const host = receipts.find((item) => item.role === 'host');
        const guest = receipts.find((item) => item.role === 'guest');
        const confirmed = Boolean(result.action.receipt || (host && guest));
        setActions((current) => current.map((action) => action.id === actionId ? {
          ...action,
          ...result.action,
          joinStatus: action.joinStatus,
          userCreated: action.userCreated,
          receipts,
          receipt: result.action.receipt ?? (confirmed ? host : undefined),
        } : action));
        setToast(result.creditEvents.some((event) => event.type === 'complete')
          ? '双方已确认，完成与按时信用分已记入；连续守约奖励按规则另计'
          : confirmed ? '双方已确认，回执与战报已同步' : '回执已同步，等待另一方确认；单方回执不加信用分');
        return;
      } catch (error) {
        const confirmed = saveLocalPair();
        setToast(`云端回执提交失败：${error instanceof Error ? error.message : '请稍后重试'}。已仅保存在本机${confirmed ? '，本机双方记录已确认' : '，等待另一方确认'}`);
        return;
      }
    }

    const confirmed = saveLocalPair();
    setToast(confirmed ? '双方回执已在本机确认，信用事件已记录' : '回执已保存在本机，等待另一方确认；单方回执不加信用分');
  }

  /** 发布人确认/婉拒受限档接取：必须走云端，本机无法代替服务端放行回执与加分。 */
  async function confirmParticipantDecision(userId: string, approve: boolean) {
    const action = selectedAction;
    const session = getSession();
    if (!session || !getRemoteBase()) {
      setToast('确认接取需要登录云端：接取名单与回执门禁都在服务端，本机点不了');
      return;
    }
    const name = action.participants?.find((item) => item.userId === userId)?.username ?? '对方';
    try {
      const result = await confirmParticipant(session.token, action.id, userId, approve);
      const participants = result.action.participants ?? [];
      setActions((current) => current.map((item) => item.id === action.id ? {
        ...item,
        participants,
        current: result.action.current ?? item.current,
      } : item));
      setToast(approve ? `已确认 ${name} 接取，对方现在可以提交回执` : `已婉拒 ${name} 的接取，席位已释放`);
    } catch (error) {
      setToast(`操作未成功：${error instanceof Error ? error.message : '请稍后重试'}`);
    }
  }

  function saveReport(report: string) {
    const note = report.trim().slice(0, 40);
    setActions((current) => current.map((action) => action.id === selectedAction.id ? {
      ...action,
      report: note,
      receipt: action.receipt ? { ...action.receipt, note } : action.receipt,
    } : action));
    setToast(note ? '任务战报已保存' : '战报已清空');
  }

  function cancelJoin() {
    setActions((current) => current.map((action) => action.id === selectedAction.id ? { ...action, joinStatus: 'none', completed: false, completedAt: undefined, report: '', receipt: undefined, cancelledAt: undefined } : action));
    setToast('已放弃接取，任务已放回任务广场');
  }

  async function copyReport() {
    if (!selectedAction.receipt) return;
    const text = receiptText(selectedAction, selectedAction.receipt);
    try {
      await navigator.clipboard.writeText(text);
      setToast('战报已复制，可以分享给一起做任务的人');
    } catch {
      setToast('浏览器未允许复制，请手动选中战报文本');
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setToast('任务链接已复制');
    } catch {
      setToast('浏览器未允许复制，请直接复制地址栏链接');
    }
  }

  return (
    <div className="app" data-view={view}>
      <button type="button" className="skip-link" onClick={() => document.getElementById('main-content')?.focus()}>跳到主要内容</button>
      <AppRail view={view} onHome={goHome} onPublish={() => goPublish()} onGuide={() => setGuideOpen(true)} onMe={goMe} onEvents={goEvents} onAbout={goAbout} />
      <div className="app-body">
      <Header view={view} onHome={goHome} onPublish={() => goPublish()} onGuide={() => setGuideOpen(true)} onMe={goMe} onEvents={goEvents} />
      <main id="main-content" tabIndex={-1}>
        {view === 'home' && <HomePage actions={filterBlocked(actions)} onOpen={goDetail} onPublish={goPublish} onEvents={goEvents} />}
        {view === 'publish' && <PublishPage key={typeof publishInput === 'string' ? publishInput || 'blank' : publishInput.id} initialInput={publishInput} onCancel={goHome} onPublish={publishAction} />}
        {view === 'detail' && selectedAction && <DetailPage key={selectedAction.id} action={selectedAction} onBack={goHome} onJoin={() => setJoinOpen(true)} onCopy={copyLink} copied={copied} onComplete={completeMeet} onSaveReport={saveReport} onCancelJoin={cancelJoin} onCopyReport={copyReport} onPatch={(patch: Partial<ActionItem>) => patchAction(selectedAction.id, patch)} onReport={() => setReportTarget(selectedAction)} onMarkViolation={markViolation} onConfirmParticipant={confirmParticipantDecision} onToast={setToast} onReadThread={() => { markThreadRead(selectedAction.id); setCloudThreads((current) => ({ ...current, [selectedAction.id]: { ...(current[selectedAction.id] || { unread: 0 }), unread: 0 } })); }} />}
        {view === 'me' && <MePage actions={actions} unreadCount={unreadTotal} onOpen={goDetail} onHome={goHome} onPublish={() => goPublish()} onInbox={goInbox} onTrust={goTrust} onEvents={goEvents} onToast={setToast} />}
        {view === 'inbox' && <InboxPage actions={actions} cloudThreads={Object.entries(cloudThreads).map(([id, value]) => ({ id, title: actions.find((item) => item.id === id)?.title || '任务', ...value }))} onOpen={goDetail} onBack={goMe} onHome={goHome} onPublish={() => goPublish()} onToast={setToast} />}
        {view === 'trust' && <TrustCenterPage onBack={goMe} onHome={goHome} onToast={setToast} />}
      {view === 'about' && <AboutPage onHome={goHome} onPublish={() => goPublish()} />}
        {view === 'events' && <EventsPage onOpenEvent={goEvent} onPublish={goPublish} onToast={setToast} />}
        {view === 'event' && <EventDetailPage key={selectedEvent.id} template={selectedEvent} onBack={goEvents} onPublish={goPublish} onToast={setToast} />}
      </main>
      <footer className="site-footer"><div className="page-shell"><div className="footer-brand"><Route size={20} /><strong>同路</strong><span>让知道到做到，只差一个同路的人。</span></div><div className="footer-meta"><button type="button" className="text-link" onClick={goAbout}>项目说明</button><span>2026 TRAE AI 创造力大赛 · 校园生活赛道 · 原创交互原型</span></div></div></footer>
      </div>
      <MobileNav view={view} onHome={goHome} onPublish={() => goPublish()} onEvents={goEvents} onMe={goMe} />
      {guideOpen && <GuideModal onClose={() => setGuideOpen(false)} />}
      {joinOpen && selectedAction && <JoinModal action={selectedAction} onClose={() => setJoinOpen(false)} onSubmit={saveJoinRequest} />}
      {reportTarget && <ReportModal action={reportTarget} onClose={() => setReportTarget(null)} onSubmit={submitReport} />}
      {updateReady && (
        <div role="status" style={{ position: 'fixed', left: 16, right: 16, bottom: 88, zIndex: 60, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderRadius: 14, background: '#173f32', color: '#f6f4ee', boxShadow: '0 10px 30px rgba(17,42,33,0.28)' }}>
          <span style={{ fontSize: 14 }}>同路已发布新版本，刷新后即可用上最新内容。</span>
          <button type="button" className="button button-primary" onClick={applyUpdate}>立即更新</button>
        </div>
      )}
      {toast && <div className="toast" role="status" aria-live="polite"><CheckCircle2 size={18} />{toast}</div>}
    </div>
  );
}
