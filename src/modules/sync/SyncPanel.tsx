import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { CloudUpload, Download, LogOut, Mail, MessageCircle, Music2, Phone, RefreshCw, Server, ShieldAlert, Upload } from 'lucide-react';
import { exportSnapshot, health, requestPhoneCode, restoreSnapshot } from '../../lib/remote/api';
import type { OAuthProvider, RestoreInput } from '../../lib/remote/api';
import { RemoteError, describeRemoteError } from '../../lib/remote/client';
import { getRemoteBase, normalizeBase, setRemoteBase } from '../../lib/remote/config';
import { getLastUsername } from '../../lib/remote/token';
import { restoredActionCount, useSyncState } from '../../lib/remote/sync';
import type { ConnectMode, SyncStatus } from '../../lib/remote/sync';
import './sync.css';

type Notice = { tone: 'ok' | 'error'; text: string };
type AuthMethod = 'phone' | 'email' | 'password' | 'oauth';

const CHANNEL_LABELS = {
  password: '用户名账号',
  email: '邮箱账号',
  phone: '手机号账号',
  oauth: '第三方演示账号',
} as const;

type PendingRestore = {
  name: string;
  payload: RestoreInput;
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '尚未同步';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dateStamp(date = new Date()): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

/** 备份接口的错误和普通同步不同：密钥错误常返回 401/403，不能套用「只能改自己的卡」那句。 */
function backupErrorText(error: unknown): string {
  if (error instanceof RemoteError) {
    if (error.status === 401 || error.status === 403) {
      return '备份密钥不正确或未登录：请核对服务端配置的 x-export-key，填到上面「备份密钥」后再试。';
    }
    if (error.status === 404) {
      return '服务端没有开启备份接口（HTTP 404），可能是旧版本；请部署包含 /api/export 与 /api/restore 的新版本。';
    }
    if (error.status !== undefined && error.status >= 500) {
      return `服务端处理备份时出错（HTTP ${error.status}），请稍后重试；若持续失败请把这条提示发给维护者。`;
    }
  }
  return describeRemoteError(error);
}

function toRestoreInput(raw: unknown): RestoreInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.actions)) return null;
  return {
    actions: record.actions as RestoreInput['actions'],
    reports: Array.isArray(record.reports) ? record.reports as RestoreInput['reports'] : [],
    creditEvents: Array.isArray(record.creditEvents) ? record.creditEvents as RestoreInput['creditEvents'] : [],
  };
}

const STATUS_LABEL: Record<SyncStatus, string> = {
  idle: '未连接',
  syncing: '同步中',
  ok: '已同步',
  error: '同步失败',
  reauth: '需重新登录',
};

export function SyncPanel({ onToast }: { onToast: (msg: string) => void }) {
  const { session, status, lastSyncAt, pendingCount, pendingMineCount, error, authenticate, connect, disconnect, sync } = useSyncState();
  const [base, setBase] = useState<string>(() => getRemoteBase());
  const [method, setMethod] = useState<AuthMethod>('phone');
  const [username, setUsername] = useState(() => getLastUsername());
  const [password, setPassword] = useState('');
  const [emailMode, setEmailMode] = useState<ConnectMode>('login');
  const [email, setEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeNotice, setCodeNotice] = useState<Notice | null>(null);
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<Notice | null>(null);
  const [exportKey, setExportKey] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<Notice | null>(null);
  const [recoveryNote, setRecoveryNote] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const busy = status === 'syncing';
  const needsReauth = status === 'reauth';

  // 会话失效后把上次用过的用户名回填，避免用户被迫回忆或换名字重建账号。
  useEffect(() => {
    if (!needsReauth) return;
    setUsername((current) => current || getLastUsername());
  }, [needsReauth]);

  function prepareBase(): string | null {
    const normalized = normalizeBase(base);
    if (!normalized) {
      setProbe({
        tone: 'error',
        text: '服务器地址不合法：必须以 https:// 开头；只有本机调试可以用 http://localhost 开头，且不要带 /api 后缀。',
      });
      return null;
    }
    setRemoteBase(normalized);
    setBase(normalized);
    setProbe(null);
    return normalized;
  }

  async function handleConnect(mode: ConnectMode) {
    if (!prepareBase()) return;
    await connect(username, password, mode);
  }

  async function handleEmail() {
    if (!prepareBase()) return;
    await authenticate({ method: 'email', mode: emailMode, email, password: emailPassword, nickname });
  }

  async function handleSendCode() {
    if (!prepareBase()) return;
    setCodeBusy(true);
    setCodeNotice(null);
    setChallengeId('');
    setPhoneCode('');
    try {
      const payload = await requestPhoneCode(phone.replace(/\D/g, ''));
      setChallengeId(payload.challengeId);
      setPhoneCode(payload.demoCode);
      setCodeNotice({
        tone: 'ok',
        text: `服务器演示码：${payload.demoCode}。已为你填入，5 分钟内有效；没有发送真实短信。`,
      });
      onToast('演示验证码已生成，未发送短信');
    } catch (err) {
      setCodeNotice({ tone: 'error', text: describeRemoteError(err) });
    } finally {
      setCodeBusy(false);
    }
  }

  async function handlePhone() {
    if (!prepareBase()) return;
    await authenticate({ method: 'phone', phone, code: phoneCode, challengeId, nickname });
  }

  async function handleProvider(provider: OAuthProvider) {
    if (!prepareBase()) return;
    await authenticate({ method: 'oauth', provider });
  }

  async function handleTest() {
    const normalized = prepareBase();
    if (!normalized) return;
    setProbing(true);
    try {
      const info = await health();
      setProbe({
        tone: 'ok',
        text: `连接成功：服务版本 ${info.version}，实例 ${info.instanceId || '未提供'}，当前 ${info.users} 个账号、${info.actions} 张行动卡，服务器时间 ${formatDateTime(info.time)}。`,
      });
      onToast('云端连接正常');
    } catch (err) {
      setProbe({ tone: 'error', text: describeRemoteError(err, normalized) });
    } finally {
      setProbing(false);
    }
  }

  async function handleSync() {
    const result = await sync();
    if (!result) {
      onToast('同步失败，本机数据已保留，可稍后重试');
      return;
    }
    if (result.needsReauth) {
      const count = result.pendingMineCount ?? 0;
      setRecoveryNote(null);
      onToast(`服务器数据被重置：请用同一个用户名重新注册，本机 ${count} 张卡片会自动回传`);
      return;
    }
    if (result.recovered) {
      const count = result.restoredCount ?? 0;
      const text = `检测到服务器数据被重置，已从本机副本回传 ${count} 张行动卡`;
      setRecoveryNote(text);
      onToast(text);
      return;
    }
    setRecoveryNote(null);
    onToast(`云端同步完成：拉取 ${result.pulled} 张，上传 ${result.pushed} 张`);
  }

  function handleDisconnect() {
    disconnect();
    onToast('已退出云端账号，数据仍保存在本机');
  }

  /** 备份操作的前置校验：未登录、缺密钥都给出明确中文提示。 */
  function requireBackupReady(): { key: string; token: string } | null {
    if (!session?.token) {
      setBackupNotice({ tone: 'error', text: '还没有登录云端账号。请先通过任一登录方式登录，再导出或恢复备份。' });
      return null;
    }
    const key = exportKey.trim();
    if (!key) {
      setBackupNotice({ tone: 'error', text: '请先填写「备份密钥」：它对应服务端配置的 x-export-key，留空无法调用导出与恢复接口。' });
      return null;
    }
    return { key, token: session.token };
  }

  async function handleExport() {
    const ready = requireBackupReady();
    if (!ready) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const snapshot = await exportSnapshot(ready.key, ready.token);
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tonglu-cloud-backup-${dateStamp()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setBackupNotice({
        tone: 'ok',
        text: `已导出 ${snapshot.actions.length} 张行动卡、${snapshot.reports.length} 条举报记录（导出时间 ${formatDateTime(snapshot.exportedAt)}），文件名为 tonglu-cloud-backup-${dateStamp()}.json。`,
      });
      onToast('云端备份已导出，请另存到本机或网盘');
    } catch (err) {
      setBackupNotice({ tone: 'error', text: backupErrorText(err) });
    } finally {
      setBackupBusy(false);
    }
  }

  async function handlePickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBackupNotice(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const payload = toRestoreInput(parsed);
      if (!payload) {
        setBackupNotice({ tone: 'error', text: '这个文件不是同路备份：缺少 actions 数组。请选择「导出云端备份」下载的 JSON 文件。' });
        return;
      }
      setPendingRestore({ name: file.name, payload });
    } catch {
      setBackupNotice({ tone: 'error', text: '文件无法解析为 JSON，请确认选中的是导出的 tonglu-cloud-backup-*.json。' });
    }
  }

  async function handleConfirmRestore() {
    const ready = requireBackupReady();
    if (!ready) return;
    if (!pendingRestore) {
      setBackupNotice({ tone: 'error', text: '还没有选择备份文件，请先点「从备份恢复」选择 JSON 文件。' });
      return;
    }
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const result = await restoreSnapshot(ready.key, pendingRestore.payload, ready.token);
      const restored = restoredActionCount(result) || pendingRestore.payload.actions.length;
      setBackupNotice({
        tone: 'ok',
        text: `已把 ${restored} 张行动卡合并写回服务器（来源文件 ${pendingRestore.name}）。正在拉取一次同步确认。`,
      });
      onToast(`备份已恢复：${restored} 张行动卡`);
      setPendingRestore(null);
      await handleSync();
    } catch (err) {
      setBackupNotice({ tone: 'error', text: backupErrorText(err) });
    } finally {
      setBackupBusy(false);
    }
  }

  return (
    <section className="sync-panel" aria-labelledby="sync-panel-title">
      <header className="sync-head">
        <div className="sync-head-text">
          <span className="sync-eyebrow">可选功能</span>
          <h2 id="sync-panel-title">账号与云端同步</h2>
          <p>默认只写本机。用手机、邮箱、原用户名或第三方演示授权登录后，行动卡会同时保存在本机与这台服务器；断网时照旧用本机数据。</p>
        </div>
        <span className={`sync-status sync-status-${status}`}>{STATUS_LABEL[status]}</span>
      </header>

      {needsReauth && (
        <div className="sync-alert sync-alert-reauth" role="alert">
          <strong>服务器数据被重置，原账号已不存在</strong>
          <p>
            请用原方式重新登录或注册（原用户名账号请保持用户名不变），本机 {pendingMineCount} 张卡片会自动回传。本机行动卡一张都没删，重新注册不会丢数据。
          </p>
        </div>
      )}

      {!session ? (
        <div className="sync-body">
          <label className="field" htmlFor="sync-base">
            <span>服务器地址<small>所有登录方式共用这一台服务器</small></span>
            <input
              id="sync-base"
              name="sync-base"
              value={base}
              onChange={(event) => setBase(event.target.value)}
              placeholder="https://<你的服务>/"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <div className="sync-actions sync-server-actions">
            <button className="button button-ghost" type="button" onClick={() => void handleTest()} disabled={probing || busy}>
              <Server size={17} />
              {probing ? '正在测试连接…' : '连接测试'}
            </button>
          </div>

          <div className="sync-auth-tabs" role="tablist" aria-label="登录或注册方式">
            {([
              ['phone', '手机验证码'],
              ['email', '邮箱密码'],
              ['password', '用户名'],
              ['oauth', '第三方演示'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={method === key}
                className={method === key ? 'active' : ''}
                onClick={() => setMethod(key)}
                disabled={busy}
              >
                {label}
              </button>
            ))}
          </div>

          {method === 'phone' && (
            <div className="sync-auth-method" role="tabpanel">
              <div className="field-row">
                <label className="field" htmlFor="sync-phone">
                  <span>手机号</span>
                  <input
                    id="sync-phone"
                    name="sync-phone"
                    value={phone}
                    onChange={(event) => {
                      setPhone(event.target.value);
                      setChallengeId('');
                      setPhoneCode('');
                      setCodeNotice(null);
                    }}
                    placeholder="11 位中国大陆手机号"
                    inputMode="tel"
                    autoComplete="tel"
                    maxLength={11}
                  />
                </label>
                <label className="field" htmlFor="sync-phone-nickname">
                  <span>昵称<small>可选，首次登录时使用</small></span>
                  <input
                    id="sync-phone-nickname"
                    name="sync-phone-nickname"
                    value={nickname}
                    onChange={(event) => setNickname(event.target.value)}
                    placeholder="例如 同路小周"
                    autoComplete="nickname"
                    maxLength={12}
                  />
                </label>
              </div>
              <label className="field" htmlFor="sync-phone-code">
                <span>验证码<small>服务端演示码，5 分钟有效</small></span>
                <div className="sync-code-row">
                  <input
                    id="sync-phone-code"
                    name="sync-phone-code"
                    value={phoneCode}
                    onChange={(event) => setPhoneCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6 位数字"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                  />
                  <button className="button button-ghost" type="button" onClick={() => void handleSendCode()} disabled={codeBusy || busy}>
                    {codeBusy ? '正在生成…' : challengeId ? '重新获取' : '获取演示码'}
                  </button>
                </div>
              </label>
              {codeNotice && <p className={`sync-alert sync-alert-${codeNotice.tone}`} role="status">{codeNotice.text}</p>}
              <div className="sync-actions">
                <button className="button button-dark" type="button" onClick={() => void handlePhone()} disabled={busy}>
                  <Phone size={17} />
                  验证并登录
                </button>
              </div>
              <p className="sync-hint">演示模式：不会发送短信。新手机号验证后自动注册；连续输错 5 次需重新获取，验证码只能使用一次。</p>
            </div>
          )}

          {method === 'email' && (
            <div className="sync-auth-method" role="tabpanel">
              <div className="sync-auth-mode" role="group" aria-label="邮箱登录或注册">
                <button type="button" className={emailMode === 'login' ? 'active' : ''} onClick={() => setEmailMode('login')} disabled={busy}>已有邮箱，登录</button>
                <button type="button" className={emailMode === 'register' ? 'active' : ''} onClick={() => setEmailMode('register')} disabled={busy}>新邮箱，注册</button>
              </div>
              <div className="field-row">
                <label className="field" htmlFor="sync-email">
                  <span>邮箱</span>
                  <input
                    id="sync-email"
                    name="sync-email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    autoComplete="email"
                    maxLength={64}
                  />
                </label>
                <label className="field" htmlFor="sync-email-password">
                  <span>密码<small>{emailMode === 'register' ? '至少 8 位' : '注册时设置的密码'}</small></span>
                  <input
                    id="sync-email-password"
                    name="sync-email-password"
                    type="password"
                    value={emailPassword}
                    onChange={(event) => setEmailPassword(event.target.value)}
                    placeholder={emailMode === 'register' ? '至少 8 位密码' : '邮箱账号密码'}
                    autoComplete={emailMode === 'register' ? 'new-password' : 'current-password'}
                    maxLength={128}
                  />
                </label>
              </div>
              {emailMode === 'register' && (
                <label className="field" htmlFor="sync-email-nickname">
                  <span>昵称<small>可选，最长 12 字</small></span>
                  <input
                    id="sync-email-nickname"
                    name="sync-email-nickname"
                    value={nickname}
                    onChange={(event) => setNickname(event.target.value)}
                    placeholder="默认取邮箱前缀"
                    autoComplete="nickname"
                    maxLength={12}
                  />
                </label>
              )}
              <div className="sync-actions">
                <button className="button button-dark" type="button" onClick={() => void handleEmail()} disabled={busy}>
                  <Mail size={17} />
                  {emailMode === 'register' ? '注册并登录' : '邮箱登录'}
                </button>
              </div>
              <p className="sync-hint">密码由服务端使用 scrypt 哈希保存；当前不发送邮箱验证邮件，也不提供找回密码邮件。</p>
            </div>
          )}

          {method === 'password' && (
            <div className="sync-auth-method" role="tabpanel">
              <div className="field-row">
                <label className="field" htmlFor="sync-username">
                  <span>用户名</span>
                  <input
                    id="sync-username"
                    name="sync-username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="例如 tonglu-student"
                    autoComplete="username"
                    maxLength={32}
                  />
                </label>
                <label className="field" htmlFor="sync-password">
                  <span>口令<small>至少 6 位</small></span>
                  <input
                    id="sync-password"
                    name="sync-password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="自建账号的口令"
                    autoComplete="current-password"
                    maxLength={64}
                  />
                </label>
              </div>
              <div className="sync-actions">
                <button className="button button-dark" type="button" onClick={() => void handleConnect('login')} disabled={busy}>
                  <CloudUpload size={17} />
                  登录
                </button>
                <button className="button button-ghost" type="button" onClick={() => void handleConnect('register')} disabled={busy}>
                  注册
                </button>
              </div>
              <p className="sync-hint">保留给原有自建账号使用。首次使用这台服务器需要先注册。</p>
            </div>
          )}

          {method === 'oauth' && (
            <div className="sync-auth-method" role="tabpanel">
              <div className="sync-oauth-list">
                <button className="sync-oauth-button" type="button" onClick={() => void handleProvider('wechat')} disabled={busy}>
                  <MessageCircle size={21} />
                  <span><strong>微信授权登录</strong><small>演示授权 · 不跳转真实微信</small></span>
                </button>
                <button className="sync-oauth-button" type="button" onClick={() => void handleProvider('douyin')} disabled={busy}>
                  <Music2 size={21} />
                  <span><strong>抖音授权登录</strong><small>演示授权 · 不跳转真实抖音</small></span>
                </button>
              </div>
              <p className="sync-hint">仅用于演示统一登录流程，不获取真实平台资料；每个浏览器使用独立的演示账号，数据互不共享。正式上线需接入对应平台开放授权。</p>
            </div>
          )}
        </div>
      ) : (
        <div className="sync-body">
          <dl className="sync-meta">
            <div>
              <dt>账号</dt>
              <dd title={session.user.username}>
                {session.user.nickname || session.user.username}
                <small>{CHANNEL_LABELS[session.user.channel || 'password']}</small>
              </dd>
            </div>
            <div>
              <dt>服务器</dt>
              <dd className="sync-meta-url">{session.base}</dd>
            </div>
            <div>
              <dt>最后同步</dt>
              <dd>{formatDateTime(lastSyncAt)}</dd>
            </div>
            <div>
              <dt>待上传</dt>
              <dd>{pendingCount} 张行动卡</dd>
            </div>
          </dl>
          <div className="sync-actions">
            <button className="button button-primary" type="button" onClick={() => void handleSync()} disabled={busy}>
              <RefreshCw size={17} />
              {busy ? '正在同步…' : '立即同步'}
            </button>
            <button className="button button-ghost" type="button" onClick={handleDisconnect}>
              <LogOut size={17} />
              退出登录
            </button>
          </div>
          <p className="sync-note">
            服务器所在平台每次发版都会重建产物目录，云端数据可能被清零。应用会在每次同步时自动用本机副本回传恢复，但长期保存仍需要把服务端的 DATA_DIR 指向持久磁盘。换设备用同一账号登录可看到同一批行动卡；退出登录后仍可离线使用本机数据。
          </p>
        </div>
      )}

      {probe && <p className={`sync-alert sync-alert-${probe.tone}`} role="status">{probe.text}</p>}
      {recoveryNote && <p className="sync-alert sync-alert-ok" role="status">{recoveryNote}</p>}
      {error && <p className="sync-alert sync-alert-error" role="alert">{error}</p>}

      <div className="sync-backup">
        <h3 className="sync-backup-title">整库备份与恢复</h3>
        <p className="sync-hint">
          备用手段：把云端数据导出成 JSON 文件自己收好；等平台发版清零后，再用「从备份恢复」写回服务器。两个操作都需要服务端配置的 x-export-key。
        </p>
        <label className="field" htmlFor="sync-export-key">
          <span>备份密钥（可选）<small>对应服务端 x-export-key</small></span>
          <input
            id="sync-export-key"
            name="sync-export-key"
            type="password"
            value={exportKey}
            onChange={(event) => setExportKey(event.target.value)}
            placeholder="不填则无法导出或恢复"
            autoComplete="off"
            maxLength={128}
          />
        </label>
        <div className="sync-actions">
          <button className="button button-ghost" type="button" onClick={() => void handleExport()} disabled={backupBusy || busy}>
            <Download size={17} />
            {backupBusy ? '处理中…' : '导出云端备份'}
          </button>
          <button
            className="button button-ghost"
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={backupBusy || busy}
          >
            <Upload size={17} />
            从备份恢复
          </button>
          <input
            ref={fileInput}
            id="sync-restore-file"
            name="sync-restore-file"
            className="sync-file-input"
            type="file"
            accept="application/json,.json"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => void handlePickFile(event)}
          />
        </div>
        {pendingRestore && (
          <div className="sync-confirm" role="alert">
            <p>
              将把「{pendingRestore.name}」里的 {pendingRestore.payload.actions.length} 张行动卡合并写回服务器（同 id 覆盖，不删除服务器已有数据）。确认继续？
            </p>
            <div className="sync-actions">
              <button className="button button-primary" type="button" onClick={() => void handleConfirmRestore()} disabled={backupBusy}>
                确认恢复
              </button>
              <button className="button button-ghost" type="button" onClick={() => setPendingRestore(null)}>
                取消
              </button>
            </div>
          </div>
        )}
        {backupNotice && <p className={`sync-alert sync-alert-${backupNotice.tone}`} role="status">{backupNotice.text}</p>}
      </div>

      <p className="sync-disclaimer">
        <ShieldAlert size={15} />
        <span>
          边界说明：同校认证仍然只是本机的邀请码校验，不会上传也不会被服务器复核；这里的登录账号是「同路」自建账号体系，不是学校统一身份认证，不代表校方知情或背书。
        </span>
      </p>
    </section>
  );
}
