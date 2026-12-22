/**
 * 任务详情页：任务信息、双地图（跑腿取送路线 / 普通地点）、接取与放弃接取、
 * 接取后的任务步骤清单与截止时间、消息线程、待确认接取、跑腿违规标记、回执入口。
 *
 * 从 App.tsx 抽出。地图仍然按需 lazy 加载，不进首屏包。
 */
import { Suspense, lazy, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  ClipboardList,
  Copy,
  HeartHandshake,
  Info,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import type { ActionItem, Receipt } from '../lib/types';
import { formatDate } from '../lib/utils';
import {
  RECEIPT_OUTCOME_LABELS,
  createReceipt,
  receiptDate,
  receiptHeadline,
  statusLabel,
} from '../modules/receipt';
import { FulfillmentActions } from '../modules/fulfillment';
import {
  CREDIT_RULES,
  CREDIT_RULE_LABELS,
  computeCredit,
  creditTierKey,
  parseStartAt,
  rewardAmount,
} from '../modules/fulfillment/logic';
import { loadFulfillment } from '../modules/fulfillment/store';
import { ThreadPanel } from '../modules/threads';
import type { CounterpartViolation } from '../lib/remote/api';
import { Avatar, CategoryIcon, ErrandFacts, JobFacts, formatDeadline } from '../components/ActionCard';
import { ReceiptModal } from '../components/Modals';

// 高德地图按需加载：只有真的渲染到地图时才拉取这个 chunk
const ActionLocationMap = lazy(() => import('../Amap').then((mod) => ({ default: mod.ActionLocationMap })));
const ErrandRouteMap = lazy(() => import('../Amap').then((mod) => ({ default: mod.ErrandRouteMap })));

export function PendingConfirms({ action, onConfirm }: { action: ActionItem; onConfirm: (userId: string, approve: boolean) => void }) {
  const pending = (action.participants ?? []).filter((item) => item.needsConfirm);
  if (!pending.length) return null;
  return (
    <div className="fl-card fl-confirm-list">
      <div className="fl-card-head">
        <div>
          <span className="fl-eyebrow">CONFIRM</span>
          <h2>{pending.length} 位接取者等你确认</h2>
          <p>对方信用分在 40–59（受限档），按规则需你人工确认后这次接取才算成行。</p>
        </div>
        <span className="fl-chip">仅发布人</span>
      </div>
      <ul className="fl-rules">
        {pending.map((item) => (
          <li key={item.userId}>
            <span>{item.username}{item.note ? `：${item.note}` : ''}</span>
            <span className="fl-confirm-buttons">
              <button type="button" className="button button-dark" onClick={() => onConfirm(item.userId, true)}>确认接取</button>
              <button type="button" className="button button-ghost" onClick={() => onConfirm(item.userId, false)}>婉拒</button>
            </span>
          </li>
        ))}
      </ul>
      <p className="fl-note"><Info size={14} />确认与婉拒都会写进这个任务的消息线程；婉拒会释放席位。未确认前对方无法提交回执，也就不会记完成分。</p>
    </div>
  );
}

/**
 * 跑腿违规标记：只有对方可标记（发起人标未送达、参与者标加价/拖欠），
 * 服务端校验双方关系、同卡同类只记一次；被标记者有异议走申诉，成立后由运营撤销扣分。
 */
export function ErrandViolationPanel({ action, isHost, onMark }: { action: ActionItem; isHost: boolean; onMark: (type: CounterpartViolation, reason: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const type: CounterpartViolation = isHost ? 'errand-delivery' : 'errand-payment';
  const start = parseStartAt(action.date, action.time);
  // 还没到开始时间谈不上违约，不给标记入口。
  if (!start || start.getTime() > Date.now()) return null;
  return (
    <div className="fl-card fl-violation">
      <button type="button" className="text-link" onClick={() => setOpen((current) => !current)}>
        {isHost ? `标记对方未按约送达（对方 ${CREDIT_RULES['errand-delivery']}）` : `标记临时加价或拖欠报酬（发布人 ${CREDIT_RULES['errand-payment']}）`}
      </button>
      {open && (
        <div className="fl-form">
          <label className="fl-field">
            <span>说明（选填，最多 200 字）</span>
            <input value={reason} maxLength={200} placeholder={isHost ? '例如：约定 18:00 送到宿舍楼下，一直没有送达' : '例如：送达后临时要求加 10 元，否则不给报酬'} onChange={(event) => setReason(event.target.value)} />
          </label>
          <p className="fl-note"><Info size={14} />{CREDIT_RULE_LABELS[type]} 只能由对方标记，同一张卡只记一次；被标记者可以申诉，成立后由运营撤销扣分（事件留档不删除）。</p>
          <div className="fl-form-foot">
            <button type="button" className="button button-ghost" onClick={() => setOpen(false)}>先不标记</button>
            <button type="button" className="button button-dark" onClick={() => { onMark(type, reason); setOpen(false); setReason(''); }}>确认标记</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function DetailPage({
  action,
  onBack,
  onJoin,
  onCopy,
  copied,
  onComplete,
  onSaveReport,
  onCancelJoin,
  onCopyReport,
  onPatch,
  onReport,
  onMarkViolation,
  onConfirmParticipant,
  onToast,
  onReadThread,
}: {
  action: ActionItem;
  onBack: () => void;
  onJoin: () => void;
  onCopy: () => void;
  copied: boolean;
  onComplete: (receipt: Receipt) => void;
  onSaveReport: (report: string) => void;
  onCancelJoin: () => void;
  onCopyReport: () => void;
  onPatch: (patch: Partial<ActionItem>) => void;
  onReport: () => void;
  onMarkViolation: (type: CounterpartViolation, reason: string) => void;
  onConfirmParticipant: (userId: string, approve: boolean) => void;
  onToast: (message: string) => void;
  onReadThread: () => void;
}) {
  const [checked, setChecked] = useState<number[]>(action.receipt?.checklist ?? []);
  const [taskChecked, setTaskChecked] = useState<number[]>([]);
  const [meetOpen, setMeetOpen] = useState(false);
  const [reportDraft, setReportDraft] = useState(action.receipt?.note ?? '');
  const remaining = action.total - action.current;
  /** 接取前校验信用档位与发布人门槛；信用分来自本机履约记录，新用户默认 60。 */
  function requestJoin() {
    const my = computeCredit(loadFulfillment().events);
    const tier = creditTierKey(my);
    if (tier === 'frozen') {
      onToast('信用分低于 40，账号已冻结，仅可浏览与申诉。');
      return;
    }
    if (action.minCredit && my < action.minCredit) {
      onToast(`发布人要求信用 ≥ ${action.minCredit}，当前 ${my} 分。先完成几次「按时到达」积累信用，再回来接取吧。`);
      return;
    }
    if (action.category === '跑腿互助') {
      const amount = rewardAmount(action.delivery?.reward);
      const cap = tier === 'good' ? 20 : tier === 'new' ? 10 : null;
      if (cap !== null && Number.isFinite(amount) && amount > cap) {
        onToast(`当前信用档位只能接 ≤ ${cap} 元的跑腿任务，这个任务报酬 ${amount} 元，暂时无法接取。`);
        return;
      }
    }
    if (tier === 'limited') {
      onToast('当前信用档位接取任务需发布人人工确认，请先在线程留言联系发布人。');
      return;
    }
    onJoin();
  }
  const isJob = action.category === '兼职协作';
  const isErrand = action.category === '跑腿互助';
  const receipt = action.receipt;
  const isHost = action.joinStatus === 'host';
  const isAccepted = isHost || action.joinStatus === 'requested';
  const taskSteps = action.steps.length ? action.steps : [`按约定完成：${action.title}`];
  const ownReceiptSubmitted = action.receipts?.some((item) => item.role === (isHost ? 'host' : 'guest')) ?? false;
  const canSubmitReceipt = !receipt && !ownReceiptSubmitted && isAccepted;
  const joinText = action.completed ? '这个任务已完成' : isHost ? '这是我发布的任务' : action.joinStatus === 'requested' ? '已接取，可在消息线程沟通' : remaining === 0 ? '这个任务已接满' : isJob ? '接取这份兼职' : isErrand ? '接取这次跑腿' : '接取任务';
  const cta = receipt
    ? { text: '查看这次的战报', meta: `${receipt.attendees}/${action.total} 人到场`, dark: true, disabled: false, run: () => { document.getElementById('together-report')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }
    : canSubmitReceipt
      ? { text: isHost ? '提交完成回执' : '碰一碰，确认完成', meta: isHost ? '任务完成后记录结果' : '完成后和发布人核对暗号', dark: true, disabled: false, run: () => setMeetOpen(true) }
      : { text: joinText, meta: remaining > 0 ? `还有 ${remaining} 个位置，可直接接取` : '这个任务已接满', dark: false, disabled: action.joinStatus !== 'none' || remaining === 0, run: requestJoin };
  return (
    <section className="detail-page page-shell">
      <div className="detail-topbar"><button className="back-link" onClick={onBack}><ArrowLeft size={17} />返回任务广场</button><button className="share-button" onClick={onCopy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '链接已复制' : '复制任务链接'}</button></div>
      <div className={`detail-hero accent-${action.accent}`}>
        <div className="detail-hero-main">
          <div className="detail-labels"><span className="category-badge"><CategoryIcon category={action.category} />{action.category}</span><span className="detail-demo-label">演示任务</span>{action.userCreated && <span className="detail-demo-label mine">我发布的</span>}{action.completed && <span className="detail-demo-label done">已完成</span>}</div>
          <h1>{action.title}</h1>
          <p>{action.description}</p>
          <div className="detail-quickfacts">
            <span><CalendarDays size={15} />{formatDate(action.date)} {action.time}</span>
            <span><MapPin size={15} />{action.location}</span>
            <span><UsersRound size={15} />{action.current}/{action.total} 人</span>
            {action.minCredit ? <span><ShieldCheck size={15} />接取需信用 ≥ {action.minCredit}</span> : null}
          </div>
          <div className="detail-tags">{[action.mode, ...action.tags].map((tag) => <span key={tag}>{tag}</span>)}</div>
        </div>
        <div className="detail-number"><span>TOGETHER /</span><strong>{String(action.total).padStart(2, '0')}</strong><small>个人数不多的<br />小小出发</small></div>
      </div>
      <div className="detail-layout">
        <div className="detail-content">
          {action.job && (
            <section className="detail-section job-detail-section">
              <div className="detail-section-title"><span>JOB</span><h2>兼职信息，先核对再接取</h2></div>
              <JobFacts job={action.job} />
              <div className="job-detail-warning"><ShieldAlert size={22} /><div><strong>先核实主体，不缴任何费用</strong><p>本原型不审核招聘主体，也不经手合同或报酬。不要缴纳押金、培训费或代付款；发现信息不符，请停止接取并离开。</p></div></div>
            </section>
          )}
          {isErrand && (
            <section className="detail-section job-detail-section">
              <div className="detail-section-title"><span>ERRAND</span><h2>取送信息，先看清再帮忙</h2></div>
              <ErrandFacts location={action.location} dropName={action.delivery?.dropName} reward={action.delivery?.reward} />
              <div className="job-detail-warning"><ShieldAlert size={22} /><div><strong>小额互助，边界先说清</strong><p>贵重物品当面点清，不代付大额款项，报酬当面结清，证件与校园卡不外借。报酬只是文字说明，平台不经手资金；任何一方都可以随时取消。</p></div></div>
            </section>
          )}
          {isAccepted && !receipt && (
            <section className="detail-section task-board" aria-label="我的任务清单">
              <div className="detail-section-title"><span>TASK</span><h2>{isHost ? '你发布的任务清单' : '已接取 · 任务清单'}</h2></div>
              <div className="task-deadline">
                <CalendarDays size={20} />
                <div><span>截止时间</span><strong>{formatDate(action.date)} {action.time}</strong><p>{formatDeadline(action.date, action.time)}，完成前记得和{isHost ? '接取人' : '发布人'}核对回执。</p></div>
              </div>
              <ul className="task-steps">
                {taskSteps.map((step, index) => (
                  <li key={index}>
                    <button
                      type="button"
                      className={taskChecked.includes(index) ? 'checked' : ''}
                      aria-pressed={taskChecked.includes(index)}
                      onClick={() => setTaskChecked((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index])}
                    >
                      {taskChecked.includes(index) ? <CheckCircle2 size={19} /> : <Circle size={19} />}
                      <span>{step}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="task-progress"><ClipboardList size={14} />任务步骤 {taskChecked.length}/{taskSteps.length} 步已勾选（本机记录，最终完成以双方回执为准）</p>
            </section>
          )}
          <section className="detail-section schedule-section">
            <div className="detail-section-title"><span>01</span><h2>截止时间，和碰头的地方</h2></div>
            <div className="schedule-grid">
              <div><CalendarDays size={22} /><span>截止时间</span><strong>{formatDate(action.date)} {action.time}</strong><p>{formatDeadline(action.date, action.time)}，请提前 5 分钟到</p></div>
              <div><MapPin size={22} /><span>{isErrand ? '取货点' : '在哪里'}</span><strong>{action.location}</strong><p>{action.meetingPoint}</p></div>
              {isErrand && action.delivery && <div><MapPin size={22} /><span>送达点</span><strong>{action.delivery.dropName || '送达点待确认'}</strong><p>{action.delivery.reward ? `报酬 ${action.delivery.reward}，当面结清` : '报酬当面结清'}</p></div>}
            </div>
            {isErrand && action.locationPoint && action.delivery?.drop ? (
              <Suspense fallback={<div className="lazy-map-fallback" aria-hidden="true" />}>
                <ErrandRouteMap pickupName={action.location} pickup={action.locationPoint} dropName={action.delivery.dropName || '送达点'} drop={action.delivery.drop} />
              </Suspense>
            ) : (
              <>
                {action.locationPoint && (
                  <Suspense fallback={<div className="lazy-map-fallback" aria-hidden="true" />}>
                    <ActionLocationMap name={action.location} point={action.locationPoint} />
                  </Suspense>
                )}
                {isErrand && action.delivery?.drop && (
                  <Suspense fallback={<div className="lazy-map-fallback" aria-hidden="true" />}>
                    <ActionLocationMap name={action.delivery.dropName || '送达点'} point={action.delivery.drop} />
                  </Suspense>
                )}
              </>
            )}
          </section>
          <section className="detail-section">
            <div className="detail-section-title"><span>02</span><h2>任务步骤 · 会这样完成</h2></div>
            <div className="timeline">{action.steps.map((item, index) => <div key={index}><span>{index + 1}</span><p>{item}</p></div>)}</div>
          </section>
          <details className="detail-fold">
            <summary><span>03 · 任务准备清单{action.checklist.length ? `（${action.checklist.length} 项）` : ''}</span></summary>
            <div className="detail-fold-body">
              {action.checklist.length ? <div className="checklist">{action.checklist.map((item, index) => <button key={item} className={checked.includes(index) ? 'checked' : ''} onClick={() => setChecked((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index])} aria-pressed={checked.includes(index)}>{checked.includes(index) ? <CheckCircle2 size={20} /> : <Circle size={20} />}<span>{item}</span></button>)}</div> : <p className="muted-copy">发布人没有添加额外物品，带上你自己和准时到达就好。</p>}
            </div>
          </details>
          <details className="detail-fold">
            <summary><span>安全边界 · 任何阶段都可以退出</span></summary>
            <div className="detail-fold-body">
              <section className="boundary-card"><ShieldCheck size={28} /><div><h3>{isJob ? '看清兼职边界，再决定是否到岗' : isErrand ? '跑腿虽小，边界先说清' : '安全感和分寸感，比热闹更重要'}</h3><p>{isJob ? '优先选择可核实的公开工作场所；不缴押金、不代付、不参与刷单；保留工作与结算约定。任何阶段发现异常，都可以停止并退出。' : isErrand ? '贵重物品当面点清，不代付大额款项，报酬当面结清，证件与校园卡不外借。任何一方在任何阶段都可以取消这次帮忙。' : '优先留在公共区域；不公开精确实时位置；不强制拍照、私聊或继续社交。任何阶段感到不适，都可以暂停或退出。'}</p></div></section>
            </div>
          </details>
          {receipt && (
            <section className="report-card" id="together-report">
              <div className="report-card-head"><span>TOGETHER REPORT</span><h2>这次任务，留下了什么？</h2></div>
              <p className="report-card-title">{receiptHeadline(receipt)}</p>
              <div className="report-meta"><span>{receiptDate(receipt.createdAt)}</span><span>{action.location}</span><span>{receipt.attendees}/{action.total} 人到场</span></div>
              {receipt.note && <blockquote className="report-quote">“{receipt.note}”</blockquote>}
              <div className="receipt-facts">
                <span>{ RECEIPT_OUTCOME_LABELS[receipt.outcome] }</span>
                <span>清单 {receipt.checklist.length}/{action.checklist.length}</span>
                <span>{receipt.role === 'host' ? '发布人回执' : '接取人回执'}</span>
              </div>
              <label className="report-input"><span>{receipt.note ? '修改一句战报' : '写一句战报'}</span><input value={reportDraft} onChange={(event) => setReportDraft(event.target.value)} maxLength={40} placeholder="例如：问清了材料，也顺便吃了顿饭" /><small>{reportDraft.length}/40</small></label>
              <div className="report-actions"><button className="button button-dark report-save" onClick={() => onSaveReport(reportDraft)}><Check size={17} />保存到任务战报</button><button className="button button-ghost report-copy" onClick={onCopyReport}><Copy size={16} />复制战报</button></div>
              <p className="receipt-source"><Info size={14} />完成回执是唯一事实源：修改它会同步更新战报与成长册。</p>
            </section>
          )}
          <details className="detail-fold" onToggle={(event) => { if (event.currentTarget.open) onReadThread(); }}>
            <summary><span>消息线程 · 和发布人商量细节</span></summary>
            <div className="detail-fold-body"><ThreadPanel key={`${action.id}:${action.joinStatus}`} action={{ id: action.id, title: action.title }} onToast={onToast} /></div>
          </details>
        </div>
        <aside className="join-panel">
          <div className="join-panel-top"><span>{isJob ? '兼职席位' : isErrand ? '互助席位' : '任务席位'}</span><strong>{action.current}<small> / {action.total}</small></strong><div className="seat-dots">{Array.from({ length: action.total }).map((_, index) => <span key={index} className={index < action.current ? 'filled' : ''} />)}</div><p>{receipt ? `已在 ${receiptDate(receipt.createdAt)} 留下回执` : isHost ? '等待有人接取这个任务' : remaining > 0 ? `还有 ${remaining} 个位置，可以直接接取` : '这个任务已接满，可以看看其他任务'}</p></div>
          {isHost && <PendingConfirms action={action} onConfirm={onConfirmParticipant} />}
          <div className="host-card"><Avatar initials={action.host.initials} /><div><span>{isJob ? '发布人 · 未认证' : '发布人'}</span><strong>{action.host.name}</strong><p>{action.host.meta}</p></div></div>
          <button className="button button-primary join-button" disabled={Boolean(receipt) || action.joinStatus !== 'none' || remaining === 0} onClick={onJoin}>{action.completed || action.joinStatus === 'requested' ? <Check size={18} /> : <HeartHandshake size={18} />}{joinText}</button>
          {canSubmitReceipt && (
            <div className="meet-block">
              <div className="meet-block-head"><span className="meet-pulse" />{isHost ? '完成回执 · 发布人' : '碰一碰 · 见面确认'}</div>
              <p>{isHost ? '任务完成后提交一次回执，人数、清单和一句话都会写进战报与成长册。' : '到达约定地点后，和发布人核对 4 位暗号，再补一条回执，确认这次任务真的完成。'}</p>
              <button className="button button-dark meet-button" onClick={() => setMeetOpen(true)}>{isHost ? '提交完成回执' : '碰一碰，确认完成'}<ArrowRight size={17} /></button>
            </div>
          )}
          {receipt && <div className="meet-done"><CheckCircle2 size={19} /><div><strong>{statusLabel(action)}</strong><span>{receiptDate(receipt.createdAt)} · {receipt.attendees}/{action.total} 人到场 · 战报已生成</span></div></div>}
          {ownReceiptSubmitted && !receipt && <p className="local-hint"><Info size={14} />你的回执已保存，等待另一方确认；单方回执不加信用分。</p>}
          {action.joinStatus === 'requested' && !receipt && <button type="button" className="cancel-link" onClick={onCancelJoin}>临时有事，放弃接取任务</button>}
          {action.joinStatus === 'requested' && !receipt && <p className="local-hint"><Info size={14} />接取后可在上方的消息线程里和发布人商量；暗号只用于线下确认碰头。</p>}
                    <details className="panel-fold">
            <summary>接取前须知</summary>
            <div className="panel-fold-body"><div className="join-reassurance">{isJob && <span><ShieldCheck size={14} />先核实主体，不缴押金或代付</span>}<span><Check size={14} />接取前无需公开联系方式</span><span><Check size={14} />临时有事，可以坦然取消</span></div></div>
          </details>
                    <details className="panel-fold">
            <summary>更多操作 · 改期 / 取消 / 举报</summary>
            <div className="panel-fold-body">
              <FulfillmentActions action={action} onChange={(patch) => onPatch(patch as Partial<ActionItem>)} onToast={onToast} />
              {isErrand && !action.cancelledAt && (isHost || action.joinStatus === 'requested') && (
                <ErrandViolationPanel action={action} isHost={isHost} onMark={onMarkViolation} />
              )}
              <div className="detail-compliance-row"><button type="button" className="text-link" onClick={onReport}>举报这个任务</button><button type="button" className="text-link" onClick={async () => { const url = `${window.location.origin}/#action/${action.id}`; try { await navigator.clipboard.writeText(url); onToast('任务链接已复制，可以直接发给同学'); } catch { onToast('复制失败，请手动复制地址栏链接'); } }}>复制任务链接</button><span>本机会留存举报记录；登录云端同步后会同时提交到服务端</span></div>
            </div>
          </details>
        </aside>
      </div>
      <div className="detail-cta-bar">
        <div className="detail-cta-meta"><strong>{action.title}</strong><span>{cta.meta}</span></div>
        <button type="button" className={`button ${cta.dark ? 'button-dark' : 'button-primary'}`} disabled={cta.disabled} onClick={cta.run}>{cta.text}</button>
      </div>
      {meetOpen && <ReceiptModal action={action} role={isHost ? 'host' : 'guest'} checked={checked} onClose={() => setMeetOpen(false)} onSubmit={(input) => { setMeetOpen(false); onComplete(createReceipt(input, action.total)); }} />}
    </section>
  );
}


