import { useEffect, useMemo, useState } from 'react';
import { BellRing, Info, MonitorSmartphone, Server, ShieldCheck } from 'lucide-react';
import type { ActionItem } from '../../lib/types';
import { buildReminders, getPermission, isPushSupported, registerPush, unregisterPush } from '../../lib/remote/push';
import './push.css';

type Phase = 'checking' | 'unsupported' | 'denied' | 'idle' | 'subscribed';

const PHASE_LABEL: Record<Phase, string> = {
  checking: '检查中',
  unsupported: '当前浏览器不支持',
  denied: '通知权限被拒绝',
  idle: '已授权，尚未开启',
  subscribed: '已开启关页提醒',
};

/**
 * 关页提醒面板：把行动卡的时间上报成「开始前 30 分钟」的推送订阅。
 * 推送内容只有标题与时间，聊天内容不会进入通知。
 */
export function PushPanel({ actions, onToast }: { actions: ActionItem[]; onToast: (m: string) => void }) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [busy, setBusy] = useState(false);
  const reminders = useMemo(() => buildReminders(actions), [actions]);

  useEffect(() => {
    let alive = true;

    async function detect() {
      if (!isPushSupported()) {
        if (alive) setPhase('unsupported');
        return;
      }
      let subscribed = false;
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = registration ? await registration.pushManager.getSubscription() : null;
        subscribed = Boolean(subscription);
      } catch {
        subscribed = false;
      }
      if (!alive) return;
      const permission = getPermission();
      if (subscribed && permission === 'granted') setPhase('subscribed');
      else if (permission === 'denied') setPhase('denied');
      else setPhase('idle');
    }

    void detect();
    return () => {
      alive = false;
    };
  }, []);

  async function handleEnable() {
    if (busy) return;
    setBusy(true);
    try {
      await registerPush(reminders);
      setPhase('subscribed');
      onToast(
        reminders.length
          ? `已开启关页提醒：${reminders.length} 个行动会在开始前 30 分钟提醒你`
          : '已开启关页提醒；当前没有可提醒的未来行动，下次开启页面时再上报时间',
      );
    } catch (error) {
      onToast(error instanceof Error ? error.message : '开启提醒失败，请稍后再试');
      if (getPermission() === 'denied') setPhase('denied');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable() {
    if (busy) return;
    setBusy(true);
    try {
      await unregisterPush();
      setPhase(getPermission() === 'denied' ? 'denied' : 'idle');
      onToast('已关闭关页提醒，之后不会再有行动提醒推送');
    } catch (error) {
      setPhase('idle');
      onToast(error instanceof Error ? error.message : '关闭提醒时出错，本地订阅已关闭');
    } finally {
      setBusy(false);
    }
  }

  const canToggle = phase === 'idle' || phase === 'subscribed';
  const subscribed = phase === 'subscribed';

  return (
    <section className="push-panel" aria-label="关页提醒">
      <header className="push-head">
        <div className="push-head-text">
          <span className="push-eyebrow">PUSH REMINDER</span>
          <h2>关掉页面，也能收到行动提醒</h2>
          <p>把即将开始的行动上报给自建服务器，到点由服务器推一条系统通知，不依赖页面一直开着。</p>
        </div>
        <span className={`push-badge ${subscribed ? 'on' : ''}`}>{PHASE_LABEL[phase]}</span>
      </header>

      <p className="push-count">
        <BellRing size={15} />
        当前会提醒 <strong>{reminders.length}</strong> 个行动（开始前 30 分钟）；没有时间或时间已过的行动不计入。
      </p>

      <div className="push-actions">
        <button
          type="button"
          className={`button ${subscribed ? 'button-ghost' : 'button-dark'} push-submit`}
          disabled={!canToggle || busy}
          onClick={() => void (subscribed ? handleDisable() : handleEnable())}
        >
          <BellRing size={16} />
          {busy ? '处理中…' : subscribed ? '关闭提醒' : '开启关页提醒'}
        </button>
        {phase === 'unsupported' && <span className="push-inline-note">换成 Chrome / Edge / Safari 16.4+，并用 https 打开后再试。</span>}
        {phase === 'denied' && <span className="push-inline-note">请在浏览器站点设置里把「通知」改为允许，然后刷新本页。</span>}
      </div>

      <ul className="push-facts">
        <li>
          <ShieldCheck size={15} />
          <span>推送里只有任务标题与提醒时间，不含聊天内容、地址和用户名；通知内容在锁屏上可见，介意的话可以不开。</span>
        </li>
        <li>
          <Server size={15} />
          <span>提醒记录存在这台自建服务器上：服务器发版、迁移或重建数据目录会把订阅清零，需要回来重新开启。</span>
        </li>
        <li>
          <MonitorSmartphone size={15} />
          <span>iPhone / iPad 需要先在 Safari 里用「分享 → 添加到主屏幕」，从主屏幕图标打开后才能开启（iOS 16.4 及以上）。</span>
        </li>
      </ul>

      <p className="push-footnote">
        <Info size={13} />
        浏览器通知的到达时间由系统决定，可能有几分钟延迟；它只是提醒，不代替你自己确认时间和地点。
      </p>
    </section>
  );
}
