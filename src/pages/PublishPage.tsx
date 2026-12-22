/**
 * 发布页：一句话成卡预填、分类/兼职/跑腿表单、发布前校验与敏感词扫描、实时预览。
 * 从 App.tsx 抽出，草稿状态只在本页内持有，发布结果通过 onPublish 交回壳层。
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Briefcase,
  CalendarDays,
  ChevronDown,
  Clock3,
  HeartHandshake,
  Info,
  Minus,
  Package,
  Plus,
  Route,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import type { ActionItem, Draft, PublishInput } from '../lib/types';
import { formatDate, localDateString, tomorrow } from '../lib/utils';
import { enrichActionWithAI, parseActionWithAI } from '../lib/remote/api';
import { getRemoteBase } from '../lib/remote/config';
import { describeScan, scanText } from '../modules/trust';
import { parseIntent } from '../modules/assistant/parseIntent';
import { accentForCategory, categories } from '../data/catalog';
import { Avatar, CategoryIcon, ErrandFacts, JobFacts } from '../components/ActionCard';

// 高德选点器按需加载：不进首屏包，只有真正用到地图时才拉取。
const LocationPicker = lazy(() => import('../Amap').then((mod) => ({ default: mod.LocationPicker })));

function emptyDraft(input: PublishInput = ''): Draft {
  const template = typeof input === 'string' ? undefined : input;
  const title = typeof input === 'string' ? input : `${input.name}｜${input.tagline}`;
  return {
    title: title.slice(0, 36),
    description: template?.description ?? '',
    category: template?.actionDraft.category ?? '办事同行',
    mode: template?.actionDraft.mode ?? '一起办',
    date: tomorrow(),
    time: '16:30',
    location: '',
    locationPoint: null,
    meetingPoint: '',
    total: template?.actionDraft.total ?? 2,
    checklist: template?.actionDraft.checklist.join('\n') ?? '',
    steps: template?.actionDraft.steps ?? ['准时在约定地点碰头，确认彼此的目标', '一起完成这次小目标，中间随时可以沟通', '结束后确认各自安排，不强制继续社交'],
    organization: '',
    compensation: '',
    settlement: '',
    jobSafetyConfirmed: false,
    dropLocation: '',
    dropPoint: null,
    reward: '',
    minCredit: undefined,
  };
}

/** 一句话成卡：把用户随手输入的一句话交给本地语义解析，自动填好卡片字段。 */
function draftFromIdea(idea: string): Draft {
  const base = emptyDraft();
  const parsed = parseIntent(idea);
  if (!parsed) {
    return { ...base, title: idea.slice(0, 36), description: idea };
  }
  return {
    ...base,
    title: parsed.title.trim().length >= 4 ? parsed.title : idea.slice(0, 36),
    description: parsed.description.trim().length >= 10 ? parsed.description : idea,
    category: parsed.category,
    mode: parsed.mode,
    date: parsed.date,
    time: parsed.time,
    total: parsed.total,
    location: parsed.location,
  };
}

function PublishPreview({ draft }: { draft: Draft }) {
  return (
    <div className={`publish-preview accent-${accentForCategory[draft.category]}`}>
      <div className="preview-label"><span>行动卡预览</span><span>LIVE</span></div>
      <div className="preview-paper">
        <div className="action-card-head"><span className="category-badge"><CategoryIcon category={draft.category} />{draft.category}</span><span className="status-dot">还差 {draft.total - 1} 人</span></div>
        <h3>{draft.title || '你还没写下这次的小目标'}</h3>
        <p>{draft.description || '用一两句话告诉同路的人：要做什么、怎么同行，以及需不需要聊天。'}</p>
        {draft.category === '兼职协作' && <JobFacts job={{ organization: draft.organization || '发布主体待填写', compensation: draft.compensation || '报酬标准待填写', settlement: draft.settlement || '结算方式待填写' }} />}
        {draft.category === '跑腿互助' && <ErrandFacts location={draft.location} dropName={draft.dropLocation} reward={draft.reward} />}
        <div className="card-tags"><span>{draft.mode}</span><span>{draft.category === '兼职协作' ? '无押金' : draft.category === '跑腿互助' ? '当面点清' : '新手友好'}</span></div>
        <div className="preview-route"><Route size={20} /><div><strong>{draft.location || '在哪里碰头？'}</strong><span>{formatDate(draft.date)} · {draft.time}</span></div></div>
        <div className="preview-bottom"><div className="host-inline"><Avatar initials="我" small /><strong>我</strong></div><span><UsersRound size={15} />1/{draft.total}</span></div>
      </div>
      <p className="preview-tip"><Info size={14} />发布后仍可补充细节；本原型仅保存到本机。</p>
    </div>
  );
}

export function PublishPage({ initialInput, onCancel, onPublish }: { initialInput: PublishInput; onCancel: () => void; onPublish: (action: ActionItem) => void }) {
  const [init] = useState(() => {
    const base = emptyDraft(initialInput);
    let value = base;
    let fromIdea = false;
    try {
      const raw = sessionStorage.getItem('tonglu-assist-draft');
      if (!raw && typeof initialInput === 'string' && initialInput.trim()) {
        value = draftFromIdea(initialInput);
        fromIdea = true;
        return { value, fromIdea };
      }
      if (!raw) return { value, fromIdea };
      sessionStorage.removeItem('tonglu-assist-draft');
      const parsed = JSON.parse(raw) as Partial<Draft>;
      value = { ...base, ...parsed };
      return { value, fromIdea };
    } catch {
      if (typeof initialInput === 'string' && initialInput.trim()) {
        return { value: draftFromIdea(initialInput), fromIdea: true };
      }
      return { value, fromIdea };
    }
  });
  const [draft, setDraft] = useState<Draft>(init.value);
  const [aiPrefilled] = useState(init.fromIdea);
  const [ideaSource, setIdeaSource] = useState<'local' | 'ai'>('local');
  const [aiModel, setAiModel] = useState('');
  const [aiPending, setAiPending] = useState(false);
  const [enrichBusy, setEnrichBusy] = useState(false);
  const [enrichMsg, setEnrichMsg] = useState('');
  const draftRef = useRef(draft);
  const initialDraftRef = useRef(JSON.stringify(init.value));
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  // 一句话成卡：本地规则先即时预填，再尝试服务端 AI 大模型；用户改过字段就不覆盖
  useEffect(() => {
    if (!init.fromIdea || typeof initialInput !== 'string' || !initialInput.trim() || !getRemoteBase()) return;
    let cancelled = false;
    setAiPending(true);
    parseActionWithAI(initialInput.trim())
      .then((result) => {
        if (cancelled || result.source !== 'ai') return;
        if (JSON.stringify(draftRef.current) !== initialDraftRef.current) return;
        setDraft((prev) => ({ ...prev, ...result.draft }));
        setAiModel(result.model);
        setIdeaSource('ai');
      })
      .catch(() => {
        // 网络或接口异常：保留本地规则结果，不当作 AI 成功
      })
      .finally(() => {
        if (!cancelled) setAiPending(false);
      });
    return () => {
      cancelled = true;
    };
    // 只在进入发布页时尝试一次
  }, []);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLDivElement>(null);
  const template = typeof initialInput === 'string' ? undefined : initialInput;
  const isJob = draft.category === '兼职协作';
  const isErrand = draft.category === '跑腿互助';
  const today = localDateString(new Date());
  const filledCount = [
    draft.title.trim().length >= 4,
    draft.description.trim().length >= 10,
    Boolean(draft.date && draft.time),
    Boolean(draft.location.trim()),
    Boolean(draft.meetingPoint.trim()),
  ].filter(Boolean).length;
  const stepCount = draft.steps.filter((item) => item.trim()).length;
  const checklistCount = draft.checklist.split(/[\n，,]/).map((item) => item.trim()).filter(Boolean).length;

  /** AI 发布补全：只填空白字段，已写好的步骤/清单不被覆盖。 */
  async function enrichWithAI() {
    setEnrichBusy(true);
    setEnrichMsg('');
    try {
      const result = await enrichActionWithAI({
        title: draft.title,
        category: draft.category,
        description: draft.description,
        location: draft.location,
        date: draft.date,
        time: draft.time,
      });
      if (result.source === 'ai') {
        setDraft((prev) => ({
          ...prev,
          steps: prev.steps.some((item) => item.trim()) ? prev.steps : result.draft.steps,
          checklist: prev.checklist.trim() ? prev.checklist : result.draft.checklist.join('\n'),
        }));
        setEnrichMsg(`已由 AI 大模型（${result.model}）补全空白字段，请核对后再发布。`);
      } else {
        setEnrichMsg('服务端未配置 AI 或模型暂时不可用，可先使用模板步骤与清单。');
      }
    } catch {
      setEnrichMsg('AI 补全请求失败，可手动填写或使用模板。');
    } finally {
      setEnrichBusy(false);
    }
  }

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError('');
  }

  function validate() {
    if (draft.title.trim().length < 4) return '再具体一点吧，目标至少写 4 个字。';
    if (draft.description.trim().length < 10) return '补充一句同行方式或注意事项，让同伴知道会发生什么。';
    if (isJob && (!draft.organization.trim() || !draft.compensation.trim() || !draft.settlement.trim())) return '发布兼职前，请填写发布主体、报酬标准和结算方式。';
    if (isErrand && !draft.dropLocation.trim()) return '补一个送达地点，让帮忙的同学知道送到哪。';
    if (!draft.date || !draft.time) return '补上出发日期和开始时间。';
    if (draft.date < today) return '出发日期已经过去，请选择今天或之后的日期。';
    if (!draft.location.trim()) return '写下主要地点，方便同伴判断远近。';
    if (!draft.meetingPoint.trim()) return '补一个容易找到的碰头位置，会让出发更顺利。';
    if (isJob && !draft.jobSafetyConfirmed) return '请确认兼职不向同学收费、收取押金或要求代付。';
    return '';
  }

  function publish() {
    const message = validate();
    if (message) return setError(message);
    const scan = scanText([draft.title, draft.description, draft.location, draft.dropLocation, draft.meetingPoint, draft.reward, draft.organization, ...draft.steps].join(' '));
    if (scan.blocked.length) return setError(describeScan(scan.blocked, scan.warns));
    const action: ActionItem = {
      id: `my-action-${Date.now()}`,
      title: draft.title.trim(),
      description: draft.description.trim(),
      category: draft.category,
      date: draft.date,
      time: draft.time,
      location: draft.location.trim(),
      locationPoint: draft.locationPoint ?? undefined,
      meetingPoint: draft.meetingPoint.trim(),
      current: 1,
      total: draft.total,
      host: { name: '我', initials: '我', meta: '首次发起 · 本机演示身份' },
      mode: draft.mode,
      tags: isJob ? ['无押金', '不代付', '线下核实'] : isErrand ? ['当面点清', '报酬面结', '随时可取消'] : ['新手友好', '边界清晰'],
      steps: draft.steps.map((item) => item.trim()).filter(Boolean),
      checklist: draft.checklist.split(/[\n，,]/).map((item) => item.trim()).filter(Boolean),
      accent: accentForCategory[draft.category],
      joinStatus: 'host',
      userCreated: true,
      job: isJob ? { organization: draft.organization.trim(), compensation: draft.compensation.trim(), settlement: draft.settlement.trim() } : undefined,
      delivery: isErrand ? { dropName: draft.dropLocation.trim(), ...(draft.dropPoint ? { drop: draft.dropPoint } : {}), reward: draft.reward.trim() } : undefined,
      minCredit: draft.minCredit,
    };
    onPublish(action);
  }

  return (
    <section className="publish-page page-shell">
      <button className="back-link" onClick={onCancel}><ArrowLeft size={17} />返回行动广场</button>
      <div className="publish-heading">
        <div><div className="eyebrow"><span /> 发起一次同路</div><h1>一张行动卡，一屏写完。</h1><p>必填只有五件事：做什么、说明白、什么时候、在哪碰头、几个人。步骤和清单已按模板生成，需要时再改。</p></div>
        <span className="publish-demo-tag"><Info size={14} />交互原型 · 演示行动卡</span>
      </div>
      {template && <div className="demo-notice template-prefill-note"><Sparkles size={16} /><span>已带入「{template.name}」的说明、同行步骤和行前清单。大型活动先生成 2—5 人小队试跑卡，日期与碰头地点仍需你确认。</span></div>}
      {aiPrefilled && <div className="demo-notice template-prefill-note"><Sparkles size={16} /><span>{ideaSource === 'ai' ? `一句话成卡：AI 大模型（${aiModel}）已把「${typeof initialInput === 'string' ? initialInput.trim().slice(0, 24) : ''}…」拆成卡片字段，请核对后再发布。` : `一句话成卡：已用本地语义解析把「${typeof initialInput === 'string' ? initialInput.trim().slice(0, 24) : ''}…」拆成卡片字段。识别不了的部分留在下面，由你确认修改。`}{aiPending ? ' 正在尝试 AI 大模型解析，失败会保留本地结果。' : ''}</span></div>}
      <div className="publish-progress" aria-hidden="true">
        <span>一屏填写</span>
        <div className="publish-progress-bar"><i style={{ width: `${(filledCount / 5) * 100}%` }} /></div>
        <span>必填 {filledCount}/5</span>
      </div>
      <div className="publish-layout">
        <div className="form-paper">
          <div className="form-block">
            <div className="form-step-heading"><span>01</span><div><h2>{isJob ? '这份兼职，需要一起做什么？' : isErrand ? '这次，想请哪位同学帮个忙？' : '这次，想一起做什么？'}</h2><p>{isJob ? '把工作、报酬和结算写清楚，再邀请同学申请。' : isErrand ? '取什么、送到哪、怎么谢，一件事一件事写清楚。' : '具体的小目标，比宽泛的“找搭子”更容易得到回应。'}</p></div></div>
            <label className="field"><span>{isJob ? '兼职标题' : isErrand ? '跑腿标题' : '行动标题'} <b>必填</b></span><input value={draft.title} onChange={(event) => update('title', event.target.value)} placeholder={isJob ? '例如：校园书店周末整理兼职，3 小时' : isErrand ? '例如：帮我取快递，驿站送到宿舍楼下' : '例如：周六下午，一起去问清交换生材料'} maxLength={36} /><small>{draft.title.length}/36</small></label>
            <div className="field"><span>选择一种同行方式</span><div className="category-chips">{categories.map((item) => { const Icon = item.icon; return <button type="button" key={item.name} className={draft.category === item.name ? 'selected' : ''} onClick={() => { update('category', item.name); update('mode', item.name === '学习成长' ? '一起学习' : item.name === '运动游戏' ? '互相提醒' : item.name === '安静陪伴' ? '安静陪伴' : item.name === '兼职协作' ? '兼职协作' : item.name === '跑腿互助' ? '帮个忙' : '一起办'); }} aria-pressed={draft.category === item.name}><Icon size={15} />{item.name}</button>; })}</div></div>
            {isJob && (
              <div className="job-publish-fields">
                <div className="job-fields-heading"><Briefcase size={19} /><div><strong>兼职关键信息</strong><p>三项均需填写，不使用“面议”“事后结算”等模糊表述。</p></div></div>
                <label className="field"><span>发布主体 <b>必填</b></span><input value={draft.organization} onChange={(event) => update('organization', event.target.value)} placeholder="例如：校园书店（填写可核实的门店或团队）" maxLength={40} /></label>
                <label className="field"><span>报酬标准 <b>必填</b></span><input value={draft.compensation} onChange={(event) => update('compensation', event.target.value)} placeholder="例如：20 元/小时，预计 3 小时" maxLength={60} /></label>
                <label className="field"><span>结算方式 <b>必填</b></span><input value={draft.settlement} onChange={(event) => update('settlement', event.target.value)} placeholder="例如：工作完成后由发布主体当日结算" maxLength={60} /></label>
                <div className="job-form-warning"><ShieldAlert size={19} /><p>本原型不审核主体资质，也不经手合同或报酬。不得向同学收取报名费、押金、培训费，或要求刷单、代付款。</p></div>
              </div>
            )}
            <label className="field"><span>{isJob ? '工作内容与要求' : isErrand ? '帮什么忙、怎么谢' : '补充说明'} <b>必填</b></span><textarea value={draft.description} onChange={(event) => update('description', event.target.value)} placeholder={isJob ? '说明具体工作、预计时长、技能要求，以及需要提前核实的安排……' : isErrand ? '写清取什么、送到哪、包裹大小，以及报酬与当面结算方式……' : '说说要做什么、同行时需要聊天吗，以及有没有需要提前知道的边界……'} rows={4} maxLength={240} /><small>{draft.description.length}/240</small></label>
            <div className="field"><span>{isJob ? '这次如何分工？' : isErrand ? '这是哪种帮忙？' : '你更期待哪种相处？'}</span><div className="mode-options">{(isJob ? ['兼职协作', '按分工配合', '互相提醒'] : isErrand ? ['帮个忙', '顺路捎带', '专程跑腿'] : ['一起办', '一起学习', '安静陪伴', '互相提醒']).map((mode) => <button type="button" key={mode} className={draft.mode === mode ? 'selected' : ''} onClick={() => update('mode', mode)} aria-pressed={draft.mode === mode}>{mode}</button>)}</div></div>
          </div>

          <div className="form-block">
            <div className="form-step-heading"><span>02</span><div><h2>{isJob ? '把排班与报到条件说清楚' : '把出发的条件说清楚'}</h2><p>明确的时间、地点和人数，都是降低不确定感的一部分。</p></div></div>
            <div className="field-row publish-when">
              <label className="field"><span>日期 <b>必填</b></span><div className="input-with-icon"><CalendarDays size={18} /><input type="date" min={today} value={draft.date} onChange={(event) => update('date', event.target.value)} /></div></label>
              <label className="field"><span>开始时间 <b>必填</b></span><div className="input-with-icon"><Clock3 size={18} /><input type="time" value={draft.time} onChange={(event) => update('time', event.target.value)} /></div></label>
              <div className="field"><span>{isJob ? '需要几位参与者' : '需要几位同行者'}<small>含发起人</small></span><div className="number-stepper"><button type="button" onClick={() => update('total', Math.max(2, draft.total - 1))} disabled={draft.total <= 2} aria-label="减少人数"><Minus size={18} /></button><strong>{draft.total}<small>人</small></strong><button type="button" onClick={() => update('total', Math.min(5, draft.total + 1))} disabled={draft.total >= 5} aria-label="增加人数"><Plus size={18} /></button></div></div>
            </div>
            <Suspense fallback={<div className="lazy-picker-fallback" aria-hidden="true" />}>
              <LocationPicker value={draft.location} point={draft.locationPoint} isJob={isJob} labelText={isErrand ? '取货地点' : undefined} placeholderText={isErrand ? '搜索取货的地点（驿站、门店、食堂窗口等）' : undefined} onChange={(location, locationPoint) => { setDraft((current) => ({ ...current, location, locationPoint })); setError(''); }} />
            </Suspense>
            {isErrand && (
              <div className="job-publish-fields errand-publish-fields">
                <div className="job-fields-heading"><Package size={19} /><div><strong>送达地点与报酬</strong><p>送达点选一个容易找到的位置；报酬只是小额辛苦费，仅文字展示，平台不经手资金，建议 5—10 元内。</p></div></div>
                <Suspense fallback={<div className="lazy-picker-fallback" aria-hidden="true" />}>
                  <LocationPicker value={draft.dropLocation} point={draft.dropPoint} isJob={false} labelText="送达地点" placeholderText="搜索要送达的位置（宿舍楼、教学楼、办公室等）" onChange={(location, point) => { setDraft((current) => ({ ...current, dropLocation: location, dropPoint: point })); setError(''); }} />
                </Suspense>
                <label className="field"><span>报酬说明 <small>选填，最多 20 字</small></span><input value={draft.reward} onChange={(event) => update('reward', event.target.value.slice(0, 20))} placeholder="例如：5 元辛苦费，当面结清" maxLength={20} /></label>
                <div className="job-form-warning"><ShieldAlert size={19} /><p>贵重物品当面点清，不代付大额款项，报酬当面结清，证件与校园卡不外借。任何一方都可以随时取消。</p></div>
              </div>
            )}
            <label className="field"><span>{isJob ? '具体报到位置' : isErrand ? '取货碰头位置' : '具体碰头位置'} <b>必填</b></span><input value={draft.meetingPoint} onChange={(event) => update('meetingPoint', event.target.value)} placeholder={isJob ? '例如：书店入口服务台，先与值班人员核对排班' : isErrand ? '例如：驿站门口碰面，出示取件码截图' : '例如：一楼大厅绿色导视旁，不靠私信临时猜位置'} /></label>
            <label className="field"><span>参与信用门槛 <small>选填</small></span><div className="input-with-icon"><ShieldCheck size={18} /><select value={draft.minCredit ?? ''} onChange={(event) => update('minCredit', event.target.value === '' ? undefined : Number(event.target.value))} aria-label="设置申请者最低信用分"><option value="">不限（默认，新用户初始 60 分）</option><option value="70">仅限信用 ≥ 70（信用良好）</option><option value="90">仅限信用 ≥ 90（信用优秀）</option></select></div><small>降低临时放鸽子的风险；双方确认完成 +3、按时 +1，爽约 −20、临时取消 −10。</small></label>
            <div className="safety-inline"><ShieldCheck size={22} /><div><strong>优先选择校园公共区域</strong><p>不公开宿舍门牌、精确实时位置等敏感信息。任何人都可以中途退出，不需要解释。</p></div></div>
          </div>

          <details className="publish-extra">
            <summary><span>同行步骤与行前清单</span><small>{stepCount} 步{checklistCount ? ` · ${checklistCount} 项` : ''}，已按模板生成</small><ChevronDown size={17} /></summary>
            {getRemoteBase() && (
              <div className="ai-enrich-row">
                <button type="button" onClick={enrichWithAI} disabled={enrichBusy}><Sparkles size={14} />{enrichBusy ? 'AI 补全中…' : 'AI 补全空白步骤与清单'}</button>
                {enrichMsg && <small>{enrichMsg}</small>}
              </div>
            )}
            <div className="publish-extra-body">
              <div className="field"><span>同行步骤</span><div className="plan-fields">{draft.steps.map((item, index) => <label key={index}><span>{index + 1}</span><input value={item} onChange={(event) => { const nextSteps = [...draft.steps]; nextSteps[index] = event.target.value; update('steps', nextSteps); }} /></label>)}</div></div>
              <label className="field"><span>行前清单 <small>选填，用逗号或换行分隔</small></span><textarea rows={3} value={draft.checklist} onChange={(event) => update('checklist', event.target.value)} placeholder={'校园卡，相关材料\n想问清楚的三个问题'} /></label>
            </div>
          </details>

          {isJob && <label className="job-safety-confirm"><input type="checkbox" checked={draft.jobSafetyConfirmed} onChange={(event) => update('jobSafetyConfirmed', event.target.checked)} /><span><strong>我确认不向同学收费、收取押金或要求代付</strong><small>不发布刷单、传销、代办证件等高风险内容；报酬由发布主体按上述约定结算。</small></span></label>}
          <div className="publish-agreement"><HeartHandshake size={25} /><div><strong>发布即认同「轻量同行约定」</strong><p>{isJob ? '如实填写主体、工作与结算信息；本原型不提供招聘审核、合同或支付服务，演示身份不代表真实认证。' : '尊重彼此的时间与边界；不发布向同学收费、代办或高风险内容；不将本原型中的演示身份当作真实认证。'}</p></div></div>
          {error && <div className="form-error" role="alert" tabIndex={-1} ref={errorRef}><Info size={17} />{error}</div>}
          <div className="form-actions">
            <span className="form-actions-hint">发布后仍可补充细节</span>
            <button className="button button-primary" onClick={publish}><Send size={17} />发布到我的广场</button>
          </div>
        </div>
        <PublishPreview draft={draft} />
      </div>
    </section>
  );
}
