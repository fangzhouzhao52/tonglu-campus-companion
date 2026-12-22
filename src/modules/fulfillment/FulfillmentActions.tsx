import { useState } from 'react';
import { CalendarClock, Check, Info, ShieldAlert, X } from 'lucide-react';
import { appendCredit, appendMessage, setSchedule } from './store';
import { CREDIT_RULES, canReschedule, cancelPolicy, parseStartAt } from './logic';
import type { FulfillAction } from './types';
import './fulfillment.css';

type Panel = 'none' | 'reschedule' | 'cancel' | 'no-show';

export function FulfillmentActions({
  action,
  onChange,
  onToast,
}: {
  action: FulfillAction;
  onChange: (patch: Partial<FulfillAction>) => void;
  onToast: (msg: string) => void;
}) {
  const [panel, setPanel] = useState<Panel>('none');
  const [nextDate, setNextDate] = useState(action.date);
  const [nextTime, setNextTime] = useState(action.time);
  const [reason, setReason] = useState('');

  const reschedule = canReschedule(action);
  const policy = cancelPolicy(action);
  const start = parseStartAt(action.date, action.time);
  const started = start ? start.getTime() <= Date.now() : false;

  function submitReschedule() {
    const check = canReschedule(action);
    if (!check.ok) {
      onToast(check.reason ?? '这次不能改期');
      return;
    }
    const parsed = parseStartAt(nextDate, nextTime);
    if (!parsed) {
      onToast('新时间读不出来，请用 YYYY-MM-DD 和 HH:mm');
      return;
    }
    if (parsed.getTime() <= Date.now()) {
      onToast('新时间需要晚于现在');
      return;
    }

    const trimmed = reason.trim();
    setSchedule(action.id, { date: nextDate, time: nextTime, at: new Date().toISOString(), reason: trimmed || undefined });
    appendMessage(action.id, 'system', `改期：改为 ${nextDate} ${nextTime}${trimmed ? `（原因：${trimmed}）` : ''}。仅本机记录，不会通知任何人。`);
    onChange({ date: nextDate, time: nextTime });
    setReason('');
    setPanel('none');
    onToast('改期已保存在本机浏览器');
  }

  function confirmCancel() {
    const current = cancelPolicy(action);
    if (!current.ok) {
      onToast(current.reason ?? '这次不能取消');
      return;
    }
    if (current.penalty > 0) appendCredit(action.id, 'late-cancel');
    appendMessage(
      action.id,
      'system',
      `已取消：${action.date} ${action.time} 的这次同路${current.penalty > 0 ? `，距开始不足 2 小时，信用分 -${current.penalty}` : '，距开始超过 2 小时，未扣信用分'}。仅本机记录。`,
    );
    onChange({ joinStatus: 'none' });
    setPanel('none');
    onToast(current.penalty > 0 ? `已取消，信用分 -${current.penalty}` : '已取消，未扣信用分');
  }

  function confirmNoShow() {
    appendCredit(action.id, 'no-show');
    appendMessage(action.id, 'system', `爽约：${action.date} ${action.time} 的这次同路没有发生，信用分 ${CREDIT_RULES['no-show']}。仅本机记录。`);
    setPanel('none');
    onToast('已记录爽约，信用分 -20；原型无法把任务卡标成「爽约」，这里只记信用事件');
  }

  return (
    <section className="fl-card fl-actions" aria-label="履约操作">
      <div className="fl-card-head">
        <div>
          <span className="fl-eyebrow">FULFILLMENT</span>
          <h2>临时有变，就在这里处理</h2>
          <p>改期、取消、爽约都会写进本机记录，并同步到「站内消息」与信用分。</p>
        </div>
        <span className="fl-chip">仅本机 · 无服务端</span>
      </div>

      <div className="fl-rule-line">
        <Info size={14} />
        <span>规则：距开始不足 2 小时改期不允许；距开始不足 2 小时取消信用分 -10，2 小时以上取消不扣分；爽约信用分 -20。</span>
      </div>

      <div className="fl-action-buttons">
        <button type="button" className="button button-ghost" disabled={!reschedule.ok} onClick={() => setPanel(panel === 'reschedule' ? 'none' : 'reschedule')} title={reschedule.ok ? '改期' : reschedule.reason}>
          <CalendarClock size={16} />改期
        </button>
        <button type="button" className="button button-ghost" disabled={!policy.ok} onClick={() => setPanel(panel === 'cancel' ? 'none' : 'cancel')} title={policy.ok ? '取消这次同路' : policy.reason}>
          <X size={16} />取消
        </button>
        <button type="button" className="button button-ghost fl-danger" disabled={!started || Boolean(action.completed)} onClick={() => setPanel(panel === 'no-show' ? 'none' : 'no-show')} title={started ? '记录爽约' : '只有开始时间已经过去的行动才能标记爽约'}>
          <ShieldAlert size={16} />爽约
        </button>
      </div>

      {!reschedule.ok && reschedule.reason && <p className="fl-note">{reschedule.reason}</p>}
      {reschedule.ok && <p className="fl-note">现在距离开始还有 2 小时以上，可以改期。</p>}

      {panel === 'reschedule' && (
        <div className="fl-form">
          <div className="fl-form-row">
            <label className="fl-field"><span>新的日期</span><input type="date" value={nextDate} onChange={(event) => setNextDate(event.target.value)} /></label>
            <label className="fl-field"><span>新的时间</span><input type="time" value={nextTime} onChange={(event) => setNextTime(event.target.value)} /></label>
          </div>
          <label className="fl-field"><span>改期原因（可不填）</span><input value={reason} maxLength={40} placeholder="例如：临时有课，想推迟一小时" onChange={(event) => setReason(event.target.value)} /></label>
          <div className="fl-form-foot">
            <p className="fl-note"><Info size={14} />改期只写在本机，不会推送给任何人。</p>
            <button type="button" className="button button-dark" onClick={submitReschedule}><Check size={16} />保存改期</button>
          </div>
        </div>
      )}

      {panel === 'cancel' && (
        <div className="fl-confirm">
          <strong>确认取消这次同路？</strong>
          <p>{policy.reason}</p>
          <p className="fl-note"><Info size={14} />没有服务端，取消不会通知发布人，任务卡只在本机记录。</p>
          <div className="fl-form-foot">
            <button type="button" className="button button-ghost" onClick={() => setPanel('none')}>再想想</button>
            <button type="button" className="button button-dark" onClick={confirmCancel}>确认取消{policy.penalty > 0 ? `（信用分 -${policy.penalty}）` : '（不扣分）'}</button>
          </div>
        </div>
      )}

      {panel === 'no-show' && (
        <div className="fl-confirm fl-confirm-risk">
          <strong>确认标记爽约？</strong>
          <p>爽约会扣 20 分信用分，且无法撤回。只有在对方确实没有到场时才使用。</p>
          <p className="fl-note"><ShieldAlert size={14} />原型无法把任务卡改成「爽约」状态，只会记录一条信用事件和系统消息。</p>
          <div className="fl-form-foot">
            <button type="button" className="button button-ghost" onClick={() => setPanel('none')}>取消操作</button>
            <button type="button" className="button button-dark" onClick={confirmNoShow}>确认爽约（信用分 -20）</button>
          </div>
        </div>
      )}
    </section>
  );
}
