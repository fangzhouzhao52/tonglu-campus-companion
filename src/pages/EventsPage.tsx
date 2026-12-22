/**
 * 行动局：模板列表、模板详情、以及一场活动的进行态（开始/暂停/检查点/战报）。
 *
 * 从 App.tsx 抽出。活动进行态存在 localStorage（键前缀 EVENT_STORAGE_PREFIX），
 * 与云端无关；猫鼠双方位置图仍按需 lazy 加载。
 */
import { Suspense, lazy, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  ClipboardCheck,
  Copy,
  Flag,
  Info,
  Map as MapIcon,
  MapPin,
  Pause,
  Play,
  Plus,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Timer,
  UsersRound,
  Zap,
} from 'lucide-react';
import type { EventMode, EventRun, EventTemplate, PublishInput } from '../lib/types';
import {
  EVENT_STORAGE_PREFIX,
  chaseDemoPoints,
  chaseSafety,
  demoCheckpoints,
  eventTemplates,
  scenarioTags,
  trailSafety,
} from '../data/catalog';
import {
  addSession,
  createSession,
  loadSessions,
  modeLabel,
  recentSessions,
  saveSessions,
  sessionDay,
  sessionDuration,
  sessionMeta,
  sessionReportText,
} from '../modules/eventlog';
import type { EventSession } from '../modules/eventlog';
import { Modal } from '../components/Modals';

// 猫鼠双方位置同图：只在追逐模式演示里用到，按需加载
const ChaseTeamsMap = lazy(() => import('../Amap').then((mod) => ({ default: mod.ChaseTeamsMap })));

export function EventsPage({ onOpenEvent, onPublish, onToast }: { onOpenEvent: (id: string) => void; onPublish: (input?: PublishInput) => void; onToast: (message: string) => void }) {
  const [templateOpen, setTemplateOpen] = useState<EventTemplate | null>(null);
  const [sessions] = useState<EventSession[]>(() => loadSessions());
  const recent = recentSessions(sessions, 3);

  async function copySession(session: EventSession) {
    try {
      await navigator.clipboard.writeText(sessionReportText(session));
      onToast('行动战报已复制，可以发给队员');
    } catch {
      onToast('浏览器未允许复制，请手动选中战报文本');
    }
  }

  return (
    <section className="events-page page-shell">
      <div className="events-hero">
        <div className="events-hero-copy">
          <div className="eyebrow"><span />行动局</div>
          <h1>把一场活动，<br />变成可复用的<span>行动局。</span></h1>
          <p>从猫鼠游戏到校园寻迹，同一套安全、检查点和战报底座，适配不同人数、场地和强度。不是再做一个游戏，而是让活动更容易被组织、被完成、被记住。</p>
          <div className="hero-actions">
            <button className="button button-primary" onClick={() => onOpenEvent('cat-mouse')}><Flag size={18} />打开猫鼠游戏旗舰模板</button>
            <a className="text-link" href="#action-square">先看行动卡<ArrowRight size={17} /></a>
          </div>
        </div>
        <div className="events-poster" aria-label="行动局模板路线示意">
          <div className="events-poster-top"><span>ACTION LAB</span><span>2026 / 01</span></div>
          <div className="events-poster-title">选一个模板，<br />让一群人出发。</div>
          <div className="events-poster-map">
            <span className="map-node node-a">集合</span>
            <span className="map-node node-b">任务</span>
            <span className="map-node node-c">战报</span>
            <svg viewBox="0 0 320 150" fill="none" aria-hidden="true"><path d="M30 118C78 122 84 48 142 54C206 60 184 133 248 105C281 90 280 44 300 32" stroke="currentColor" strokeWidth="2.5" strokeDasharray="6 7" /></svg>
          </div>
          <div className="events-poster-foot"><ShieldCheck size={16} /> 安全底座 · 可复制模板 · 活动战报</div>
        </div>
      </div>

      <article className="flagship-card">
        <div className="flagship-copy">
          <span className="flagship-badge">FLAGSHIP · 旗舰模板</span>
          <h2>猫鼠游戏<span>CATCH &amp; SEEK</span></h2>
          <p>校园里已经有很多人在玩，但组织方式还停留在群接龙、地图共享和人工判胜负。同路把它拆成一套可配置的模板：默认寻迹、进阶追逐，安全边界先于热闹。</p>
          <div className="flagship-meta">
            <span><Timer size={16} />60—90 分钟</span>
            <span><UsersRound size={16} />30—100 人</span>
            <span><ShieldAlert size={16} />需组织者开启</span>
          </div>
          <div className="flagship-actions">
            <button className="button button-dark" onClick={() => onOpenEvent('cat-mouse')}>查看旗舰模板<ArrowRight size={17} /></button>
            <button className="text-link" onClick={() => onOpenEvent('cat-mouse')}>先看安全设计<ArrowUpRight size={16} /></button>
          </div>
        </div>
        <div className="flagship-visual" aria-hidden="true">
          <div className="flagship-route">
            <span className="route-chip chip-start">集合</span>
            <span className="route-chip chip-task">任务卡</span>
            <span className="route-chip chip-end">战报</span>
            <svg viewBox="0 0 360 190" fill="none"><path d="M38 150C94 158 92 62 158 74C226 86 198 160 270 126C308 108 306 51 330 38" stroke="currentColor" strokeWidth="3" strokeDasharray="8 9" /></svg>
            <span className="role-chip role-cat">猫队</span>
            <span className="role-chip role-mouse">鼠队</span>
          </div>
          <p>同一张地图，两种安全等级。</p>
        </div>
      </article>

      <div className="events-section-head">
        <div><div className="eyebrow"><span />模板库</div><h2>一个模板库，适配不同场景</h2></div>
        <p>先从低风险的寻迹模式开始，再按场地和组织能力开启追逐。</p>
      </div>
      <div className="template-grid">
        {eventTemplates.map((template) => {
          const Icon = template.icon;
          return (
            <article key={template.id} className={`template-card accent-${template.accent}`}>
              <div className="template-card-top"><span className="template-icon"><Icon size={21} /></span><span>{template.english}</span>{template.flagship && <em>旗舰</em>}</div>
              <h3>{template.name}</h3>
              <p className="template-tagline">{template.tagline}</p>
              <p className="template-desc">{template.description}</p>
              <div className="template-meta"><span><Timer size={14} />{template.duration}</span><span><UsersRound size={14} />{template.scale}</span><span><Zap size={14} />{template.intensity}</span></div>
              <div className="template-scenes">{template.scenarios.map((scene) => <span key={scene}>{scene}</span>)}</div>
              <button className="template-open" onClick={() => template.flagship ? onOpenEvent(template.id) : setTemplateOpen(template)}>查看模板<ArrowRight size={16} /></button>
            </article>
          );
        })}
      </div>

      <section className="session-strip" aria-label="最近完成的行动局场次">
        <div className="session-strip-head">
          <div><div className="eyebrow"><span />我的场次</div><h2>最近完成的场次</h2></div>
          <span className="session-strip-note">只保存在当前浏览器 · 通过安全收尾后才计入</span>
        </div>
        {recent.length ? (
          <div className="session-list">
            {recent.map((item) => (
              <div key={item.id} className="session-row">
                <button className="session-row-open" onClick={() => onOpenEvent(item.templateId)}>
                  <div className="session-row-main">
                    <span className={`session-badge ${item.mode}`}>{modeLabel(item.mode)}</span>
                    <strong>{item.templateName}</strong>
                    <p>{sessionDay(item.finishedAt)} · {sessionMeta(item)} · 用时 {sessionDuration(item)}</p>
                  </div>
                  {item.note && <em>“{item.note}”</em>}
                  <ArrowRight size={17} />
                </button>
                <div className="session-row-actions">
                  <button className="session-action" onClick={() => copySession(item)}><Copy size={14} />复制战报</button>
                  <button className="session-action" onClick={() => onPublish(`复盘：${item.templateName}`)}><ArrowUpRight size={14} />发起复盘</button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="session-empty">还没有完结的场次。跑完一次行动局并确认安全收尾，战报会自动出现在这里，也会同步到「我的同路」。</p>
        )}
      </section>

      <details className="me-fold events-fold">
        <summary><span>安全底座与执行流程</span><small>场景矩阵、四道安全底座、一场行动局的六个动作</small><ChevronDown size={17} /></summary>
        <div className="me-fold-body">
      <section className="scene-matrix">
        <div><div className="eyebrow"><span />场景矩阵</div><h2>换场景，不换底层</h2><p>角色、检查点、任务、时长和安全等级都是配置项。猫鼠游戏只是最热闹的那一个。</p></div>
        <div className="scene-tags">{scenarioTags.map((tag, index) => <span key={tag}><b>{String(index + 1).padStart(2, '0')}</b>{tag}</span>)}</div>
      </section>

      <div className="safety-base">
        <div className="safety-base-head"><div className="eyebrow"><span />安全设计</div><h2>先安全，再热闹</h2></div>
        <div className="safety-base-grid">
          <div><ShieldCheck size={21} /><strong>安全承诺</strong><p>报名即确认边界、退出方式和紧急联系人。</p></div>
          <div><MapPin size={21} /><strong>活动围栏</strong><p>公共区域、禁区和集合点提前标注。</p></div>
          <div><Pause size={21} /><strong>暂停与熔断</strong><p>任何工作人员都能叫停，天气变化立即终止。</p></div>
          <div><ClipboardCheck size={21} /><strong>战报沉淀</strong><p>结束后留下队伍、路线和一句真实感受。</p></div>
        </div>
      </div>

      <div className="event-flow">
        <div className="eyebrow"><span />执行流程</div>
        <h2>一场行动局的六个动作</h2>
        <div className="flow-grid">
          {['选模板', '报名分组', '安全会', '开始行动', '检查点任务', '战报复盘'].map((step, index) => <div key={step}><span>{String(index + 1).padStart(2, '0')}</span><strong>{step}</strong></div>)}
        </div>
      </div>
        </div>
      </details>

      {templateOpen && <TemplateModal template={templateOpen} onClose={() => setTemplateOpen(null)} onUse={() => { onPublish(templateOpen); setTemplateOpen(null); }} />}
    </section>
  );
}

export function TemplateModal({ template, onClose, onUse }: { template: EventTemplate; onClose: () => void; onUse: () => void }) {
  const Icon = template.icon;
  return (
    <Modal onClose={onClose} label={`${template.name}模板说明`}>
      <div className="template-modal-head"><span className={`template-icon accent-${template.accent}`}><Icon size={22} /></span><span>ACTION TEMPLATE</span></div>
      <h2 className="template-modal-title">{template.name}</h2>
      <p className="template-modal-desc">{template.description}</p>
      <div className="template-modal-meta"><span><Timer size={15} />{template.duration}</span><span><UsersRound size={15} />{template.scale}</span><span><Zap size={15} />{template.intensity}</span></div>
      <div className="template-modal-list"><strong>适合场景</strong><p>{template.scenarios.join(' · ')}</p><strong>模板能力</strong><p>{template.highlights.join(' · ')}</p></div>
      <div className="modal-local-notice"><Info size={17} /><p>这是活动模板，不是真实活动。将自动带入说明、步骤与清单，生成 2—5 人本地试跑卡，不会创建群聊或发送通知。</p></div>
      <button className="button button-primary modal-primary" onClick={onUse}>用这个模板发起行动卡<ArrowRight size={18} /></button>
    </Modal>
  );
}

export function EventDetailPage({ template, onBack, onPublish, onToast }: { template: EventTemplate; onBack: () => void; onPublish: (input?: PublishInput) => void; onToast: (message: string) => void }) {
  const [run, setRun] = useState<EventRun>(() => loadEventRun(template.id));
  const [copied, setCopied] = useState(false);
  const [session, setSession] = useState<EventSession | null>(null);
  const { mode, checks, started, paused, done, closeoutConfirmed, finished } = run;
  const safetyItems = mode === 'trail' ? trailSafety : chaseSafety;
  const canStart = checks.length === safetyItems.length;
  const progress = Math.round((done.length / demoCheckpoints.length) * 100);
  const allDone = done.length === demoCheckpoints.length;

  useEffect(() => {
    try {
      localStorage.setItem(`${EVENT_STORAGE_PREFIX}${template.id}`, JSON.stringify(run));
    } catch {
      onToast('行动局进度暂时无法保存在本机');
    }
  }, [run, template.id, onToast]);

  function switchMode(next: EventMode) {
    if (started) return;
    setRun({ mode: next, checks: [], started: false, startedAt: null, paused: false, done: [], closeoutConfirmed: false, finished: false });
  }

  function toggleCheck(index: number) {
    if (started) return;
    setRun((current) => ({ ...current, checks: current.checks.includes(index) ? current.checks.filter((item) => item !== index) : [...current.checks, index] }));
  }

  function startDemo() {
    if (!canStart) return;
    setRun((current) => ({ ...current, started: true, startedAt: new Date().toISOString(), paused: false, done: [], closeoutConfirmed: false, finished: false }));
    onToast('行动局演示已开始，先完成第一站打卡');
  }

  function finishCheckpoint(index: number) {
    setRun((current) => {
      if (current.paused || current.done.includes(index) || (index > 0 && !current.done.includes(index - 1))) return current;
      return { ...current, done: [...current.done, index] };
    });
  }

  function finishDemo() {
    if (!allDone || !closeoutConfirmed) return;
    const finishedAt = new Date().toISOString();
    const record = createSession({
      templateId: template.id,
      templateName: template.name,
      mode,
      startedAt: run.startedAt ?? finishedAt,
      finishedAt,
      teamSize: 3,
      checkpoints: demoCheckpoints.length,
      note: '不追求输赢，先把安全边界和队友照顾好',
    });
    setRun((current) => ({ ...current, paused: false, finished: true }));
    setSession(record);
    const error = saveSessions(addSession(loadSessions(), record));
    onToast(error ?? `行动局战报已生成，用时 ${sessionDuration(record)}`);
  }

  function resetDemo() {
    setRun({ mode, checks: [], started: false, startedAt: null, paused: false, done: [], closeoutConfirmed: false, finished: false });
    setSession(null);
    onToast('演示已重置，可以重新确认安全清单');
  }

  async function copyPlan() {
    const text = `【同路行动局】${template.name}（${mode === 'trail' ? '寻迹模式' : '追逐模式'}）\n${template.duration} · ${template.scale} · ${template.intensity}\n安全确认：\n${safetyItems.map((item, index) => `${index + 1}. ${item}`).join('\n')}\n检查点：\n${demoCheckpoints.map((item) => `${item.code} ${item.name} — ${item.task}`).join('\n')}\n—— 同路·校园同行`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onToast('活动方案已复制，可发给社团负责人');
    } catch {
      onToast('浏览器未允许复制，请手动选中方案文本');
    }
  }

  async function copyReport() {
    const fallback = `【同路行动战报】${template.name} · ${mode === 'trail' ? '寻迹模式' : '追逐模式'}\n队伍：鼠队 · 3 人\n用时：58 分钟\n路线：${demoCheckpoints.map((item) => item.name).join(' → ')}\n感受：不追求输赢，先把安全边界和队友照顾好。\n—— 同路·校园同行`;
    const text = session ? `${sessionReportText(session)}\n路线：${demoCheckpoints.map((item) => item.name).join(' → ')}` : fallback;
    try {
      await navigator.clipboard.writeText(text);
      onToast('行动战报已复制');
    } catch {
      onToast('浏览器未允许复制，请手动选中战报文本');
    }
  }

  return (
    <section className="event-page page-shell">
      <div className="detail-topbar"><button className="back-link" onClick={onBack}><ArrowLeft size={17} />返回行动局</button><button className="share-button" onClick={copyPlan}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '方案已复制' : '复制活动方案'}</button></div>
      <div className="event-hero">
        <div>
          <div className="event-labels"><span className="event-flagship">FLAGSHIP TEMPLATE</span><span className="event-mode-label">{template.modeLabel}</span></div>
          <h1>{template.name}<span>{template.english}</span></h1>
          <p>{template.description}</p>
          <div className="event-hero-tags">{template.scenarios.map((scene) => <span key={scene}>{scene}</span>)}</div>
          <div className="event-status-line" aria-label="活动状态流转演示">
            {['草稿', '已发布', '报名中', '待签到', '进行中', '待确认', '已完结'].map((status, index) => {
              const activeIndex = finished ? 6 : allDone ? 5 : started ? 4 : 2;
              return <span key={status} className={index < activeIndex ? 'done' : index === activeIndex ? 'active' : ''}>{status}</span>;
            })}
          </div>
        </div>
        <div className="event-stats">
          <div><Timer size={19} /><strong>{template.duration}</strong><span>建议时长</span></div>
          <div><UsersRound size={19} /><strong>{template.scale}</strong><span>建议规模</span></div>
          <div><ShieldAlert size={19} /><strong>{template.intensity}</strong><span>安全等级</span></div>
        </div>
      </div>

      <div className="event-layout">
        <div className="event-main">
          <section className="event-panel">
            <div className="detail-section-title"><span>01</span><h2>先选一种安全的玩法</h2></div>
            <div className="mode-switch" role="group" aria-label="行动模式">
              <button className={mode === 'trail' ? 'active' : ''} disabled={started} onClick={() => switchMode('trail')} aria-pressed={mode === 'trail'}><MapIcon size={18} /><span><strong>寻迹模式</strong><small>默认推荐 · 不共享实时位置</small></span></button>
              <button className={mode === 'chase' ? 'active' : ''} disabled={started} onClick={() => switchMode('chase')} aria-pressed={mode === 'chase'}><Flag size={18} /><span><strong>追逐模式</strong><small>需组织者开启 · 需报备</small></span></button>
            </div>
            <div className={`mode-note ${mode}`}>
              {mode === 'trail' ? <MapIcon size={24} /> : <ShieldAlert size={24} />}
              <div><strong>{mode === 'trail' ? '不追逐，也能把校园跑起来' : '追逐可以很热闹，但边界必须先说清'}</strong><p>{mode === 'trail' ? '小队按检查点完成任务，不共享实时位置，室内场馆、雨天和低体力同学也能参与。' : '仅限校园公共区域，必须报备、值守、划定围栏并设置熔断；位置共享只在活动期间开启，结束后立即停止。'}</p></div>
            </div>
          </section>

          <section className="event-panel">
            <div className="detail-section-title"><span>02</span><h2>开局前，逐项确认安全</h2></div>
            <div className="safety-checklist">
              {safetyItems.map((item, index) => <button key={item} className={checks.includes(index) ? 'checked' : ''} disabled={started} onClick={() => toggleCheck(index)} aria-pressed={checks.includes(index)}>{checks.includes(index) ? <CheckCircle2 size={19} /> : <Circle size={19} />}<span>{item}</span></button>)}
            </div>
            <div className="safety-progress"><span>已确认 {checks.length}/{safetyItems.length}</span><div><i style={{ width: `${Math.round((checks.length / safetyItems.length) * 100)}%` }} /></div></div>
            <button className="button button-primary event-start" disabled={!canStart || started} onClick={startDemo}><Play size={18} />{finished ? '演示已完结' : started ? '演示进行中' : '开始行动局演示'}</button>
            {started ? <p className="event-hint"><Info size={14} />进度已保存在本机；重置演示后可切换模式。</p> : !canStart && <p className="event-hint"><Info size={14} />逐项确认后即可开始；演示不启用真实定位。</p>}
          </section>

          {started && (
            <section className="event-panel demo-panel">
              <div className="demo-head"><span className="demo-live"><span />{finished ? 'COMPLETED' : allDone ? 'TO CONFIRM' : paused ? 'PAUSED' : 'LIVE DEMO'}</span><div className="demo-head-actions"><strong aria-live="polite">{done.length}/{demoCheckpoints.length} 站</strong><button className="demo-reset" onClick={resetDemo}>重置演示</button></div></div>
              <div className="demo-progress"><i style={{ width: `${progress}%` }} /></div>
              {paused && <div className="demo-paused"><Pause size={20} /><div><strong>行动已暂停</strong><p>任何工作人员都可以叫停。所有队伍回到集合点，确认人数后再决定是否继续。</p></div><button className="button button-dark" onClick={() => setRun((current) => ({ ...current, paused: false }))}>继续行动</button></div>}
              <div className="checkpoint-list">
                {demoCheckpoints.map((checkpoint, index) => {
                  const isDone = done.includes(index);
                  const locked = index > 0 && !done.includes(index - 1);
                  return (
                    <div key={checkpoint.code} className={`checkpoint ${isDone ? 'done' : ''} ${locked ? 'locked' : ''}`}>
                      <span className="checkpoint-index">{isDone ? <Check size={16} /> : `0${index + 1}`}</span>
                      <div><strong>{checkpoint.name}</strong><p>{checkpoint.task}</p><small><QrCode size={13} />{checkpoint.code}</small></div>
                      <button disabled={isDone || paused || locked} onClick={() => finishCheckpoint(index)}>{isDone ? '已打卡' : locked ? '按顺序解锁' : '到达打卡'}</button>
                    </div>
                  );
                })}
              </div>
              {mode === 'chase' && (
                <div className="chase-teams-block">
                  <div className="chase-teams-title"><MapIcon size={15} /><strong>双方位置同图</strong><small>追逐模式 · 双方互相可见</small></div>
                  <Suspense fallback={<div className="lazy-map-fallback" aria-hidden="true" />}>
                    <ChaseTeamsMap catPoint={chaseDemoPoints.cat} mousePoint={chaseDemoPoints.mouse} />
                  </Suspense>
                  <p className="event-hint"><Info size={14} />演示坐标，不请求设备定位；真实产品中位置共享仅在活动期间开启，结束后立即停止并删除。</p>
                </div>
              )}
              {!paused && !allDone && <button className="event-pause" onClick={() => setRun((current) => ({ ...current, paused: true }))}><Pause size={15} />暂停行动（X-Card）</button>}
              {allDone && !finished && (
                <div className="event-closeout" aria-live="polite">
                  <div className="event-closeout-head"><ShieldCheck size={23} /><div><span>SAFE CLOSEOUT</span><h2>最后，确认大家安全回来</h2></div></div>
                  <p>检查点已完成，当前处于「待确认」。安全收尾之后，再生成行动战报。</p>
                  <button className={`closeout-check ${closeoutConfirmed ? 'checked' : ''}`} aria-pressed={closeoutConfirmed} onClick={() => setRun((current) => ({ ...current, closeoutConfirmed: !current.closeoutConfirmed }))}>{closeoutConfirmed ? <CheckCircle2 size={19} /> : <Circle size={19} />}<span>{mode === 'trail' ? '确认所有队员已回到集合点并完成人数清点，全程未开启实时位置共享' : '确认所有队员已回到集合点并完成人数清点，实时位置共享已停止'}</span></button>
                  <button className="button button-dark closeout-submit" disabled={!closeoutConfirmed} onClick={finishDemo}><Check size={17} />确认完结并生成战报</button>
                </div>
              )}
              {finished && (
                <div className="event-report" aria-live="polite">
                  <div className="event-report-head"><span>ACTION REPORT</span><h2>这次行动，留下了什么？</h2></div>
                  <div className="event-report-meta">
                    <span>{session ? `${session.teamSize} 人参与` : '鼠队 · 3 人'}</span>
                    <span>{session ? sessionDuration(session) : '58 分钟'}</span>
                    <span>{modeLabel(session?.mode ?? mode)}</span>
                  </div>
                  <p>“{session?.note || '不追求输赢，先把安全边界和队友照顾好。'}”</p>
                  {session && <p className="event-report-saved"><Check size={14} />已存入最近场次 · {sessionDay(session.finishedAt)}，可在「行动局」和「我的同路」查看</p>}
                  <div className="event-report-actions"><button className="button button-dark" onClick={copyReport}><Copy size={16} />复制行动战报</button><button className="button button-ghost" onClick={() => onPublish(`复盘：${template.name}`)}>发起复盘行动卡<ArrowRight size={16} /></button></div>
                </div>
              )}
            </section>
          )}
        </div>

        <aside className="event-aside">
          <button className="button button-primary event-back" onClick={() => onPublish(template)}><Plus size={16} />用模板发起小队试跑卡</button>
          <div className="event-aside-card"><div className="eyebrow"><span />组织者</div><h3>组织者视角</h3><ul><li><Check size={14} />提前报备，明确负责人和值守分工</li><li><Check size={14} />报名时收集安全承诺与紧急联系人</li><li><Check size={14} />开局 10 分钟安全会，演示暂停手势</li></ul></div>
          <div className="event-aside-card event-boundary"><Info size={18} /><h3>演示边界</h3><p>本页展示活动模板与流程，不启用真实定位、不创建真实活动、不发送通知。真实活动需组织者报备并线下执行安全方案。</p></div>
          <button className="button button-ghost event-back" onClick={onBack}><ArrowLeft size={16} />回到模板库</button>
        </aside>
      </div>
    </section>
  );
}

/**
 * 发起人视角的待确认报名：信用受限档（40–59）报名后必须人工确认才能成行。
 * 确认前对方提交回执会被服务端拒绝（403 NEEDS_HOST_CONFIRM），因此不确认就不会产生完成加分。
 */

export function loadEventRun(templateId: string): EventRun {
  const fallback: EventRun = { mode: 'trail', checks: [], started: false, startedAt: null, paused: false, done: [], closeoutConfirmed: false, finished: false };
  try {
    const saved = localStorage.getItem(`${EVENT_STORAGE_PREFIX}${templateId}`);
    if (!saved) return fallback;
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== 'object') return fallback;
    const item = parsed as Record<string, unknown>;
    const mode: EventMode = item.mode === 'chase' ? 'chase' : 'trail';
    const safetyCount = mode === 'trail' ? trailSafety.length : chaseSafety.length;
    const checks = Array.isArray(item.checks)
      ? [...new Set(item.checks.filter((index): index is number => Number.isInteger(index) && index >= 0 && index < safetyCount))]
      : [];
    const started = item.started === true && checks.length === safetyCount;
    const requestedDone = started && Array.isArray(item.done)
      ? item.done.filter((index): index is number => Number.isInteger(index) && index >= 0 && index < demoCheckpoints.length)
      : [];
    const done: number[] = [];
    for (let index = 0; index < demoCheckpoints.length && requestedDone.includes(index); index += 1) done.push(index);
    const allDone = done.length === demoCheckpoints.length;
    const closeoutConfirmed = allDone && item.closeoutConfirmed === true;
    return {
      mode,
      checks,
      started,
      startedAt: started && typeof item.startedAt === 'string' && !Number.isNaN(new Date(item.startedAt).getTime()) ? item.startedAt : null,
      paused: started && !allDone && item.paused === true,
      done,
      closeoutConfirmed,
      finished: allDone && closeoutConfirmed && item.finished === true,
    };
  } catch {
    return fallback;
  }
}
