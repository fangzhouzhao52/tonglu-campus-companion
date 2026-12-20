import { useState, useSyncExternalStore } from 'react';
import { Sparkles, Trash2 } from 'lucide-react';
import { deleteAction, saveAction } from '../../lib/remote/api';
import { RemoteError, describeRemoteError } from '../../lib/remote/client';
import { getSession } from '../../lib/remote/token';
import type { RemoteSession } from '../../lib/remote/token';
import { getSyncState, subscribeSyncState, syncNow } from '../../lib/remote/sync';
import { loadActions, saveActions } from '../../lib/storage';
import { appendCreated, pruneCreated, readCreated, writeCreated } from './created';
import { buildDemoActions } from './seed';
import './demo.css';

type Notice = { tone: 'ok' | 'error'; text: string };
type Busy = 'none' | 'generate' | 'clean';

/** 快照函数放在模块级，保证 useSyncExternalStore 拿到稳定引用。 */
function readSession(): RemoteSession | null {
  return getSyncState().session;
}

/** 把保存失败翻译成可执行的中文提示，不静默。 */
function demoErrorText(error: unknown): string {
  if (error instanceof RemoteError) {
    if (error.status === 401 || error.kind === 'auth') {
      return '登录状态已失效或账号口令不正确：请在下方「云端同步」重新登录，再回来生成示例卡。';
    }
    if (error.status === 409) {
      return '服务器返回冲突（HTTP 409）：这张示例卡和已有数据撞了，请再点一次「生成两张示例行动卡」，会用新的时间戳重新生成。';
    }
    if (error.kind === 'network') {
      return describeRemoteError(error);
    }
    if (error.status !== undefined && error.status >= 500) {
      return `服务器处理示例数据时出错（HTTP ${error.status}）：请稍后重试，或把这条提示发给维护者。`;
    }
  }
  return describeRemoteError(error);
}

export function DemoPanel({ onToast }: { onToast: (msg: string) => void }) {
  const session = useSyncExternalStore(subscribeSyncState, readSession, readSession);
  const [busy, setBusy] = useState<Busy>('none');
  const [notice, setNotice] = useState<Notice | null>(null);
  /** 本机记录的示例卡 id：决定「清理」按钮是否可用。 */
  const [createdIds, setCreatedIds] = useState<string[]>(() => readCreated());

  const loggedIn = Boolean(session?.token);
  const idle = busy === 'none';
  const canClean = loggedIn && idle && createdIds.length > 0;

  async function handleGenerate() {
    if (busy !== 'none') return;
    const current = getSession();
    if (!current?.token) {
      setNotice({ tone: 'error', text: '先在下方登录云端同步，再生成示例卡。' });
      return;
    }

    setBusy('generate');
    setNotice(null);
    const actions = buildDemoActions();
    const savedIds: string[] = [];
    try {
      for (const action of actions) {
        await saveAction(current.token, action);
        savedIds.push(action.id);
      }
    } catch (error) {
      // 只把真正写进服务器的 id 记到本机，失败的那张留给用户重试。
      if (savedIds.length) setCreatedIds(appendCreated(savedIds));
      const text = savedIds.length > 0
        ? `已生成 ${savedIds.length} 张示例卡，第 ${savedIds.length + 1} 张失败：${demoErrorText(error)}`
        : `生成示例卡失败：${demoErrorText(error)}`;
      setNotice({ tone: 'error', text });
      onToast(savedIds.length > 0 ? `已生成 ${savedIds.length} 张示例卡，其余失败` : '示例卡生成失败，请按提示重试');
      setBusy('none');
      return;
    }

    setCreatedIds(appendCreated(savedIds));

    // 保存响应只证明服务器已有数据：再走一次既有同步，把卡写进本机并让广场重读。
    let pulled = false;
    let needsReauth = false;
    try {
      const result = await syncNow();
      needsReauth = Boolean(result.needsReauth);
      pulled = !needsReauth;
    } catch {
      pulled = false;
    }

    if (pulled) {
      setNotice({ tone: 'ok', text: '已生成 2 张示例卡，并同步到本机。切到广场即可查看。' });
      onToast('已生成 2 张示例卡，切到广场即可查看');
    } else if (needsReauth) {
      setNotice({
        tone: 'error',
        text: '2 张示例卡已写入服务器，但登录状态已失效：请用同一个用户名在下方重新登录，再点「立即同步」。',
      });
      onToast('示例卡已写入服务器，但需要重新登录后才能拉到本机');
    } else {
      setNotice({
        tone: 'error',
        text: '2 张示例卡已写入服务器，但本机拉取失败：请回「云端同步」点「立即同步」，广场就会出现。',
      });
      onToast('示例卡已写入服务器，本机拉取失败，请手动同步一次');
    }
    setBusy('none');
  }

  async function handleClean() {
    if (busy !== 'none') return;
    const current = getSession();
    if (!current?.token) {
      setNotice({ tone: 'error', text: '先在下方登录云端同步，再清理示例卡。' });
      return;
    }

    const targets = createdIds;
    if (!targets.length) {
      setNotice({ tone: 'ok', text: '还没有生成过示例卡，不需要清理。' });
      return;
    }

    setBusy('clean');
    setNotice(null);

    const removed: string[] = [];
    let failed = 0;
    let lastError: unknown = null;
    for (const id of targets) {
      try {
        await deleteAction(current.token, id);
        removed.push(id);
      } catch (error) {
        failed += 1;
        lastError = error;
      }
    }

    // 只有真的删成功的才从本机记录与行动卡里摘掉，失败的留在记录里等重试。
    let storageError: string | null = null;
    if (removed.length) {
      const pruned = pruneCreated(targets, loadActions([]), removed);
      storageError = saveActions(pruned.actions);
      setCreatedIds(writeCreated(pruned.ids));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('tonglu:actions-synced'));
      }
    }

    const storageSuffix = storageError ? `；但本机写入失败：${storageError}` : '';
    if (failed === 0) {
      setNotice({ tone: 'ok', text: `已清理 ${removed.length} 张示例卡，广场里也不会再看到它们${storageSuffix}。` });
      onToast(`已清理 ${removed.length} 张示例卡`);
    } else if (removed.length > 0) {
      setNotice({
        tone: 'error',
        text: `已清理 ${removed.length} 张，${failed} 张失败（可能已被他人删除）。失败的卡还留在记录里，可以再点一次「清理我生成的示例卡」重试${storageSuffix}。`,
      });
      onToast(`已清理 ${removed.length} 张，${failed} 张失败`);
    } else {
      setNotice({ tone: 'error', text: `一张都没清理掉（${failed} 张失败）：${demoErrorText(lastError)}` });
      onToast('示例卡清理失败，请按提示重试');
    }
    setBusy('none');
  }

  return (
    <section className="demo-panel" aria-labelledby="demo-panel-title">
      <header className="demo-head">
        <div className="demo-head-text">
          <span className="demo-eyebrow">评委演示</span>
          <h2 id="demo-panel-title">示例行动卡</h2>
          <p>
            这是给评委和演示用的示例数据：两张卡的标题与描述都标注了「示例」，但会真实写入你登录的自建服务器，
            同一账号在其他设备也能看到。服务器发版清零后，需要重新生成。
          </p>
        </div>
        <span className={`demo-status ${loggedIn ? 'demo-status-ok' : 'demo-status-idle'}`}>
          {loggedIn ? '已登录' : '未登录'}
        </span>
      </header>

      <ul className="demo-list">
        <li className="demo-item">
          <strong>学习成长</strong>
          <span>图书馆自习 · 明天 19:00 · 图书馆南门</span>
        </li>
        <li className="demo-item">
          <strong>运动游戏</strong>
          <span>操场夜跑 · 后天 20:30 · 东操场</span>
        </li>
      </ul>

      <div className="demo-actions">
        <button
          className="button button-primary"
          type="button"
          onClick={() => void handleGenerate()}
          disabled={!loggedIn || busy !== 'none'}
        >
          <Sparkles size={17} />
          {busy === 'generate' ? '正在生成…' : '生成两张示例行动卡'}
        </button>
        <button
          className="button button-ghost"
          type="button"
          onClick={() => void handleClean()}
          disabled={!canClean}
        >
          <Trash2 size={17} />
          {busy === 'clean' ? '正在清理…' : '清理我生成的示例卡'}
        </button>
      </div>

      {!loggedIn && <p className="demo-hint">先在下方登录云端同步，按钮才可用。</p>}
      {!createdIds.length && <p className="demo-hint">还没有生成过示例卡。</p>}
      {createdIds.length > 0 && (
        <p className="demo-hint">本机记录了 {createdIds.length} 张你生成过的示例卡。</p>
      )}
      <p className="demo-hint">
        {'清理只删你本人在这里生成的示例卡，不影响其他用户发布的卡；服务器发版清零后，这些卡在服务器上可能已经不存在，清理结果会如实写成「失败」。'}
      </p>
      {notice && <p className={`demo-alert demo-alert-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
    </section>
  );
}
