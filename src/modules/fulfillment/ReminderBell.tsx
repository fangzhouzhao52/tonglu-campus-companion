import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bell, BellOff, ChevronDown, ChevronUp, Info, X } from 'lucide-react';
import { appendMessage, listReminders, markReminderFired, scheduleReminder } from './store';
import { formatRelative, nextReminderAt, splitReminders } from './logic';
import type { ReminderItem } from './logic';
import type { FulfillAction } from './types';
import './fulfillment.css';

const MAX_TIMERS = 5;
const MAX_DELAY = 2_147_483_647;
/** 只把「一小时内就要到点」的提醒写进持久化，避免为很久以后的行动留下过期排期 */
const NEAR_TERM_WINDOW_MS = 60 * 60 * 1000;

type Scheduled = { id: string; title: string; at: number };

/**
 * 把一小时内即将到点的提醒写进本地存储。
 * 这样即使页面被关掉，下次打开也能从存储里认出「错过的提醒」。
 */
function persistNearTermReminders(actions: FulfillAction[], now: Date): void {
  const nowMs = now.getTime();
  const horizon = nowMs + NEAR_TERM_WINDOW_MS;

  actions.forEach((action) => {
    if (action.completed) return;
    const at = nextReminderAt(action.date, action.time);
    if (!at) return;
    const time = at.getTime();
    if (time <= nowMs || time > horizon) return;
    scheduleReminder(action.id, at.toISOString());
  });
}

/**
 * 弹出提醒通知。
 * 优先用 Service Worker 的 showNotification（页面在后台时也可能弹出），
 * 不可用时降级为页面内 new Notification，两者都失败则返回 'unsupported' 由调用方给出中文说明。
 */
async function showReminderNotification(title: string, body: string, tag: string): Promise<'service-worker' | 'page' | 'unsupported'> {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        await registration.showNotification(title, { body, tag });
        return 'service-worker';
      }
    } catch {
      // SW 通知失败时继续尝试页面通知
    }
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, tag });
      return 'page';
    } catch {
      // 部分浏览器允许权限但禁止直接构造通知，继续降级
    }
  }

  return 'unsupported';
}

export function ReminderBell({ actions, onToast }: { actions: FulfillAction[]; onToast: (msg: string) => void }) {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermission>(() => (supported ? Notification.permission : 'denied'));
  const [scheduled, setScheduled] = useState<Scheduled[]>([]);
  const [missed, setMissed] = useState<ReminderItem[]>([]);
  const [missedOpen, setMissedOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const timers = useRef<number[]>([]);
  // onToast 由父组件传入，次数变化不应导致提醒计时器被重建
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  const actionById = useMemo(() => new Map(actions.map((action) => [action.id, action])), [actions]);

  const candidates = useMemo(() => {
    const now = Date.now();
    return actions
      .filter((action) => !action.completed)
      .map((action) => {
        const at = nextReminderAt(action.date, action.time);
        return at ? { action, at } : null;
      })
      .filter((entry): entry is { action: FulfillAction; at: Date } => entry !== null && entry.at.getTime() > now)
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, MAX_TIMERS);
  }, [actions]);

  const enabled = permission === 'granted';

  /** 触发一条提醒：标记已触发 + 写系统消息 + 尽力弹通知。 */
  const fireReminder = useCallback(async (action: FulfillAction) => {
    markReminderFired(action.id);
    appendMessage(
      action.id,
      'system',
      `提醒已触发：${action.title} 将在 ${action.time} 开始（${action.location}）。仅本机提醒，没有推送服务。`,
    );

    const channel = await showReminderNotification(
      '同路提醒：出发前 30 分钟',
      `${action.title} · ${action.time} · ${action.location}`,
      `tonglu-fulfillment-${action.id}`,
    );

    if (channel === 'unsupported') {
      onToastRef.current(`提醒时间到了：${action.title}（当前浏览器无法弹出系统通知，只能在本页提示）`);
    } else {
      onToastRef.current(`本机提醒：${action.title} 将在 ${action.time} 开始`);
    }
  }, []);

  // 挂载与行动变化时：写入近一小时提醒，并算出「错过的提醒」用于页面重开后的补提醒
  useEffect(() => {
    const now = new Date();
    persistNearTermReminders(actions, now);
    setMissed(splitReminders(listReminders(), now).missed);
  }, [actions]);

  // 页面存活时用定时器按时触发
  useEffect(() => {
    clearTimers();
    const queued: Scheduled[] = [];

    candidates.forEach(({ action, at }) => {
      const delay = at.getTime() - Date.now();
      if (delay <= 0 || delay > MAX_DELAY) return;

      const timer = window.setTimeout(() => {
        void fireReminder(action);
      }, delay);
      timers.current.push(timer);
      queued.push({ id: action.id, title: action.title, at: at.getTime() });
      // 先把排期写进存储，页面被关掉后还能在下次打开时补提醒
      scheduleReminder(action.id, at.toISOString());
    });

    setScheduled(queued);
    return clearTimers;
  }, [candidates, clearTimers, fireReminder]);

  async function enable() {
    if (!supported) {
      onToast('当前浏览器不支持系统通知，只能在本页看倒计时');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') onToast('本机提醒已开启：没有推送服务，浏览器完全关闭时不会收到提醒');
      else if (result === 'denied') onToast('通知权限被拒绝，只能在本页查看待办提醒');
      else onToast('还没有授权，可以再点一次「开启浏览器提醒」');
    } catch {
      onToast('浏览器没有给出通知权限结果，可继续在本页手动查看待办');
    }
  }

  const visibleMissed = missed.filter((item) => !dismissed.includes(item.actionId));

  /** 关闭「错过的提醒」：把这些条目标记为已触发，避免每次打开都重复提示。 */
  function dismissMissed() {
    visibleMissed.forEach((item) => markReminderFired(item.actionId));
    setDismissed((current) => [...current, ...visibleMissed.map((item) => item.actionId)]);
    setMissedOpen(false);
  }

  return (
    <div className="fl-reminder">
      {visibleMissed.length > 0 && (
        <section
          role="status"
          style={{
            marginBottom: 12,
            padding: '10px 12px',
            borderRadius: 12,
            border: '1px solid #e2c163',
            background: '#fdf6dc',
            color: '#6b5312',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <AlertTriangle size={16} />
            <strong style={{ flex: '1 1 auto' }}>你有 {visibleMissed.length} 条错过的提醒</strong>
            <button type="button" className="button button-dark" onClick={() => setMissedOpen((open) => !open)}>
              {missedOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {missedOpen ? '收起' : '查看'}
            </button>
            <button type="button" className="button button-dark" onClick={dismissMissed} aria-label="关闭错过的提醒">
              <X size={14} />
              已读
            </button>
          </div>

          {missedOpen && (
            <ul className="fl-reminder-list" style={{ marginTop: 8 }}>
              {visibleMissed.map((item) => {
                const action = actionById.get(item.actionId);
                return (
                  <li key={item.actionId}>
                    <span>{action ? action.title : '这条行动已不在当前列表'}</span>
                    <small>
                      {new Date(item.at).toLocaleString('zh-CN', { hour12: false })}（{formatRelative(item.at)}）
                    </small>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <div className="fl-reminder-head">
        <div>
          <strong>本机提醒</strong>
          <p>出发前 30 分钟提醒，一次最多排 5 条。关闭页面期间不会弹出提醒，重新打开后会列出「错过的提醒」。</p>
        </div>
        <button type="button" className="button button-dark" onClick={enable} disabled={!supported || enabled}>
          {enabled ? <Bell size={16} /> : <BellOff size={16} />}
          {enabled ? '提醒已开启' : supported ? '开启浏览器提醒' : '浏览器不支持通知'}
        </button>
      </div>

      {!supported && <p className="fl-note fl-note-warn"><Info size={14} />当前浏览器不支持系统通知：只会在本页显示倒计时与站内提示。</p>}
      {supported && permission === 'denied' && <p className="fl-note fl-note-warn"><Info size={14} />通知权限被拒绝：不会弹出系统通知，只能在本页看倒计时。</p>}
      {supported && permission === 'default' && <p className="fl-note"><Info size={14} />还没有授权。只有你点击按钮时才会请求权限。</p>}
      <p className="fl-note">
        <Info size={14} />
        提醒依赖页面停留在后台或前台：本项目没有推送服务，浏览器完全关闭时不会收到任何通知，只会把错过的提醒留到下次打开。
      </p>

      {scheduled.length ? (
        <ul className="fl-reminder-list">
          {scheduled.map((item) => (
            <li key={item.id}>
              <span>{item.title}</span>
              <small>{new Date(item.at).toLocaleString('zh-CN', { hour12: false })}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fl-note">
          <Info size={14} />
          暂时没有可排期的提醒：需要有未完成、且开始时间在 30 分钟以后的行动。
        </p>
      )}
    </div>
  );
}
