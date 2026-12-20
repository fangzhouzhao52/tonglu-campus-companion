import { useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, Info, MessageSquare, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { describeRemoteError, RemoteError } from '../../lib/remote/client';
import { getSession } from '../../lib/remote/token';
import {
  isLoggedIn,
  joinAction,
  JOIN_MESSAGE_MAX,
  listThread,
  sendThreadMessage,
  THREAD_TEXT_MAX,
} from '../../lib/remote/threads';
import type { ThreadMessage } from '../../lib/remote/threads';
import './threads.css';

const POLL_MS = 8_000;

type Phase = 'anon' | 'checking' | 'outsider' | 'member' | 'broken';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || '时间未知';
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return time;
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${time}`;
}

/**
 * 云端消息线程面板：登录用户对某张行动卡真正发起申请，并与发起人对话。
 * 消息全部存在自建服务器上，这里不做任何本机伪造。
 */
export function ThreadPanel({
  action,
  onToast,
}: {
  action: { id: string; title: string };
  onToast: (msg: string) => void;
}) {
  const [logged, setLogged] = useState(() => isLoggedIn());
  const [me, setMe] = useState(() => getSession()?.user.id ?? '');
  const [phase, setPhase] = useState<Phase>(() => (isLoggedIn() ? 'checking' : 'anon'));
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [loadError, setLoadError] = useState('');
  const [joinDraft, setJoinDraft] = useState('');
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastIdRef = useRef('');

  const load = useCallback(
    async (silent: boolean) => {
      if (!isLoggedIn()) {
        setPhase('anon');
        return;
      }
      try {
        const list = await listThread(action.id);
        setMessages(list);
        setLoadError('');
        setJoinError('');
        setPhase('member');
      } catch (error) {
        if (error instanceof RemoteError && error.status === 403) {
          setMessages([]);
          setPhase('outsider');
          return;
        }
        // 轮询失败不打断已经读到的消息，只在首次加载时报错。
        if (silent) return;
        setLoadError(describeRemoteError(error));
        setPhase('broken');
      }
    },
    [action.id],
  );

  // 登录状态可能在别处变化（例如先在「云端同步」里登录），窗口重新获得焦点时重读会话。
  useEffect(() => {
    function refreshSession() {
      const session = getSession();
      setMe(session?.user.id ?? '');
      setLogged(Boolean(session && session.token && session.base));
    }
    window.addEventListener('focus', refreshSession);
    return () => window.removeEventListener('focus', refreshSession);
  }, []);

  useEffect(() => {
    if (!logged) {
      setMessages([]);
      setPhase('anon');
      return;
    }
    setMe(getSession()?.user.id ?? '');
    setPhase('checking');
    void load(false);
  }, [logged, load]);

  // 每 8 秒轮询一次；页面不可见时跳过，组件卸载时清掉计时器。
  useEffect(() => {
    if (phase !== 'member') return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void load(true);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [phase, load]);

  useEffect(() => {
    const last = messages[messages.length - 1]?.id ?? '';
    // 只在真的出现新消息时滚动，避免每 8 秒的轮询把正在翻旧消息的人拽回底部。
    if (last === lastIdRef.current) return;
    lastIdRef.current = last;
    const node = listRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [messages]);

  async function handleJoin() {
    const text = joinDraft.trim();
    if (!text) {
      onToast('先写一句想对发起人说的话，再申请加入');
      return;
    }
    if (text.length > JOIN_MESSAGE_MAX) {
      onToast(`留言最多 ${JOIN_MESSAGE_MAX} 字，请删短一些`);
      return;
    }
    setJoining(true);
    setJoinError('');
    try {
      const result = await joinAction(action.id, text);
      setMessages(result.messages);
      setJoinDraft('');
      setPhase('member');
      onToast('已加入这条线程，你的留言已经送到发起人那边');
    } catch (error) {
      const reason = error instanceof Error ? error.message : '申请加入失败，请稍后再试';
      setJoinError(reason);
      onToast(reason);
    } finally {
      setJoining(false);
    }
  }

  async function handleSend() {
    const text = draft.trim();
    if (!text) {
      onToast('消息不能为空，写一句再发');
      return;
    }
    if (text.length > THREAD_TEXT_MAX) {
      onToast(`一条消息最多 ${THREAD_TEXT_MAX} 字，请删短一些`);
      return;
    }
    setSending(true);
    setSendError('');
    try {
      const message = await sendThreadMessage(action.id, text);
      setMessages((current) => (current.some((item) => item.id === message.id) ? current : [...current, message]));
      setDraft('');
    } catch (error) {
      // 失败时保留草稿，让用户可以改一改再发。
      const reason = error instanceof Error ? error.message : '发送失败，请稍后再试';
      setSendError(reason);
      onToast(reason);
    } finally {
      setSending(false);
    }
  }

  const badge = phase === 'member' ? '已加入线程' : phase === 'outsider' ? '未加入' : phase === 'anon' ? '未登录' : '检查中';

  return (
    <section className="thread-panel" aria-label="云端消息线程">
      <header className="thread-head">
        <div className="thread-head-text">
          <span className="thread-eyebrow">CLOUD THREAD</span>
          <h2>和发起人对话</h2>
          <p>围绕《{action.title}》的申请与商量。消息经过你配置的自建服务器，双方看到的是同一份记录。</p>
        </div>
        <span className={`thread-badge ${phase === 'member' ? 'on' : ''}`}>{badge}</span>
      </header>

      {phase === 'anon' && (
        <div className="thread-notice">
          <ShieldCheck size={18} />
          <div>
            <strong>登录云端同步后，才能和发起人真正对话</strong>
            <p>现在没有登录云端账号，这里既不会显示别人的消息，也不会把你说的话发出去。请先在「云端同步」里登录，再回到这张卡。</p>
          </div>
        </div>
      )}

      {phase === 'checking' && (
        <div className="thread-skeleton" role="status" aria-label="正在确认这条线程的参与者并加载消息">
          <span aria-hidden="true" />
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </div>
      )}

      {phase === 'broken' && (
        <div className="thread-notice error">
          <Cloud size={18} />
          <div>
            <strong>这条线程暂时读不出来</strong>
            <p>{loadError || '网络请求没有完成，请稍后再试。'}</p>
          </div>
          <button type="button" className="button button-ghost thread-retry" onClick={() => void load(false)}>
            <RefreshCw size={15} />重试
          </button>
        </div>
      )}

      {phase === 'outsider' && (
        <div className="thread-join">
          <p className="thread-join-lead">
            发一条申请留言，加入后你们就在这条线程里对话。留言会署上你的云端用户名，发起人打开这张卡就能看到。
          </p>
          <label className="thread-field">
            <span>
              想对发起人说的话（{joinDraft.trim().length}/{JOIN_MESSAGE_MAX}）
            </span>
            <textarea
              rows={3}
              value={joinDraft}
              maxLength={JOIN_MESSAGE_MAX}
              placeholder="例如：我下午三点到图书馆正门，可以一起上去；需要我带什么吗？"
              onChange={(event) => setJoinDraft(event.target.value)}
            />
          </label>
          {joinError && <p className="thread-error">{joinError}</p>}
          <div className="thread-foot">
            <p className="thread-hint">
              <Info size={13} />加入会写一条系统消息，让双方都知道你不是路过；不想加入就别留联系方式。
            </p>
            <button type="button" className="button button-dark thread-submit" disabled={joining} onClick={() => void handleJoin()}>
              <Send size={16} />
              {joining ? '正在加入…' : '申请加入并留言'}
            </button>
          </div>
        </div>
      )}

      {phase === 'member' && (
        <>
          <div className="thread-list" ref={listRef} role="log" aria-live="polite">
            {messages.length ? (
              messages.map((message) => {
                const mine = message.kind === 'user' && Boolean(me) && message.authorId === me;
                const tone = message.kind === 'system' ? 'is-system' : mine ? 'is-mine' : 'is-other';
                return (
                  <article key={message.id} className={`thread-bubble ${tone}`}>
                    <p>{message.text}</p>
                    <small>
                      {message.kind === 'system' ? '系统记录' : mine ? '我' : message.authorName || '同路人'} · {formatAt(message.at)}
                    </small>
                  </article>
                );
              })
            ) : (
              <div className="thread-empty">
                <MessageSquare size={22} />
                <strong>线程已经建立，但还没人开口</strong>
                <p>可以先说清楚你几点到、在哪个门碰头，或者问一句还需要带什么。发起人是真实账号，但不一定会及时回复。</p>
              </div>
            )}
          </div>

          <div className="thread-composer">
            <label className="thread-field">
              <span>
                写一条消息（{draft.trim().length}/{THREAD_TEXT_MAX}）
              </span>
              <textarea
                rows={2}
                value={draft}
                maxLength={THREAD_TEXT_MAX}
                placeholder="回车发送，Shift + 回车换行"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.shiftKey) return;
                  if (event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (!sending) void handleSend();
                }}
              />
            </label>
            {sendError && <p className="thread-error">{sendError}</p>}
            <div className="thread-foot">
              <p className="thread-hint">
                <Info size={13} />每 8 秒自动拉一次新消息；页面切到后台时会暂停。
              </p>
              <button type="button" className="button button-dark thread-submit" disabled={sending} onClick={() => void handleSend()}>
                <Send size={16} />
                {sending ? '发送中…' : '发送'}
              </button>
            </div>
          </div>
        </>
      )}

      <p className="thread-footnote">
        <Info size={13} />
        消息存在这台自建服务器上：服务器所在平台发版、迁移或重建数据目录时可能被清零。对方是真实的同路账号，但不保证回复；见面仍请留在公共场合。
      </p>
    </section>
  );
}
