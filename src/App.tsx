import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Clock3,
  Coffee,
  Compass,
  Copy,
  Dumbbell,
  Footprints,
  HeartHandshake,
  Info,
  MapPin,
  Minus,
  Plus,
  Route,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  UsersRound,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

type Category = '办事同行' | '学习成长' | '运动游戏' | '安静陪伴';
type View = 'home' | 'publish' | 'detail';
type JoinStatus = 'none' | 'requested' | 'host';
type Accent = 'lime' | 'peach' | 'blue' | 'lavender';

type ActionItem = {
  id: string;
  title: string;
  description: string;
  category: Category;
  date: string;
  time: string;
  location: string;
  meetingPoint: string;
  current: number;
  total: number;
  host: { name: string; initials: string; meta: string };
  mode: string;
  tags: string[];
  steps: string[];
  checklist: string[];
  accent: Accent;
  joinStatus: JoinStatus;
  userCreated?: boolean;
};

type Draft = {
  title: string;
  description: string;
  category: Category;
  mode: string;
  date: string;
  time: string;
  location: string;
  meetingPoint: string;
  total: number;
  checklist: string;
  steps: string[];
};

const STORAGE_KEY = 'tonglu-actions-v1';
const categories: { name: Category; icon: LucideIcon; note: string }[] = [
  { name: '办事同行', icon: ClipboardCheck, note: '一起问清楚、跑一次' },
  { name: '学习成长', icon: BookOpen, note: '专注、练习、互相督促' },
  { name: '运动游戏', icon: Dumbbell, note: '轻量开局，不设高手门槛' },
  { name: '安静陪伴', icon: Coffee, note: '不必热聊，也有人在场' },
];

const demoActions: ActionItem[] = [
  {
    id: 'materials',
    title: '学生事务中心，一次把材料问清楚',
    description: '奖学金申请材料有点绕，准备一起去咨询、互相核对清单。不是代办，也不用很熟，带上各自的问题就好。',
    category: '办事同行',
    date: dateAfter(0),
    time: '14:30',
    location: '学生事务中心',
    meetingPoint: '一楼大厅绿色导视旁',
    current: 2,
    total: 3,
    host: { name: '林同学', initials: '林', meta: '大二 · 已完成 6 次同路' },
    mode: '一起办',
    tags: ['材料清单', '互相提醒', '新手友好'],
    steps: ['14:20 在一楼大厅碰头，先确认各自的问题', '14:30 取号咨询，把关键要求记下来', '15:10 对照材料清单，各自明确下一步'],
    checklist: ['学生证或校园卡', '已有材料的电子版', '想现场确认的问题'],
    accent: 'lime',
    joinStatus: 'none',
  },
  {
    id: 'library',
    title: '今晚图书馆，写完这 800 字',
    description: '不组团讨论，不互相监督手机。只是坐在同一张桌子旁，各自专注 90 分钟，结束时报个完成进度。',
    category: '学习成长',
    date: dateAfter(0),
    time: '19:30',
    location: '图书馆三层东侧',
    meetingPoint: '三层饮水区旁，到了发一条消息',
    current: 1,
    total: 2,
    host: { name: '周同学', initials: '周', meta: '大三 · 同行守约记录良好' },
    mode: '安静陪伴',
    tags: ['不闲聊', '90 分钟', '结束打卡'],
    steps: ['19:25 碰头，各自写下今晚的小目标', '19:30—21:00 安静专注，不强制搭话', '21:00 用一句话交换完成情况'],
    checklist: ['今晚要完成的一项任务', '电脑或纸笔', '水杯与校园卡'],
    accent: 'blue',
    joinStatus: 'none',
  },
  {
    id: 'campus-card',
    title: '补办校园卡，顺便认真吃顿午饭',
    description: '校园卡丢了几天，一直想着“明天再去”。找个同样要办事的同学，下课一起走，办完再去食堂吃饭。',
    category: '办事同行',
    date: dateAfter(0),
    time: '12:10',
    location: '学生服务大厅',
    meetingPoint: '第二教学楼正门，下课后出发',
    current: 1,
    total: 2,
    host: { name: '许同学', initials: '许', meta: '研一 · 第一次发起同路' },
    mode: '一起办',
    tags: ['下课后', '顺路吃饭', '低社交压力'],
    steps: ['12:10 在第二教学楼正门碰头', '12:20 到服务大厅取号，各自办理', '办完后自愿拼桌吃饭，也可以直接离开'],
    checklist: ['有效身份证件', '补办所需费用', '提前查看现场办理时间'],
    accent: 'peach',
    joinStatus: 'none',
  },
  {
    id: 'running',
    title: '东操场轻松跑 3 公里，不拼配速',
    description: '目标是动起来，不是拉爆谁。七分半左右的舒适配速，可以随时放慢，跑完一起拉伸十分钟。',
    category: '运动游戏',
    date: dateAfter(1),
    time: '20:00',
    location: '东操场',
    meetingPoint: '看台第三根灯柱下，穿一件亮色衣服',
    current: 3,
    total: 5,
    host: { name: '陈同学', initials: '陈', meta: '大四 · 已完成 11 次同路' },
    mode: '互相提醒',
    tags: ['舒适配速', '可走可停', '公共场地'],
    steps: ['19:55 碰头，确认身体状态与跑步边界', '20:00 热身后出发，以能聊天的速度完成', '20:35 自愿拉伸，报平安后解散'],
    checklist: ['舒适的运动鞋', '饮用水', '如有不适，立即停止运动'],
    accent: 'lavender',
    joinStatus: 'none',
  },
  {
    id: 'english',
    title: '四级听力互相抽背，45 分钟就好',
    description: '各带一套最近做错的听力题，互相挑三句复述。不用水平很高，主要是把“等有空再练”变成今天下午。',
    category: '学习成长',
    date: dateAfter(2),
    time: '16:20',
    location: '学生活动中心讨论区',
    meetingPoint: '二层靠窗圆桌',
    current: 2,
    total: 4,
    host: { name: '唐同学', initials: '唐', meta: '大二 · 已完成 3 次同路' },
    mode: '一起学习',
    tags: ['四级', '错题复盘', '45 分钟'],
    steps: ['16:20 用两分钟说明各自想练什么', '16:25 两人一组，交换错题并练习', '17:00 汇总最容易错的一类题型'],
    checklist: ['一套带答案的听力错题', '耳机', '记录用的小本子'],
    accent: 'blue',
    joinStatus: 'none',
  },
  {
    id: 'museum',
    title: '去看校园艺术展，不用硬找话题',
    description: '想看展但一个人总容易临时取消。可以一起看，也可以各自逛，约定时间门口集合，再一起返校。',
    category: '安静陪伴',
    date: dateAfter(1),
    time: '13:30',
    location: '大学生活动中心展厅',
    meetingPoint: '展厅入口处，不安排破冰环节',
    current: 2,
    total: 4,
    host: { name: '苏同学', initials: '苏', meta: '大三 · 已完成 4 次同路' },
    mode: '安静陪伴',
    tags: ['自由逛展', '不用热聊', '随时可退出'],
    steps: ['13:25 展厅门口碰头，说明集合时间', '13:30 自由参观，不强制结伴或交流', '15:00 门口集合，各自决定是否继续同行'],
    checklist: ['确认展览开放信息', '保持公共礼仪', '拍摄作品前先查看现场要求'],
    accent: 'peach',
    joinStatus: 'none',
  },
];

const accentForCategory: Record<Category, Accent> = {
  办事同行: 'lime',
  学习成长: 'blue',
  运动游戏: 'lavender',
  安静陪伴: 'peach',
};

const categoryNames = categories.map((item) => item.name);
const joinStatuses: JoinStatus[] = ['none', 'requested', 'host'];
const accents: Accent[] = ['lime', 'peach', 'blue', 'lavender'];

function localDateString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateAfter(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localDateString(date);
}

function tomorrow() {
  return dateAfter(1);
}

function isDateString(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(new Date(`${value}T12:00:00`).getTime());
}

function isTimeString(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, parsed));
}

function cleanText(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function cleanTextList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : [];
}

function sanitizeAction(raw: unknown): ActionItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = cleanText(item.id);
  const title = cleanText(item.title);
  if (!id || !title) return null;
  const category = categoryNames.includes(item.category as Category) ? item.category as Category : '办事同行';
  const host: Record<string, unknown> = item.host && typeof item.host === 'object' ? item.host as Record<string, unknown> : {};
  const total = clampNumber(item.total, 2, 2, 5);
  const current = clampNumber(item.current, 1, 1, total);
  return {
    id,
    title,
    description: cleanText(item.description, '发起人还没有补充说明，可以在申请前先问清楚。'),
    category,
    date: isDateString(item.date) ? item.date : tomorrow(),
    time: isTimeString(item.time) ? item.time : '16:30',
    location: cleanText(item.location, '地点待确认'),
    meetingPoint: cleanText(item.meetingPoint, '碰头位置待确认'),
    current,
    total,
    host: {
      name: cleanText(host.name, '同路人'),
      initials: cleanText(host.initials, '同').slice(0, 2),
      meta: cleanText(host.meta, '本机演示身份'),
    },
    mode: cleanText(item.mode, '一起办'),
    tags: cleanTextList(item.tags),
    steps: cleanTextList(item.steps),
    checklist: cleanTextList(item.checklist),
    accent: accents.includes(item.accent as Accent) ? item.accent as Accent : accentForCategory[category],
    joinStatus: joinStatuses.includes(item.joinStatus as JoinStatus) ? item.joinStatus as JoinStatus : 'none',
    userCreated: item.userCreated === true,
  };
}

function emptyDraft(title = ''): Draft {
  return {
    title: title.slice(0, 36),
    description: '',
    category: '办事同行',
    mode: '一起办',
    date: tomorrow(),
    time: '16:30',
    location: '',
    meetingPoint: '',
    total: 2,
    checklist: '',
    steps: ['准时在约定地点碰头，确认彼此的目标', '一起完成这次小目标，中间随时可以沟通', '结束后确认各自安排，不强制继续社交'],
  };
}

function loadActions(): ActionItem[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        const sanitized = parsed.map(sanitizeAction).filter((item): item is ActionItem => item !== null);
        if (sanitized.length) return sanitized;
      }
    }
  } catch {
    // 本地存储损坏或不可用时回退到演示数据。
  }
  return demoActions;
}

function formatDate(date: string) {
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return '日期待确认';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(parsed);
}

function routeFromHash(): { view: View; id?: string } {
  const hash = window.location.hash.replace('#', '');
  if (hash === 'publish') return { view: 'publish' };
  if (hash.startsWith('action/')) return { view: 'detail', id: hash.split('/')[1] };
  return { view: 'home' };
}

function Avatar({ initials, small = false }: { initials: string; small?: boolean }) {
  return <span className={`avatar ${small ? 'avatar-small' : ''}`}>{initials}</span>;
}

function CategoryIcon({ category, size = 16 }: { category: Category; size?: number }) {
  const item = categories.find((entry) => entry.name === category);
  const Icon = item?.icon ?? Compass;
  return <Icon size={size} strokeWidth={1.8} />;
}

function ActionCard({ action, onOpen }: { action: ActionItem; onOpen: (id: string) => void }) {
  const remaining = action.total - action.current;
  return (
    <article className={`action-card accent-${action.accent}`}>
      <div className="card-color-bar" />
      <div className="action-card-head">
        <span className="category-badge"><CategoryIcon category={action.category} />{action.category}</span>
        <span className={`status-dot ${remaining === 0 ? 'status-full' : ''}`}>
          {action.joinStatus === 'host' ? '我发起的' : remaining > 0 ? `还差 ${remaining} 人` : '已约满'}
        </span>
      </div>
      <button className="card-title-button" onClick={() => onOpen(action.id)}>
        <h3>{action.title}</h3>
        <ArrowUpRight size={22} />
      </button>
      <p className="card-description">{action.description}</p>
      <div className="card-tags">
        <span>{action.mode}</span>
        {action.tags.slice(0, 2).map((tag) => <span key={tag}>{tag}</span>)}
      </div>
      <div className="card-info-grid">
        <div><CalendarDays size={16} /><span>{formatDate(action.date)} · {action.time}</span></div>
        <div><MapPin size={16} /><span>{action.location}</span></div>
      </div>
      <div className="card-footer">
        <div className="host-inline">
          <Avatar initials={action.host.initials} small />
          <div><strong>{action.host.name}</strong><span>{action.host.meta.split(' · ')[0]}</span></div>
        </div>
        <div className="people-count"><UsersRound size={16} />{action.current}/{action.total}</div>
      </div>
    </article>
  );
}

function HomePage({
  actions,
  onOpen,
  onPublish,
  onGuide,
}: {
  actions: ActionItem[];
  onOpen: (id: string) => void;
  onPublish: (title?: string) => void;
  onGuide: () => void;
}) {
  const [category, setCategory] = useState<'全部' | Category>('全部');
  const [search, setSearch] = useState('');
  const [idea, setIdea] = useState('');
  const filtered = useMemo(() => actions.filter((action) => {
    const categoryMatch = category === '全部' || action.category === category;
    const keyword = search.trim().toLowerCase();
    const searchMatch = !keyword || `${action.title}${action.description}${action.location}${action.tags.join('')}`.toLowerCase().includes(keyword);
    return categoryMatch && searchMatch;
  }), [actions, category, search]);

  function submitIdea(event: FormEvent) {
    event.preventDefault();
    onPublish(idea.trim());
  }

  return (
    <>
      <section className="hero page-shell">
        <div className="hero-copy">
          <div className="eyebrow"><span /> CAMPUS, TOGETHER.</div>
          <h1>知道，到做到。<br />只差一个<span>同路的人。</span></h1>
          <p className="hero-description">不先混熟，也不用硬找话题。<br />从一件今天就想完成的小事开始，找到刚好同路的人。</p>
          <div className="hero-actions">
            <button className="button button-primary" onClick={() => onPublish()}><Plus size={19} />发起一次同路</button>
            <a className="text-link" href="#action-square">看看谁在路上<ArrowRight size={17} /></a>
          </div>
          <div className="hero-proof">
            <div className="avatar-stack"><Avatar initials="林" small /><Avatar initials="周" small /><Avatar initials="陈" small /></div>
            <span>把「改天再说」，变成「一起走吧」</span>
          </div>
        </div>
        <div className="route-poster" aria-label="同路行动路线示意图">
          <div className="poster-top"><span>同路行动单</span><span>NO. 001</span></div>
          <div className="poster-title">今天，<br />一起把事办了。</div>
          <svg className="route-line" viewBox="0 0 430 210" fill="none" aria-hidden="true">
            <path d="M35 164C88 170 79 70 145 80C210 90 179 183 251 159C321 136 269 45 393 45" stroke="currentColor" strokeWidth="2.5" strokeDasharray="7 8" />
            <circle cx="35" cy="164" r="8" fill="currentColor" />
            <circle cx="145" cy="80" r="7" fill="#F27C54" stroke="#F6F5EF" strokeWidth="4" />
            <circle cx="393" cy="45" r="11" fill="#D9ED9C" stroke="#F6F5EF" strokeWidth="4" />
          </svg>
          <div className="route-label label-start"><span>01</span><div><strong>各自准备</strong><small>带上问题与材料</small></div></div>
          <div className="route-label label-mid"><span>02</span><div><strong>大厅碰头</strong><small>14:20 · 不用破冰</small></div></div>
          <div className="route-label label-end"><Check size={16} /><div><strong>一起完成</strong><small>然后各自回到生活</small></div></div>
          <div className="poster-sticker"><Footprints size={18} /> 一小步，也算出发</div>
        </div>
      </section>

      <section className="quick-start-wrap page-shell">
        <form className="quick-start" onSubmit={submitIdea}>
          <div className="quick-icon"><Sparkles size={22} /></div>
          <label htmlFor="quick-idea"><strong>你现在想做什么？</strong><span>写下一个念头，再慢慢补充细节</span></label>
          <input id="quick-idea" value={idea} onChange={(event) => setIdea(event.target.value)} placeholder="比如：明天下课去补办校园卡" />
          <button className="button button-dark" type="submit">整理成行动卡<ArrowRight size={18} /></button>
        </form>
      </section>

      <section className="square page-shell" id="action-square">
        <div className="section-heading">
          <div><div className="eyebrow"><span /> ACTION SQUARE</div><h2>此刻，谁和你同路？</h2></div>
          <div className="square-count"><strong>{filtered.length.toString().padStart(2, '0')}</strong><span>张行动卡<br />正在等你翻开</span></div>
        </div>
        <div className="demo-notice"><Info size={16} /><span>交互原型 · 卡片与同伴均为演示数据；你发布的内容和申请意向只保存在当前浏览器。</span></div>
        <div className="filter-bar">
          <div className="category-filters">
            {(['全部', ...categories.map((item) => item.name)] as const).map((item) => (
              <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)} aria-pressed={category === item}>{item}</button>
            ))}
          </div>
          <label className="search-box"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜目标或地点" aria-label="搜索行动卡" />{search && <button onClick={() => setSearch('')} aria-label="清空搜索" type="button"><X size={15} /></button>}</label>
        </div>

        <div className="square-layout">
          <div>
            {filtered.length ? (
              <div className="action-grid">{filtered.map((action) => <ActionCard key={action.id} action={action} onOpen={onOpen} />)}</div>
            ) : (
              <div className="empty-state"><Search size={30} /><h3>还没找到这张行动卡</h3><p>换个关键词，或者成为第一个发起的人。</p><button className="button button-primary" onClick={() => onPublish(search)}>发起这次同路</button></div>
            )}
          </div>
          <aside className="square-aside">
            <div className="aside-note">
              <div className="note-pin" />
              <span className="handwritten">给「有点想」的你</span>
              <h3>同行，不等于<br />一定要成为朋友。</h3>
              <p>可以只为这一件事短暂结伴。说明边界、尊重沉默、完成以后大方说再见。</p>
              <button className="text-link" onClick={onGuide}>翻开同行手册<ArrowUpRight size={17} /></button>
            </div>
            <div className="small-principles">
              <div><span>01</span><p><strong>目标够具体</strong>比“找个人陪”更容易出发</p></div>
              <div><span>02</span><p><strong>时间够轻量</strong>一次同行不必占满一天</p></div>
              <div><span>03</span><p><strong>边界说清楚</strong>安静、退出和拒绝都可以</p></div>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}

function Stepper({ step, onStep }: { step: number; onStep: (step: number) => void }) {
  const labels = ['说清目标', '约定时间', '确认发布'];
  return (
    <div className="stepper">
      {labels.map((label, index) => {
        const number = index + 1;
        return (
          <button key={label} className={`${step === number ? 'active' : ''} ${step > number ? 'done' : ''}`} onClick={() => number < step && onStep(number)} disabled={number > step} aria-current={step === number ? 'step' : undefined}>
            <span>{step > number ? <Check size={15} /> : `0${number}`}</span><strong>{label}</strong>
          </button>
        );
      })}
    </div>
  );
}

function PublishPreview({ draft }: { draft: Draft }) {
  return (
    <div className={`publish-preview accent-${accentForCategory[draft.category]}`}>
      <div className="preview-label"><span>行动卡预览</span><span>LIVE</span></div>
      <div className="preview-paper">
        <div className="action-card-head"><span className="category-badge"><CategoryIcon category={draft.category} />{draft.category}</span><span className="status-dot">还差 {draft.total - 1} 人</span></div>
        <h3>{draft.title || '你还没写下这次的小目标'}</h3>
        <p>{draft.description || '用一两句话告诉同路的人：要做什么、怎么同行，以及需不需要聊天。'}</p>
        <div className="card-tags"><span>{draft.mode}</span><span>新手友好</span></div>
        <div className="preview-route"><Route size={20} /><div><strong>{draft.location || '在哪里碰头？'}</strong><span>{formatDate(draft.date)} · {draft.time}</span></div></div>
        <div className="preview-bottom"><div className="host-inline"><Avatar initials="我" small /><strong>我</strong></div><span><UsersRound size={15} />1/{draft.total}</span></div>
      </div>
      <p className="preview-tip"><Info size={14} />发布后仍可补充细节；本原型仅保存到本机。</p>
    </div>
  );
}

function PublishPage({ initialTitle, onCancel, onPublish }: { initialTitle: string; onCancel: () => void; onPublish: (action: ActionItem) => void }) {
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(initialTitle));
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError('');
  }

  function next() {
    if (step === 1) {
      if (draft.title.trim().length < 4) return setError('再具体一点吧，目标至少写 4 个字。');
      if (draft.description.trim().length < 10) return setError('补充一句同行方式或注意事项，让同伴知道会发生什么。');
    }
    if (step === 2) {
      if (!draft.date || !draft.time || !draft.location.trim() || !draft.meetingPoint.trim()) return setError('请填好日期、时间、主要地点和具体碰头位置。');
      if (draft.date < localDateString(new Date())) return setError('出发日期已经过去，请选择今天或之后的日期。');
    }
    setError('');
    setStep((current) => Math.min(3, current + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function publish() {
    if (!draft.meetingPoint.trim()) return setError('补一个容易找到的碰头位置，会让出发更顺利。');
    const action: ActionItem = {
      id: `my-action-${Date.now()}`,
      title: draft.title.trim(),
      description: draft.description.trim(),
      category: draft.category,
      date: draft.date,
      time: draft.time,
      location: draft.location.trim(),
      meetingPoint: draft.meetingPoint.trim(),
      current: 1,
      total: draft.total,
      host: { name: '我', initials: '我', meta: '首次发起 · 本机演示身份' },
      mode: draft.mode,
      tags: ['新手友好', '边界清晰'],
      steps: draft.steps.map((item) => item.trim()).filter(Boolean),
      checklist: draft.checklist.split(/[\n，,]/).map((item) => item.trim()).filter(Boolean),
      accent: accentForCategory[draft.category],
      joinStatus: 'host',
      userCreated: true,
    };
    onPublish(action);
  }

  return (
    <section className="publish-page page-shell">
      <button className="back-link" onClick={onCancel}><ArrowLeft size={17} />返回行动广场</button>
      <div className="publish-heading"><div><div className="eyebrow"><span /> START SMALL, START NOW</div><h1>把一个小念头，<br />变成一张行动卡。</h1></div><p>不需要把活动想得多宏大。<br />今天能一起完成的一件小事，就很好。</p></div>
      <Stepper step={step} onStep={setStep} />
      <div className="publish-layout">
        <div className="form-paper">
          {step === 1 && (
            <div className="form-step">
              <div className="form-step-heading"><span>01</span><div><h2>这次，想一起做什么？</h2><p>具体的小目标，比宽泛的“找搭子”更容易得到回应。</p></div></div>
              <label className="field"><span>行动标题 <b>必填</b></span><input value={draft.title} onChange={(event) => update('title', event.target.value)} placeholder="例如：周六下午，一起去问清交换生材料" maxLength={36} /><small>{draft.title.length}/36</small></label>
              <div className="field"><span>选择一种同行方式</span><div className="category-options">{categories.map((item) => { const Icon = item.icon; return <button type="button" key={item.name} className={draft.category === item.name ? 'selected' : ''} onClick={() => { update('category', item.name); update('mode', item.name === '学习成长' ? '一起学习' : item.name === '运动游戏' ? '互相提醒' : item.name === '安静陪伴' ? '安静陪伴' : '一起办'); }} aria-pressed={draft.category === item.name}><Icon size={19} /><strong>{item.name}</strong><small>{item.note}</small>{draft.category === item.name && <CheckCircle2 size={17} className="option-check" />}</button>; })}</div></div>
              <label className="field"><span>补充说明 <b>必填</b></span><textarea value={draft.description} onChange={(event) => update('description', event.target.value)} placeholder="说说要做什么、同行时需要聊天吗，以及有没有需要提前知道的边界……" rows={5} maxLength={240} /><small>{draft.description.length}/240</small></label>
              <div className="field"><span>你更期待哪种相处？</span><div className="mode-options">{['一起办', '一起学习', '安静陪伴', '互相提醒'].map((mode) => <button type="button" key={mode} className={draft.mode === mode ? 'selected' : ''} onClick={() => update('mode', mode)} aria-pressed={draft.mode === mode}>{mode}</button>)}</div></div>
            </div>
          )}
          {step === 2 && (
            <div className="form-step">
              <div className="form-step-heading"><span>02</span><div><h2>把出发的条件说清楚</h2><p>明确的时间、地点和人数，都是降低不确定感的一部分。</p></div></div>
              <div className="field-row"><label className="field"><span>日期 <b>必填</b></span><div className="input-with-icon"><CalendarDays size={18} /><input type="date" min={localDateString(new Date())} value={draft.date} onChange={(event) => update('date', event.target.value)} /></div></label><label className="field"><span>开始时间 <b>必填</b></span><div className="input-with-icon"><Clock3 size={18} /><input type="time" value={draft.time} onChange={(event) => update('time', event.target.value)} /></div></label></div>
              <label className="field"><span>主要地点 <b>必填</b></span><div className="input-with-icon"><MapPin size={18} /><input value={draft.location} onChange={(event) => update('location', event.target.value)} placeholder="例如：学生事务中心" /></div></label>
              <label className="field"><span>具体碰头位置 <b>必填</b></span><input value={draft.meetingPoint} onChange={(event) => update('meetingPoint', event.target.value)} placeholder="例如：一楼大厅绿色导视旁，不靠私信临时猜位置" /></label>
              <div className="field"><span>这次需要几位同行者？<small>包含你自己，首版建议 2—5 人</small></span><div className="number-stepper"><button type="button" onClick={() => update('total', Math.max(2, draft.total - 1))} disabled={draft.total <= 2} aria-label="减少人数"><Minus size={18} /></button><strong>{draft.total}<small>人</small></strong><button type="button" onClick={() => update('total', Math.min(5, draft.total + 1))} disabled={draft.total >= 5} aria-label="增加人数"><Plus size={18} /></button></div></div>
              <div className="safety-inline"><ShieldCheck size={22} /><div><strong>优先选择校园公共区域</strong><p>不公开宿舍门牌、精确实时位置等敏感信息。任何人都可以中途退出，不需要解释。</p></div></div>
            </div>
          )}
          {step === 3 && (
            <div className="form-step">
              <div className="form-step-heading"><span>03</span><div><h2>最后，把同行过程想清楚</h2><p>一份轻量计划，让大家对“接下来发生什么”有共同预期。</p></div></div>
              <div className="field"><span>同行步骤</span><div className="plan-fields">{draft.steps.map((item, index) => <label key={index}><span>{index + 1}</span><input value={item} onChange={(event) => { const nextSteps = [...draft.steps]; nextSteps[index] = event.target.value; update('steps', nextSteps); }} /></label>)}</div></div>
              <label className="field"><span>行前清单 <small>选填，用逗号或换行分隔</small></span><textarea rows={4} value={draft.checklist} onChange={(event) => update('checklist', event.target.value)} placeholder={'校园卡，相关材料\n想问清楚的三个问题'} /></label>
              <div className="publish-agreement"><HeartHandshake size={25} /><div><strong>发布即认同「轻量同行约定」</strong><p>尊重彼此的时间与边界；不发布收费、代办或高风险内容；不将本原型中的演示身份当作真实认证。</p></div></div>
            </div>
          )}
          {error && <div className="form-error" role="alert" tabIndex={-1} ref={errorRef}><Info size={17} />{error}</div>}
          <div className="form-actions">
            {step > 1 ? <button className="button button-ghost" onClick={() => { setStep(step - 1); setError(''); }}><ArrowLeft size={17} />上一步</button> : <span />}
            {step < 3 ? <button className="button button-primary" onClick={next}>继续填写<ArrowRight size={18} /></button> : <button className="button button-primary" onClick={publish}><Send size={17} />发布到我的广场</button>}
          </div>
        </div>
        <PublishPreview draft={draft} />
      </div>
    </section>
  );
}

function DetailPage({ action, onBack, onJoin, onCopy, copied }: { action: ActionItem; onBack: () => void; onJoin: () => void; onCopy: () => void; copied: boolean }) {
  const [checked, setChecked] = useState<number[]>([]);
  const remaining = action.total - action.current;
  const joinText = action.joinStatus === 'host' ? '这是我发起的行动' : action.joinStatus === 'requested' ? '申请意向已保存在本机' : remaining === 0 ? '这次已经约满' : '申请一起同路';
  return (
    <section className="detail-page page-shell">
      <div className="detail-topbar"><button className="back-link" onClick={onBack}><ArrowLeft size={17} />返回行动广场</button><button className="share-button" onClick={onCopy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '链接已复制' : '复制行动卡链接'}</button></div>
      <div className={`detail-hero accent-${action.accent}`}>
        <div className="detail-hero-main">
          <div className="detail-labels"><span className="category-badge"><CategoryIcon category={action.category} />{action.category}</span><span className="detail-demo-label">演示行动卡</span>{action.userCreated && <span className="detail-demo-label mine">我发布的</span>}</div>
          <h1>{action.title}</h1>
          <p>{action.description}</p>
          <div className="detail-tags">{[action.mode, ...action.tags].map((tag) => <span key={tag}>{tag}</span>)}</div>
        </div>
        <div className="detail-number"><span>TOGETHER /</span><strong>{String(action.total).padStart(2, '0')}</strong><small>个人数不多的<br />小小出发</small></div>
      </div>
      <div className="detail-layout">
        <div className="detail-content">
          <section className="detail-section schedule-section">
            <div className="detail-section-title"><span>01</span><h2>时间，和碰头的地方</h2></div>
            <div className="schedule-grid">
              <div><CalendarDays size={22} /><span>什么时候</span><strong>{formatDate(action.date)}</strong><p>{action.time} 开始，请提前 5 分钟到</p></div>
              <div><MapPin size={22} /><span>在哪里</span><strong>{action.location}</strong><p>{action.meetingPoint}</p></div>
            </div>
          </section>
          <section className="detail-section">
            <div className="detail-section-title"><span>02</span><h2>我们会这样同路</h2></div>
            <div className="timeline">{action.steps.map((item, index) => <div key={index}><span>{index + 1}</span><p>{item}</p></div>)}</div>
          </section>
          <section className="detail-section">
            <div className="detail-section-title"><span>03</span><h2>出发前，看一眼清单</h2></div>
            {action.checklist.length ? <div className="checklist">{action.checklist.map((item, index) => <button key={item} className={checked.includes(index) ? 'checked' : ''} onClick={() => setChecked((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index])} aria-pressed={checked.includes(index)}>{checked.includes(index) ? <CheckCircle2 size={20} /> : <Circle size={20} />}<span>{item}</span></button>)}</div> : <p className="muted-copy">发起人没有添加额外物品，带上你自己和准时到达就好。</p>}
          </section>
          <section className="boundary-card"><ShieldCheck size={28} /><div><h3>安全感和分寸感，比热闹更重要</h3><p>优先留在公共区域；不公开精确实时位置；不强制拍照、私聊或继续社交。任何阶段感到不适，都可以暂停或退出。</p></div></section>
        </div>
        <aside className="join-panel">
          <div className="join-panel-top"><span>同行席位</span><strong>{action.current}<small> / {action.total}</small></strong><div className="seat-dots">{Array.from({ length: action.total }).map((_, index) => <span key={index} className={index < action.current ? 'filled' : ''} />)}</div><p>{action.joinStatus === 'host' ? '等待同路的人发现这张行动卡' : remaining > 0 ? `还有 ${remaining} 个位置，刚好可以一起` : '这次人数已满，可以看看其他行动'}</p></div>
          <div className="host-card"><Avatar initials={action.host.initials} /><div><span>发起人</span><strong>{action.host.name}</strong><p>{action.host.meta}</p></div></div>
          <button className="button button-primary join-button" disabled={action.joinStatus !== 'none' || remaining === 0} onClick={onJoin}>{action.joinStatus === 'requested' ? <Check size={18} /> : <HeartHandshake size={18} />}{joinText}</button>
          {action.joinStatus === 'requested' && <p className="local-hint"><Info size={14} />原型没有真实消息服务，不会产生站外通知。</p>}
          <div className="join-reassurance"><span><Check size={14} />申请前无需公开联系方式</span><span><Check size={14} />临时有事，可以坦然取消</span></div>
        </aside>
      </div>
    </section>
  );
}

function Modal({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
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

function GuideModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose} label="同路手册">
      <div className="guide-cover"><span>同路手册 · VOL. 01</span><Compass size={34} /><h2>我们不急着成为朋友，<br />先好好同路一次。</h2><p>三个小约定，让同行轻一点，也让出发容易一点。</p></div>
      <div className="guide-list"><div><span>01</span><div><h3>把目的放在人脉前面</h3><p>具体说清要完成什么，不以“交朋友”为名模糊索取陪伴。</p></div></div><div><span>02</span><div><h3>允许安静，也允许退出</h3><p>不强制破冰、交换联系方式或合影；边界不需要被反复解释。</p></div></div><div><span>03</span><div><h3>把安全放在成行前面</h3><p>优先公共区域，保护位置与个人信息。涉及收费、代办、危险运动时及时停止。</p></div></div></div>
      <button className="button button-dark guide-done" onClick={onClose}>知道了，轻松出发<ArrowRight size={17} /></button>
    </Modal>
  );
}

function JoinModal({ action, onClose, onSubmit }: { action: ActionItem; onClose: () => void; onSubmit: (message: string) => void }) {
  const [message, setMessage] = useState('你好，我也想完成这个小目标。时间会准时到，需要的话我可以先做准备。');
  return (
    <Modal onClose={onClose} label="申请一起同路">
      <div className="join-modal-heading"><span>ONE SMALL STEP</span><h2>先打个简单的招呼</h2><p>不用证明自己有趣，说清楚为什么同路就好。</p></div>
      <div className="join-modal-action"><CategoryIcon category={action.category} size={20} /><div><strong>{action.title}</strong><span>{formatDate(action.date)} · {action.time}</span></div></div>
      <label className="field"><span>给发起人的话</span><textarea rows={4} value={message} onChange={(event) => setMessage(event.target.value)} maxLength={160} /><small>{message.length}/160</small></label>
      <div className="modal-local-notice"><Info size={17} /><p>当前是本地交互原型。提交只会保存“申请意向”状态，不会真实发送给任何人。</p></div>
      <button className="button button-primary modal-primary" disabled={!message.trim()} onClick={() => onSubmit(message.trim())}>保存申请意向<ArrowRight size={18} /></button>
    </Modal>
  );
}

function Header({ view, onHome, onPublish, onGuide }: { view: View; onHome: () => void; onPublish: () => void; onGuide: () => void }) {
  return (
    <header className="site-header"><div className="header-inner page-shell"><button className="brand" onClick={onHome} aria-label="同路首页"><span className="brand-mark"><Route size={23} /></span><span className="brand-name">同路<small>TOGETHER, CAMPUS.</small></span></button><nav className="desktop-nav" aria-label="主导航"><button className={view === 'home' ? 'active' : ''} onClick={onHome} aria-current={view === 'home' ? 'page' : undefined}>行动广场</button><button className={view === 'publish' ? 'active' : ''} onClick={onPublish} aria-current={view === 'publish' ? 'page' : undefined}>发起同路</button><button onClick={onGuide}>同行手册</button></nav><div className="header-right"><span className="prototype-chip"><span />交互原型</span><button className="profile-button" onClick={onHome} aria-label="我的演示身份"><Avatar initials="我" small /></button></div></div></header>
  );
}

function MobileNav({ view, onHome, onPublish, onGuide }: { view: View; onHome: () => void; onPublish: () => void; onGuide: () => void }) {
  return <nav className="mobile-nav" aria-label="移动端主导航"><button className={view === 'home' ? 'active' : ''} onClick={onHome} aria-current={view === 'home' ? 'page' : undefined}><Compass size={21} /><span>广场</span></button><button className={view === 'publish' ? 'active publish-mobile' : 'publish-mobile'} onClick={onPublish} aria-current={view === 'publish' ? 'page' : undefined}><Plus size={23} /><span>发起</span></button><button onClick={onGuide}><BookOpen size={21} /><span>手册</span></button></nav>;
}

export default function App() {
  const initialRoute = routeFromHash();
  const [actions, setActions] = useState<ActionItem[]>(loadActions);
  const [view, setView] = useState<View>(initialRoute.view);
  const [selectedId, setSelectedId] = useState(initialRoute.id ?? demoActions[0].id);
  const [initialTitle, setInitialTitle] = useState('');
  const [guideOpen, setGuideOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(actions));
    } catch {
      setToast('浏览器存储空间不可用，本次改动只在当前页面生效');
    }
  }, [actions]);

  useEffect(() => {
    function syncRoute() {
      const route = routeFromHash();
      setView(route.view);
      if (route.id) setSelectedId(route.id);
      setJoinOpen(false);
      window.scrollTo({ top: 0 });
    }
    window.addEventListener('hashchange', syncRoute);
    return () => window.removeEventListener('hashchange', syncRoute);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const selectedAction = actions.find((action) => action.id === selectedId) ?? actions[0];

  useEffect(() => {
    if (view === 'detail' && selectedAction) document.title = `${selectedAction.title}｜同路`;
    else if (view === 'publish') document.title = '发起一次同路｜同路';
    else document.title = '同路｜校园同行，从此简单';
  }, [view, selectedAction]);

  function goHome() {
    setView('home');
    window.location.hash = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goPublish(title = '') {
    setInitialTitle(title);
    setView('publish');
    window.location.hash = 'publish';
    window.scrollTo({ top: 0 });
  }

  function goDetail(id: string) {
    setSelectedId(id);
    setView('detail');
    setCopied(false);
    window.location.hash = `action/${id}`;
    window.scrollTo({ top: 0 });
  }

  function publishAction(action: ActionItem) {
    setActions((current) => [action, ...current]);
    goDetail(action.id);
    setToast('行动卡已发布，并保存在当前浏览器');
  }

  function saveJoinRequest(_message: string) {
    setActions((current) => current.map((action) => action.id === selectedAction.id ? { ...action, joinStatus: 'requested' } : action));
    setJoinOpen(false);
    setToast('申请意向已保存在本机（未真实发送）');
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setToast('行动卡链接已复制');
    } catch {
      setToast('浏览器未允许复制，请直接复制地址栏链接');
    }
  }

  return (
    <div className="app">
      <button type="button" className="skip-link" onClick={() => document.getElementById('main-content')?.focus()}>跳到主要内容</button>
      <Header view={view} onHome={goHome} onPublish={() => goPublish()} onGuide={() => setGuideOpen(true)} />
      <main id="main-content" tabIndex={-1}>
        {view === 'home' && <HomePage actions={actions} onOpen={goDetail} onPublish={goPublish} onGuide={() => setGuideOpen(true)} />}
        {view === 'publish' && <PublishPage key={initialTitle || 'blank'} initialTitle={initialTitle} onCancel={goHome} onPublish={publishAction} />}
        {view === 'detail' && selectedAction && <DetailPage key={selectedAction.id} action={selectedAction} onBack={goHome} onJoin={() => setJoinOpen(true)} onCopy={copyLink} copied={copied} />}
      </main>
      <footer className="site-footer"><div className="page-shell"><div className="footer-brand"><Route size={20} /><strong>同路</strong><span>让知道到做到，只差一个同路的人。</span></div><span>2026 TRAE AI 创造力大赛 · 校园生活赛道 · 原创交互原型</span></div></footer>
      <MobileNav view={view} onHome={goHome} onPublish={() => goPublish()} onGuide={() => setGuideOpen(true)} />
      {guideOpen && <GuideModal onClose={() => setGuideOpen(false)} />}
      {joinOpen && selectedAction && <JoinModal action={selectedAction} onClose={() => setJoinOpen(false)} onSubmit={saveJoinRequest} />}
      {toast && <div className="toast" role="status" aria-live="polite"><CheckCircle2 size={18} />{toast}</div>}
    </div>
  );
}
