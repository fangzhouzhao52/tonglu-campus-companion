import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarClock, Check, CreditCard, Info, MessageSquare, Send, ShieldAlert, X } from 'lucide-react';
import { ReminderBell } from './ReminderBell';
import { CreditAppealPanel } from './CreditAppeals';
import { appendCredit, appendMessage, loadFulfillment, setSchedule, subscribeFulfillment } from './store';
import {
  CREDIT_BASE,
  CREDIT_RULES,
  CREDIT_RULE_LABELS,
  canReschedule,
  cancelPolicy,
  computeCredit,
  creditTier,
  formatCountdown,
  formatRelative,
  parseStartAt,
} from './logic';
import type { FulfillAction } from './types';
import './fulfillment.css';

type Tab = 'todo' | 'threads' | 'credit';

const TABS: { key: Tab; label: string }[] = [
  { key: 'todo', label: '待办提醒' },
  { key: 'threads', label: '消息留痕' },
  { key: 'credit', label: '信用分' },
];

export function InboxPage({ actions, cloudThreads = [], onOpen, onBack, onHome, onPublish, onToast }: { actions: FulfillAction[]; cloudThreads?: Array<{ id: string; title: string; unread: number; latest?: { text: string; at: string; authorName?: string } }>; onOpen?: (id: string) => void; onBack: () => void; onHome: () => void; onPublish: () => void; onToast: (msg: string) => void }) {
  const [tab, setTab] = useState<Tab>('todo');
  const [state, setState] = useState(() => loadFulfillment());
  const [now, setNow] = useState(() => new Date());
  const [openForm, setOpenForm] = useState('');
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const [handled, setHandled] = useState<string[]>([]);
  const [draftActionId, setDraftActionId] = useState('');
  const [draftText, setDraftText] = useState('');

  useEffect(() => subscribeFulfillment(setState), []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const items = useMemo(
    () =>
      actions.map((action) => {
        const patch = state.schedules[action.id];
        const date = patch?.date ?? action.date;
        const time = patch?.time ?? action.time;
        const start = parseStartAt(date, time);
        return { action, date, time, start, patched: Boolean(patch) };
      }),
    [actions, state.schedules],
  );

  const upcoming = items
    .filter((item) => !item.action.completed && item.start !== null && item.start.getTime() > now.getTime() && !handled.includes(item.action.id))
    .sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));

  const score = computeCredit(state.events);
  const tier = creditTier(score);
  const recentEvents = [...state.events].reverse().slice(0, 10);
  const titleOf = (actionId: string) => actions.find((action) => action.id === actionId)?.title ?? '已删除的行动';

  const threadIds = Object.keys(state.threads)
    .filter((id) => (state.threads[id]?.length ?? 0) > 0)
    .sort((a, b) => {
      const lastA = state.threads[a]?.[state.threads[a].length - 1]?.at ?? '';
      const lastB = state.threads[b]?.[state.threads[b].length - 1]?.at ?? '';
      return lastB.localeCompare(lastA);
    });

  function startReschedule(action: FulfillAction, date: string, time: string) {
    setConfirmId('');
    setOpenForm(openForm === action.id ? '' : action.id);
    setDraftDate(date);
    setDraftTime(time);
  }

  function saveReschedule(action: FulfillAction) {
    const check = canReschedule(action);
    if (!check.ok) {
      onToast(check.reason ?? '这次不能改期');
      return;
    }
    const parsed = parseStartAt(draftDate, draftTime);
    if (!parsed) {
      onToast('新时间读不出来，请用 YYYY-MM-DD 和 HH:mm');
      return;
    }
    if (parsed.getTime() <= Date.now()) {
      onToast('新时间需要晚于现在');
      return;
    }
    setSchedule(action.id, { date: draftDate, time: draftTime, at: new Date().toISOString() });
    appendMessage(action.id, 'system', `改期：改为 ${draftDate} ${draftTime}。仅本机记录，不会通知任何人。`);
    setOpenForm('');
    onToast('改期已记录在本机，行动卡上的原始时间不会自动变化');
  }

  function cancelAction(item: { action: FulfillAction; date: string; time: string }) {
    const policy = cancelPolicy(item.action);
    if (!policy.ok) {
      onToast(policy.reason ?? '这次不能取消');
      return;
    }
    if (policy.penalty > 0) appendCredit(item.action.id, 'late-cancel');
    appendMessage(
      item.action.id,
      'system',
      `已取消：${item.date} ${item.time} 的这次同路${policy.penalty > 0 ? `，距开始不足 2 小时，信用分 -${policy.penalty}` : '，距开始超过 2 小时，未扣信用分'}。仅本机记录。`,
    );
    setConfirmId('');
    setHandled((current) => [...current, item.action.id]);
    onToast(policy.penalty > 0 ? `已取消，信用分 -${policy.penalty}` : '已取消，未扣信用分');
  }

  function submitNote() {
    const actionId = draftActionId || actions[0]?.id || '';
    if (!actionId) {
      onToast('还没有行动可以写备注');
      return;
    }
    if (!draftText.trim()) {
      onToast('备注内容不能为空');
      return;
    }
    appendMessage(actionId, 'me', draftText);
    setDraftText('');
    onToast('备注只写在本机浏览器，不会发送给任何人');
  }

  return (
    <section className="fl-page">
      <div className="fl-topbar">
        <button type="button" className="fl-back" onClick={onBack}>
          <ArrowLeft size={17} />返回
        </button>
        <span className="fl-chip">本机履约 + 云端会话</span>
      </div>

      <header className="fl-hero">
        <span className="fl-eyebrow">FULFILLMENT LOOP</span>
        <h1>约好之后，把这段同路走完。</h1>
        <p>提醒、改期、取消、爽约与信用分保存在当前浏览器；真实云端申请与回复在「消息留痕」里查看。</p>
      </header>

      <div className="fl-tabs" role="tablist" aria-label="履约闭环分区">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={`fl-tab ${tab === item.key ? 'active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
            {item.key === 'todo' && <small>{upcoming.length}</small>}
            {item.key === 'threads' && <small>{threadIds.length}</small>}
            {item.key === 'credit' && <small>{score}</small>}
          </button>
        ))}
      </div>

      {/* 常驻挂载：切换分区不会卸载计时器，避免排好的提醒被清掉。 */}
      <ReminderBell actions={actions} onToast={onToast} />

      {tab === 'todo' && (
        <div className="fl-section">
          {upcoming.length ? (
            <ul className="fl-list">
              {upcoming.map(({ action, date, time, start, patched }) => {
                const reschedule = canReschedule(action);
                const policy = cancelPolicy(action);
                return (
                  <li key={action.id} className="fl-item">
                    <div className="fl-item-main">
                      <div className="fl-item-top">
                        <span className="fl-countdown">{start ? formatCountdown(start.getTime() - now.getTime()) : '时间未知'}</span>
                        {patched && <span className="fl-badge">已改期（本机）</span>}
                      </div>
                      <h3>{action.title}</h3>
                      <p className="fl-item-meta">
                        {date} {time} · {action.location}
                      </p>
                      {patched && <p className="fl-note"><Info size={14} />这条改期记录只在本机，行动卡上的原始时间不会变。</p>}
                    </div>

                    <div className="fl-action-buttons">
                      <button
                        type="button"
                        className="button button-ghost"
                        disabled={!reschedule.ok}
                        title={reschedule.ok ? '改期' : reschedule.reason}
                        onClick={() => startReschedule(action, date, time)}
                      >
                        <CalendarClock size={16} />改期
                      </button>
                      <button
                        type="button"
                        className="button button-ghost"
                        disabled={!policy.ok}
                        title={policy.ok ? '取消这次同路' : policy.reason}
                        onClick={() => {
                          setOpenForm('');
                          setConfirmId(confirmId === action.id ? '' : action.id);
                        }}
                      >
                        <X size={16} />取消
                      </button>
                    </div>

                    {!reschedule.ok && reschedule.reason && <p className="fl-note">{reschedule.reason}</p>}

                    {openForm === action.id && (
                      <div className="fl-form">
                        <div className="fl-form-row">
                          <label className="fl-field"><span>新的日期</span><input type="date" value={draftDate} onChange={(event) => setDraftDate(event.target.value)} /></label>
                          <label className="fl-field"><span>新的时间</span><input type="time" value={draftTime} onChange={(event) => setDraftTime(event.target.value)} /></label>
                        </div>
                        <div className="fl-form-foot">
                          <p className="fl-note"><Info size={14} />距开始不足 2 小时不允许改期；改期不扣信用分。</p>
                          <button type="button" className="button button-dark" onClick={() => saveReschedule(action)}>
                            <Check size={16} />保存改期
                          </button>
                        </div>
                      </div>
                    )}

                    {confirmId === action.id && (
                      <div className="fl-confirm">
                        <strong>确认取消这次同路？</strong>
                        <p>{policy.reason}</p>
                        <p className="fl-note"><Info size={14} />距开始不足 2 小时取消，信用分 -10；2 小时以上取消不扣分。取消不会通知任何人。</p>
                        <div className="fl-form-foot">
                          <button type="button" className="button button-ghost" onClick={() => setConfirmId('')}>再想想</button>
                          <button type="button" className="button button-dark" onClick={() => cancelAction({ action, date, time })}>
                            确认取消{policy.penalty > 0 ? `（信用分 -${policy.penalty}）` : '（不扣分）'}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="fl-empty">
              <CalendarClock size={26} />
              <h3>现在没有待处理的同路</h3>
              <p>只有「未完成、并且开始时间还没到」的行动会出现在这里。到场由发起人与参与者双方回执确认，服务端据此记录信用分。</p>
              <button type="button" className="button button-primary" onClick={onHome}>去广场看看</button>
            </div>
          )}
        </div>
      )}

      {tab === 'threads' && (
        <div className="fl-section">
          {cloudThreads.length > 0 && (
            <div className="fl-card">
              <div className="fl-card-head">
                <div>
                  <span className="fl-eyebrow">CLOUD</span>
                  <h2>云端同行会话</h2>
                  <p>真实服务器消息：你发起或申请的行动有了新回复，会在这里显示未读；点进去展开消息线程即标记已读。</p>
                </div>
                <span className="fl-chip">云端</span>
              </div>
              <ul className="fl-cloud-threads">
                {cloudThreads.map((thread) => (
                  <li key={thread.id}>
                    <button type="button" onClick={() => onOpen?.(thread.id)}>
                      <span className="fl-cloud-title">
                        <strong>{thread.title}</strong>
                        {thread.unread > 0 && <span className="unread-badge" aria-label={`${thread.unread} 条未读`}>{thread.unread}</span>}
                      </span>
                      <p>{thread.latest ? `${thread.latest.authorName || '同路人'}：${thread.latest.text}` : '还没有别人发言，去线程里打个招呼吧'}</p>
                      {thread.latest && <small>{formatRelative(thread.latest.at)}</small>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="fl-card">
            <div className="fl-card-head">
              <div>
                <span className="fl-eyebrow">THREAD</span>
                <h2>写一条本机备注</h2>
                <p>下方备注只写在本机浏览器，不会发送给任何人；别人发来的云端消息见上方「云端同行会话」。</p>
              </div>
              <span className="fl-chip">仅本机</span>
            </div>
            <div className="fl-form">
              <label className="fl-field">
                <span>选择行动</span>
                <select value={draftActionId || actions[0]?.id || ''} onChange={(event) => setDraftActionId(event.target.value)} disabled={!actions.length}>
                  {actions.length ? actions.map((action) => <option key={action.id} value={action.id}>{action.title}</option>) : <option value="">还没有行动</option>}
                </select>
              </label>
              <label className="fl-field">
                <span>备注内容</span>
                <input
                  value={draftText}
                  maxLength={120}
                  placeholder="例如：到图书馆门口了，在二层自习区"
                  onChange={(event) => setDraftText(event.target.value)}
                />
              </label>
              <div className="fl-form-foot">
                <p className="fl-note"><Info size={14} />写入后只在本机可见，刷新页面不会丢失。</p>
                <button type="button" className="button button-dark" onClick={submitNote} disabled={!actions.length}>
                  <Send size={16} />写入本机消息
                </button>
              </div>
            </div>
          </div>

          {threadIds.length ? (
            threadIds.map((actionId) => (
              <div key={actionId} className="fl-thread">
                <div className="fl-thread-head">
                  <MessageSquare size={16} />
                  <strong>{titleOf(actionId)}</strong>
                  <span>{state.threads[actionId].length} 条本机记录</span>
                </div>
                <ul className="fl-bubbles">
                  {state.threads[actionId].map((message) => (
                    <li key={message.id} className={`fl-bubble ${message.kind}`}>
                      <p>{message.text}</p>
                      <small>{message.kind === 'me' ? '我 · 本机备注' : '系统记录'} · {formatRelative(message.at)}</small>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          ) : (
            <div className="fl-empty">
              <MessageSquare size={26} />
              <h3>还没有消息</h3>
              <p>还没有本机备注。改期、取消、爽约的本机记录会出现在这里；真实云端回复请查看上方「云端同行会话」。</p>
              <button type="button" className="button button-ghost" onClick={onPublish}>发起一次同路</button>
            </div>
          )}
        </div>
      )}

      {tab === 'credit' && (
        <div className="fl-section">
          <div className="fl-card fl-score">
            <div className="fl-score-main">
              <span className="fl-eyebrow">CREDIT SCORE</span>
              <strong>{score}</strong>
              <span className={`fl-tier ${tier.tone}`}>{tier.label}</span>
              <p>初始 {CREDIT_BASE} 分，仅统计近 90 天事件，旧记录仍保留；最低 0 分、最高 100 分。</p>
            </div>
            <div className="fl-score-side">
              <p><ShieldAlert size={14} />信用分由服务端按双方回执与规则记录，登录云端后与本机事件合并展示；清空浏览器存储后重新登录会从云端拉回。</p>
              <p><CreditCard size={14} />等级：90 分及以上「信用优秀」，70–89 分「信用良好」，60–69 分「新手期」，40–59 分「受限」，40 分以下「冻结」。</p>
            </div>
          </div>

          <div className="fl-card">
            <div className="fl-card-head">
              <div>
                <span className="fl-eyebrow">RULES</span>
                <h2>扣分与加分规则</h2>
                <p>改期不扣分；取消与爽约按下面的固定分值记录。</p>
              </div>
            </div>
            <ul className="fl-rules">
              {(Object.keys(CREDIT_RULES) as (keyof typeof CREDIT_RULES)[]).map((type) => (
                <li key={type}>
                  <span>{CREDIT_RULE_LABELS[type]}</span>
                  <strong className={CREDIT_RULES[type] > 0 ? 'plus' : 'minus'}>{CREDIT_RULES[type] > 0 ? `+${CREDIT_RULES[type]}` : CREDIT_RULES[type]}</strong>
                </li>
              ))}
            </ul>
            <p className="fl-note"><Info size={14} />完成与按时加分必须由发起人和参与者双方回执确认；单方提交不计分。连续 3 次无违约自动记录 +2 修复奖励。</p>
          </div>

          <div className="fl-card">
            <div className="fl-card-head">
              <div>
                <span className="fl-eyebrow">RECENT</span>
                <h2>最近 10 条信用事件</h2>
              </div>
            </div>
            {recentEvents.length ? (
              <ul className="fl-events">
                {recentEvents.map((event) => (
                  <li key={event.id}>
                    <div>
                      <strong>{titleOf(event.actionId)}</strong>
                      <small>{CREDIT_RULE_LABELS[event.type]} · {formatRelative(event.at)}</small>
                    </div>
                    <span className={event.delta > 0 ? 'fl-delta plus' : 'fl-delta minus'}>{event.delta > 0 ? `+${event.delta}` : event.delta}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="fl-empty">
                <CreditCard size={26} />
                <h3>还没有信用事件</h3>
                <p>改期不会扣分；距开始不足 2 小时取消会记 -10，标记爽约会记 -20。完成一次同路经双方回执确认后记 +3，按时到达另记 +1。</p>
              </div>
            )}
          </div>

          <CreditAppealPanel events={state.events} onToast={onToast} />
        </div>
      )}

      <p className="fl-footnote">
        <Info size={14} />本机备注与改期留存在当前浏览器；信用分、申请记录与线程消息保存在云端服务器，已读位置按浏览器分别记录。
      </p>
    </section>
  );
}
