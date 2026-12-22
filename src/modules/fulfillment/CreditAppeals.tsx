/**
 * 信用扣分申诉面板。
 *
 * 为什么要有：违约标记由对方发起、不要求证据，而此前「被标记者可以申诉」只是界面文案——
 * 撤销只能由运营方拿 EXPORT_KEY 调审计接口，用户在产品里无处可点。
 * 这里把提交与进度查看做成真实入口（POST /api/appeals、GET /api/me/appeals）。
 *
 * 处理仍在审计侧，不会自动通过；界面如实说明，不做「已受理」之类的假状态。
 */
import { useCallback, useEffect, useState } from 'react';
import { FileWarning, Info, ShieldAlert } from 'lucide-react';
import { describeRemoteError } from '../../lib/remote/client';
import { getRemoteBase } from '../../lib/remote/config';
import { getSession } from '../../lib/remote/token';
import { listMyAppeals, submitAppeal } from '../../lib/remote/api';
import type { AppealRecord } from '../../lib/remote/api';
import type { CreditEvent } from './types';
import { CREDIT_RULE_LABELS, formatRelative } from './logic';

/** 申诉状态的用户可读文案。 */
export const APPEAL_STATUS_LABELS: Record<AppealRecord['status'], string> = {
  pending: '待运营方处理',
  approved: '已通过 · 扣分已撤销',
  rejected: '已驳回',
};

/**
 * 这条扣分能不能申诉：必须是扣分事件、还没被撤销、且服务端没有已受理的申诉。
 * 本机事件（id 不是服务端签发的）服务端查不到，同样不给入口，避免提交后必然 404。
 */
export function canAppeal(event: CreditEvent, appealedEventIds: ReadonlySet<string>): boolean {
  return event.delta < 0 && !event.reversedAt && !appealedEventIds.has(event.id);
}

/** 未登录 / 未配置服务器时的说明：申诉是云端能力，本机演示态没有可申诉的对象。 */
export function appealAvailability(): { ok: boolean; hint: string } {
  if (!getRemoteBase()) return { ok: false, hint: '还没有配置服务器地址，申诉需要连云端后才能提交。' };
  if (!getSession()) return { ok: false, hint: '申诉记录跟着云端账号走，登录云端后才能提交与查看。' };
  return { ok: true, hint: '' };
}

export function CreditAppealPanel({ events, onToast }: { events: CreditEvent[]; onToast: (message: string) => void }) {
  const [appeals, setAppeals] = useState<AppealRecord[]>([]);
  const [note, setNote] = useState('');
  const [openId, setOpenId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState(() => appealAvailability());

  const refresh = useCallback(async () => {
    const gate = appealAvailability();
    setAvailable(gate);
    if (!gate.ok) {
      setAppeals([]);
      return;
    }
    const session = getSession();
    if (!session) return;
    try {
      const result = await listMyAppeals(session.token);
      setAppeals(result.appeals);
      setNote(result.note);
    } catch (error) {
      // 拉不到列表不打断页面：只在展开申诉时再提示一次
      setAppeals([]);
      setNote(describeRemoteError(error));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const appealedIds = new Set(appeals.map((item) => item.eventId));
  const appealable = events.filter((event) => canAppeal(event, appealedIds)).slice(-10).reverse();

  async function submit(event: CreditEvent) {
    const session = getSession();
    if (!session) {
      onToast('登录云端后才能提交申诉');
      return;
    }
    const text = reason.trim();
    if (!text) {
      onToast('请先写一句申诉理由，运营方据此判断');
      return;
    }
    setBusy(true);
    try {
      const result = await submitAppeal(session.token, event.id, text);
      onToast(`申诉已提交：${result.note}`);
      setReason('');
      setOpenId('');
      await refresh();
    } catch (error) {
      onToast(`申诉未提交：${describeRemoteError(error)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fl-card">
      <div className="fl-card-head">
        <div>
          <span className="fl-eyebrow">APPEAL</span>
          <h2>扣分申诉</h2>
          <p>被对方标记的违约可以不认账：提交申诉，运营方核实后撤销扣分，事件留档不删除。</p>
        </div>
      </div>

      {!available.ok ? (
        <p className="fl-note"><Info size={14} />{available.hint}</p>
      ) : (
        <>
          {appealable.length ? (
            <ul className="fl-events">
              {appealable.map((event) => (
                <li key={event.id}>
                  <div>
                    <strong>{CREDIT_RULE_LABELS[event.type]}</strong>
                    <small>{formatRelative(event.at)}{event.reason ? ` · 对方说明：${event.reason}` : ''}</small>
                    {openId === event.id && (
                      <div className="fl-form">
                        <label className="fl-field">
                          <span>申诉理由（必填，最多 500 字）</span>
                          <textarea
                            value={reason}
                            maxLength={500}
                            rows={3}
                            placeholder="例如：当天临时被导师叫走，已提前在消息线程里说明并有对方回复"
                            onChange={(change) => setReason(change.target.value)}
                          />
                        </label>
                        <div className="fl-form-foot">
                          <button type="button" className="button button-ghost" disabled={busy} onClick={() => { setOpenId(''); setReason(''); }}>先不申诉</button>
                          <button type="button" className="button button-dark" disabled={busy} onClick={() => void submit(event)}>
                            {busy ? '提交中…' : '提交申诉'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {openId === event.id ? (
                    <span className="fl-delta minus">{event.delta}</span>
                  ) : (
                    <button type="button" className="text-link" onClick={() => { setOpenId(event.id); setReason(''); }}>
                      申诉 {event.delta}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className="fl-empty">
              <FileWarning size={26} />
              <h3>没有可申诉的扣分</h3>
              <p>只有还没被撤销的扣分事件可以申诉，同一条扣分只受理一次。</p>
            </div>
          )}

          {appeals.length > 0 && (
            <ul className="fl-events">
              {appeals.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{APPEAL_STATUS_LABELS[item.status] ?? item.status}</strong>
                    <small>
                      {CREDIT_RULE_LABELS[item.type as keyof typeof CREDIT_RULE_LABELS] ?? item.type}
                      {' · '}提交于 {formatRelative(item.createdAt)}
                      {item.resolution ? ` · 处理说明：${item.resolution}` : ''}
                    </small>
                  </div>
                  <span className={item.status === 'approved' ? 'fl-delta plus' : 'fl-delta minus'}>{item.delta}</span>
                </li>
              ))}
            </ul>
          )}

          <p className="fl-note">
            <ShieldAlert size={14} />
            {note || '申诉需运营方人工处理，不会自动通过；本项目没有值班人工，处理可能有延迟。'}
          </p>
        </>
      )}
    </div>
  );
}
