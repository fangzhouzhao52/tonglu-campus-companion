/**
 * 弹窗族：通用 Modal（含焦点陷阱与 Esc 关闭）、同行手册、申请加入、举报、完成回执。
 *
 * 从 App.tsx 抽出来。Modal 是唯一有 DOM 副作用的组件（锁滚动、接管 Tab 焦点、
 * 卸载时把焦点还给原来的元素），其余弹窗都是受控表单，提交结果通过 props 回调交出去。
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, Compass, HeartHandshake, Info, Minus, Plus, ShieldAlert, X } from 'lucide-react';
import type { ActionItem, ReceiptOutcome } from '../lib/types';
import { REPORT_REASON_LABELS } from '../modules/trust';
import type { ReportReason } from '../modules/trust';
import type { ReceiptInput } from '../modules/receipt';
import { meetCodeFor } from '../lib/validation';
import { formatDate } from '../lib/utils';
import { getRemoteBase } from '../lib/remote/config';
import { getSession } from '../lib/remote/token';
import { CategoryIcon, JobFacts } from './ActionCard';

export function ReceiptModal({ action, role, checked, onClose, onSubmit }: { action: ActionItem; role: 'host' | 'guest'; checked: number[]; onClose: () => void; onSubmit: (input: ReceiptInput) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<ReceiptOutcome>('done');
  const [attendees, setAttendees] = useState(action.current);
  const [note, setNote] = useState('');
  const expected = meetCodeFor(action.id);
  const verified = role === 'host' || code === expected;
  const outcomes: { key: ReceiptOutcome; label: string; hint: string }[] = [
    { key: 'done', label: '完成了', hint: '按计划把这件事办完' },
    { key: 'partial', label: '完成一部分', hint: '有推进，可以下次继续' },
    { key: 'missed', label: '没成行', hint: '如实记录，也算一次经验' },
  ];

  function submit() {
    if (!verified) {
      setError('暗号不对，再和发起人核对一下。');
      return;
    }
    onSubmit({ outcome, attendees, note, checklist: checked, role, source: role === 'host' ? 'manual' : 'meet' });
  }

  return (
    <Modal onClose={onClose} label="提交完成回执">
      <div className="meet-modal-heading"><span>COMPLETION RECEIPT</span><h2>{role === 'host' ? '活动结束，' : '碰一碰，'}<br />把这次同路记下来。</h2><p>回执记录到场人数、清单和一句话，它是战报与成长册的唯一依据。</p></div>
      <div className="join-modal-action"><CategoryIcon category={action.category} size={20} /><div><strong>{action.title}</strong><span>{formatDate(action.date)} · {action.time} · {action.meetingPoint}</span></div></div>
      {role === 'guest' && (
        <>
          <label className="field"><span>4 位碰头暗号</span><input className="meet-code-input" value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 4)); setError(''); }} inputMode="numeric" maxLength={4} placeholder="0000" /></label>
          <p className="meet-demo-hint"><Info size={14} />演示提示：本次暗号为 <strong>{expected}</strong>，真实产品中由发起人线下告知。</p>
        </>
      )}
      <div className="receipt-outcome" role="group" aria-label="这次同路的结果">
        {outcomes.map((item) => (
          <button key={item.key} type="button" className={outcome === item.key ? 'active' : ''} onClick={() => setOutcome(item.key)} aria-pressed={outcome === item.key}>
            <strong>{item.label}</strong><small>{item.hint}</small>
          </button>
        ))}
      </div>
      <div className="receipt-attendees">
        <span>实际到场人数</span>
        <div><button type="button" onClick={() => setAttendees((value) => Math.max(1, value - 1))} disabled={attendees <= 1} aria-label="减少到场人数"><Minus size={16} /></button><strong>{attendees}<small> / {action.total}</small></strong><button type="button" onClick={() => setAttendees((value) => Math.min(action.total, value + 1))} disabled={attendees >= action.total} aria-label="增加到场人数"><Plus size={16} /></button></div>
      </div>
      <label className="field"><span>一句话记录（选填）</span><input value={note} onChange={(event) => setNote(event.target.value.slice(0, 40))} placeholder={outcome === 'missed' ? '下次想改的地方是…' : '这次最有用的是…'} /><small>{note.length}/40</small></label>
      {error && <div className="form-error" role="alert"><Info size={17} />{error}</div>}
      <button className="button button-primary modal-primary" disabled={role === 'guest' && code.length !== 4} onClick={submit}><HeartHandshake size={18} />提交回执，生成战报</button>
    </Modal>
  );
}

export function Modal({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  const modalRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    modalRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !modalRef.current) return;
      const focusable = Array.from(modalRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, textarea, [tabindex]:not([tabindex="-1"])'))
        .filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === modalRef.current || !modalRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && !modalRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, []);

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="modal" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={modalRef}><button className="modal-close" onClick={onClose} aria-label="关闭"><X size={20} /></button>{children}</div></div>;
}

export function GuideModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose} label="同路手册">
      <div className="guide-cover"><span>同路手册 · VOL. 01</span><Compass size={34} /><h2>我们不急着成为朋友，<br />先好好同路一次。</h2><p>三个小约定，让同行轻一点，也让出发容易一点。</p></div>
      <div className="guide-list"><div><span>01</span><div><h3>把目的放在人脉前面</h3><p>具体说清要完成什么，不以“交朋友”为名模糊索取陪伴。</p></div></div><div><span>02</span><div><h3>允许安静，也允许退出</h3><p>不强制破冰、交换联系方式或合影；边界不需要被反复解释。</p></div></div><div><span>03</span><div><h3>把安全放在成行前面</h3><p>优先公共区域，保护位置与个人信息。遇到要求缴费、押金、代付或危险运动时及时停止。</p></div></div></div>
      <button className="button button-dark guide-done" onClick={onClose}>知道了，轻松出发<ArrowRight size={17} /></button>
    </Modal>
  );
}

export function JoinModal({ action, onClose, onSubmit }: { action: ActionItem; onClose: () => void; onSubmit: (message: string) => void }) {
  const isJob = action.category === '兼职协作';
  const cloudReady = Boolean(getSession() && getRemoteBase());
  const [message, setMessage] = useState(isJob ? '你好，我已阅读工作内容、报酬和结算方式，想申请这次兼职。我会按时到，并希望先核实发布主体与具体安排。' : '你好，我也想完成这个小目标。时间会准时到，需要的话我可以先做准备。');
  return (
    <Modal onClose={onClose} label={isJob ? '申请兼职协作' : '申请一起同路'}>
      <div className="join-modal-heading"><span>{isJob ? 'CLEAR TERMS FIRST' : 'ONE SMALL STEP'}</span><h2>{isJob ? '先核对，再申请兼职' : '先打个简单的招呼'}</h2><p>{isJob ? '确认主体、报酬与结算方式，不缴纳任何费用或代付款。' : '不用证明自己有趣，说清楚为什么同路就好。'}</p></div>
      <div className="join-modal-action"><CategoryIcon category={action.category} size={20} /><div><strong>{action.title}</strong><span>{formatDate(action.date)} · {action.time}</span></div></div>
      {action.job && <div className="job-apply-details"><JobFacts job={action.job} /><p><ShieldAlert size={15} />主体未经平台认证；报酬不由本原型托管或结算。</p></div>}
      <label className="field"><span>给发起人的话</span><textarea rows={4} value={message} onChange={(event) => setMessage(event.target.value)} maxLength={160} /><small>{message.length}/160</small></label>
      <div className="modal-local-notice"><Info size={17} /><p>{cloudReady ? '申请会真实发送到自建服务器；提交后可在消息线程里继续和发起人商量。' : '当前未登录云端：提交只保存本机申请意向，不会真实发送给发起人。'}</p></div>
      <button className="button button-primary modal-primary" disabled={!message.trim()} onClick={() => onSubmit(message.trim())}>{cloudReady ? (isJob ? '发送兼职申请' : '发送同路申请') : (isJob ? '保存兼职申请意向' : '保存申请意向')}<ArrowRight size={18} /></button>
    </Modal>
  );
}

export function ReportModal({ action, onClose, onSubmit }: { action: ActionItem; onClose: () => void; onSubmit: (reason: ReportReason, detail: string) => void }) {
  const [reason, setReason] = useState<ReportReason>('harassment');
  const [detail, setDetail] = useState('');
  return (
    <Modal onClose={onClose} label="举报这张行动卡">
      <div className="modal-head"><h2>举报这张行动卡</h2><p>{action.title}</p><p>本机会留存一份记录；登录云端同步后，举报会同时提交到自建服务器。服务端目前没有人工审核流程，提交不等于会被处置。</p></div>
      <div className="report-reasons" role="group" aria-label="举报原因">
        {(Object.keys(REPORT_REASON_LABELS) as ReportReason[]).map((key) => (
          <button key={key} type="button" className={reason === key ? 'active' : ''} onClick={() => setReason(key)} aria-pressed={reason === key}>{REPORT_REASON_LABELS[key]}</button>
        ))}
      </div>
      <label className="field"><span>补充说明（可选，最多 200 字）</span><textarea value={detail} onChange={(event) => setDetail(event.target.value.slice(0, 200))} rows={3} placeholder="写清发生了什么，方便你自己回看" /></label>
      <div className="modal-local-notice"><Info size={17} /><p>未登录时举报只留在本机；登录后会提交到服务端，但服务端暂无人工审核。如需帮助请联系学校相关部门。</p></div>
      <button className="button button-primary modal-primary" onClick={() => onSubmit(reason, detail)}>提交这条举报</button>
    </Modal>
  );
}
