import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Briefcase,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ClipboardCheck,
  Clock3,
  Coffee,
  Compass,
  Copy,
  Download,
  Dumbbell,
  Flag,
  Gauge,
  HeartHandshake,
  Info,
  Inbox,
  Map as MapIcon,
  MapPin,
  Minus,
  Moon,
  Package,
  Pause,
  Play,
  Plus,
  QrCode,
  Route,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Timer,
  Trophy,
  UsersRound,
  UserRound,
  X,
  Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
// 高德地图与选点器按需加载：不进首屏包，只有真正用到地图时才拉取。
const ActionLocationMap = lazy(() => import('./Amap').then((mod) => ({ default: mod.ActionLocationMap })));
const LocationPicker = lazy(() => import('./Amap').then((mod) => ({ default: mod.LocationPicker })));
const ErrandRouteMap = lazy(() => import('./Amap').then((mod) => ({ default: mod.ErrandRouteMap })));
const ChaseTeamsMap = lazy(() => import('./Amap').then((mod) => ({ default: mod.ChaseTeamsMap })));
import type {
  Accent,
  ActionItem,
  Category,
  Draft,
  EventMode,
  EventRun,
  EventTemplate,
  JobDetails,
  PublishInput,
  Receipt,
  ReceiptOutcome,
  View,
} from './lib/types';
import {
  RECEIPT_OUTCOME_LABELS,
  actionStatus,
  createReceipt,
  receiptDate,
  receiptHeadline,
  receiptText,
  statusLabel,
} from './modules/receipt';
import type { ReceiptInput } from './modules/receipt';
import { meetCodeFor } from './lib/validation';
import { dateAfter, formatDate, localDateString, routeFromHash, tomorrow } from './lib/utils';
import { loadActions, saveActions } from './lib/storage';
import { DiscoverySection } from './modules/discovery';
import { tongluIndex } from './modules/discovery/tongluIndex';
import { FulfillmentActions, InboxPage } from './modules/fulfillment';
import { appendMessage, appendReceiptCredits, loadFulfillment, mergeCreditEvents } from './modules/fulfillment/store';
import { CREDIT_RULES, CREDIT_RULE_LABELS, computeCredit, creditTier, creditTierKey, parseStartAt, rewardAmount } from './modules/fulfillment/logic';
import { REPORT_REASON_LABELS, TrustCenterPage, addReport, describeScan, filterBlocked, scanText } from './modules/trust';
import type { ReportReason } from './modules/trust';
import { SyncPanel } from './modules/sync';
import { ThreadPanel } from './modules/threads';
import { PushPanel } from './modules/push';
import { AboutPage } from './modules/about';
import { DemoPanel } from './modules/demo';
import { GrowthPanel } from './modules/growth';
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
} from './modules/eventlog';
import type { EventSession } from './modules/eventlog';
import { AssistantPanel } from './modules/assistant/AssistantPanel';
import { parseIntent } from './modules/assistant/parseIntent';
import { confirmParticipant, enrichActionWithAI, getRecommendReasons, markCounterpartViolation, parseActionWithAI, sendReport, submitActionReceipt } from './lib/remote/api';
import type { CounterpartViolation } from './lib/remote/api';
import { getRemoteBase } from './lib/remote/config';
import { getSession } from './lib/remote/token';
import { syncNow } from './lib/remote/sync';
import { joinAction as joinRemoteAction, listThread, type ThreadMessage } from './lib/remote/threads';
import { countUnread, getReadMap, latestFromOthers, markThreadRead } from './modules/threads/unread';
import { applyUpdate, isStandalone, onUpdateAvailable, promptInstall } from './pwa';

const EVENT_STORAGE_PREFIX = 'tonglu-event-run-v1:';
const categories: { name: Category; icon: LucideIcon; note: string }[] = [
  { name: '办事同行', icon: ClipboardCheck, note: '一起问清楚、跑一次' },
  { name: '学习成长', icon: BookOpen, note: '专注、练习、互相督促' },
  { name: '运动游戏', icon: Dumbbell, note: '轻量开局，不设高手门槛' },
  { name: '安静陪伴', icon: Coffee, note: '不必热聊，也有人在场' },
  { name: '兼职协作', icon: Briefcase, note: '主体、报酬、结算先写清' },
  { name: '跑腿互助', icon: Package, note: '取哪、送哪、报酬先说清' },
];

const eventTemplates: EventTemplate[] = [
  {
    id: 'cat-mouse',
    name: '猫鼠游戏',
    english: 'CATCH & SEEK',
    tagline: '校园追逐 · 旗舰模板',
    description: '把校园公共区域变成一张可奔跑的地图。猫队追捕、鼠队躲藏，用检查点、任务卡和战报，把一场热闹沉淀成可复用的活动模板。',
    duration: '60—90 分钟',
    scale: '30—100 人',
    intensity: '高 · 需组织者',
    modeLabel: '追逐 / 寻迹双模式',
    accent: 'peach',
    icon: Flag,
    flagship: true,
    scenarios: ['新生破冰', '社团团建', '班级活动', '校园节日'],
    highlights: ['双模式切换', '安全检查清单', '检查点打卡', '活动战报'],
    actionDraft: {
      category: '运动游戏',
      mode: '互相提醒',
      total: 5,
      checklist: ['确认校园公共活动区域与禁区', '饮用水和舒适运动鞋', '现场负责人与紧急联系人'],
      steps: ['在集合点核对队员与安全边界，小队试跑默认使用寻迹模式', '按顺序完成三个公共检查点，不开启实时位置共享', '回到集合点清点人数，确认结束后生成行动战报'],
    },
  },
  {
    id: 'campus-trail',
    name: '校园寻迹',
    english: 'CAMPUS TRAIL',
    tagline: '不追逐的新生导览',
    description: '不共享实时位置，也不追逐。小队按检查点完成校园地标任务，在走路和协作里认识学校。',
    duration: '50—70 分钟',
    scale: '10—60 人',
    intensity: '低 · 可无障碍',
    modeLabel: '寻迹模式',
    accent: 'lime',
    icon: MapIcon,
    scenarios: ['新生导览', '校园开放日', '室内场馆'],
    highlights: ['二维码检查点', '地标任务', '低体力'],
    actionDraft: {
      category: '运动游戏',
      mode: '互相提醒',
      total: 5,
      checklist: ['提前确认地标开放情况', '饮用水与便于步行的鞋', '小队紧急联系人'],
      steps: ['在起点核对队员、路线和退出方式，不共享实时位置', '按顺序完成地标任务，小队始终保持同行', '在终点报平安，记录一条可复用的路线经验'],
    },
  },
  {
    id: 'club-quest',
    name: '社团闯关',
    english: 'CLUB QUEST',
    tagline: '把招新摊位变成任务点',
    description: '每个社团摊位是一张任务卡。新生组队闯关，在体验中认识社团，而不是只看一张海报。',
    duration: '90 分钟',
    scale: '20—80 人',
    intensity: '中 · 需摊位',
    modeLabel: '任务模式',
    accent: 'blue',
    icon: Trophy,
    scenarios: ['社团招新', '部门团建', '跨院交流'],
    highlights: ['摊位任务', '小队积分', '招新转化'],
    actionDraft: {
      category: '学习成长',
      mode: '一起办',
      total: 4,
      checklist: ['确认摊位开放时间与任务要求', '纸笔或手机记录工具', '尊重摊位秩序，不影响其他同学'],
      steps: ['在集合点选择三个感兴趣的任务摊位', '小队依次体验任务并记录真实感受', '汇总各自想继续了解的社团，生成行动战报'],
    },
  },
  {
    id: 'night-run',
    name: '夜跑同路',
    english: 'NIGHT RUN',
    tagline: '不拼配速的路线打卡',
    description: '按一条有照明的校园路线打卡，可以走、可以停，跑完一起拉伸，再各自回到生活。',
    duration: '45 分钟',
    scale: '2—20 人',
    intensity: '中 · 需照明',
    modeLabel: '打卡模式',
    accent: 'lavender',
    icon: Moon,
    scenarios: ['夜跑', '运动搭子', '考试周减压'],
    highlights: ['路线打卡', '可走可停', '报平安'],
    actionDraft: {
      category: '运动游戏',
      mode: '互相提醒',
      total: 4,
      checklist: ['确认路线照明与天气情况', '舒适运动鞋和饮用水', '身体不适时立即停止运动'],
      steps: ['碰头后确认身体状态、照明路线和退出方式', '以能聊天的速度完成路线，不走散、不拼配速', '回到终点报平安并记录一条路线体验'],
    },
  },
];

const scenarioTags = ['新生破冰', '社团招新', '班级团建', '校园寻迹', '夜跑打卡', '室内场馆', '城市探索', '心理朋辈'];

const trailSafety = [
  '只走校园公共区域，不进入宿舍、办公区和施工区域',
  '队伍至少 2 人同行，不单独离队，不强制体力挑战',
  '活动前说明退出方式，任何人可以随时退出',
  '结束后在集合点报平安，全程无需开启位置共享',
];

const chaseSafety = [
  '已向学院或社团报备，并明确活动负责人和现场值守',
  '划定安全围栏与禁区，避开道路、水域、施工和高人流区域',
  '禁止机动车、电动车和室内躲藏，夜间活动必须有照明',
  '参与者签署安全承诺，知晓暂停手势和紧急集合点',
  '位置共享仅在活动期间开启，结束后立即停止并删除',
  '设置暂停/熔断机制，恶劣天气或突发情况立即终止',
];

const demoCheckpoints = [
  { name: '图书馆前广场', task: '集合，核对队伍、安全边界和紧急联系人', code: 'TL-01' },
  { name: '东操场看台', task: '完成一张团队任务卡，拍一张不露脸的合照', code: 'TL-02' },
  { name: '学生活动中心', task: '回到终点，提交战报和一句今天的感受', code: 'TL-03' },
];

/** 猫鼠游戏双方位置同图演示坐标：猫队在图书馆前广场一带，鼠队在东操场看台一带。 */
const chaseDemoPoints = {
  cat: { lng: 114.3669, lat: 30.5376, address: '武汉市洪山区 · 演示坐标' },
  mouse: { lng: 114.3702, lat: 30.5404, address: '武汉市洪山区 · 演示坐标' },
};

const demoActions: ActionItem[] = [
  {
    id: 'materials',
    title: '学生事务中心，一次把材料问清楚',
    description: '奖学金申请材料有点绕，准备一起去咨询、互相核对清单。不是代办，也不用很熟，带上各自的问题就好。',
    category: '办事同行',
    date: dateAfter(0),
    time: '14:30',
    location: '学生事务中心',
    locationPoint: { lng: 114.3612, lat: 30.5331, address: '武汉市洪山区 · 演示坐标' },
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
    id: 'bookstore-shift',
    title: '校园书店周末整理兼职，3 小时',
    description: '协助整理书架、分类新到图书并保持公共区域整洁。这是演示兼职信息，申请前仍需线下核实发布主体、工作内容和结算安排。',
    category: '兼职协作',
    date: dateAfter(2),
    time: '14:00',
    location: '校园书店（演示地点）',
    locationPoint: { lng: 114.3678, lat: 30.5344, address: '武汉市洪山区 · 演示坐标' },
    meetingPoint: '书店入口服务台，先与值班人员核对排班',
    current: 1,
    total: 3,
    host: { name: '书店值班员', initials: '店', meta: '演示发布身份 · 主体待线下核实' },
    mode: '兼职协作',
    tags: ['无押金', '不代付', '线下核实'],
    steps: ['13:50 在书店服务台核对发布主体、工作内容与报酬', '14:00—17:00 按现场分工整理书架，不缴纳费用或代付款', '结束后与发布主体确认工时，并按约定方式结算'],
    checklist: ['提前核实门店与联系人', '不缴纳押金、培训费或服装费', '保留工作内容与结算约定记录'],
    accent: 'lime',
    joinStatus: 'none',
    job: { organization: '校园书店（演示主体）', compensation: '20 元/小时，预计 3 小时', settlement: '工作完成后由发布主体当日结算' },
  },
  {
    id: 'errand-pickup',
    title: '帮我取快递：菜鸟驿站送到宿舍楼下',
    description: '今天满课，快递在驿站放了一天了。想找一位顺路的同学帮忙取件带回来，送到宿舍楼下前台就好，报酬 5 元当面结清。',
    category: '跑腿互助',
    date: dateAfter(0),
    time: '17:40',
    location: '菜鸟驿站（校内店）',
    locationPoint: { lng: 114.3652, lat: 30.5326, address: '武汉市洪山区 · 演示坐标' },
    meetingPoint: '驿站门口碰面，出示取件码截图',
    current: 1,
    total: 2,
    host: { name: '方同学', initials: '方', meta: '大一 · 满课求顺路帮忙' },
    mode: '帮个忙',
    tags: ['顺路就好', '当面点清', '报酬面结'],
    steps: ['17:40 驿站门口碰面，核对取件码与包裹大小', '顺路带回校园，送到宿舍楼下前台当面点清', '报酬 5 元当面结清，互不拖欠'],
    checklist: ['取件码截图', '包裹不大不重，超过 5 公斤请发起人自取', '贵重包裹建议当面拆验'],
    accent: 'peach',
    joinStatus: 'none',
    delivery: { dropName: '桂花园宿舍 6 栋楼下前台', drop: { lng: 114.3598, lat: 30.5352, address: '武汉市洪山区 · 演示坐标' }, reward: '5 元，当面结清' },
  },
  {
    id: 'library',
    title: '今晚图书馆，写完这 800 字',
    description: '不组团讨论，不互相监督手机。只是坐在同一张桌子旁，各自专注 90 分钟，结束时报个完成进度。',
    category: '学习成长',
    date: dateAfter(0),
    time: '19:30',
    location: '图书馆三层东侧',
    locationPoint: { lng: 114.3669, lat: 30.5376, address: '武汉市洪山区 · 演示坐标' },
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
    locationPoint: { lng: 114.3641, lat: 30.5318, address: '武汉市洪山区 · 演示坐标' },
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
    locationPoint: { lng: 114.3702, lat: 30.5404, address: '武汉市洪山区 · 演示坐标' },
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
    locationPoint: { lng: 114.3638, lat: 30.5389, address: '武汉市洪山区 · 演示坐标' },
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
    locationPoint: { lng: 114.3649, lat: 30.5396, address: '武汉市洪山区 · 演示坐标' },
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
  兼职协作: 'lime',
  跑腿互助: 'peach',
};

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

function loadEventRun(templateId: string): EventRun {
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


function Avatar({ initials, small = false }: { initials: string; small?: boolean }) {
  return <span className={`avatar ${small ? 'avatar-small' : ''}`}>{initials}</span>;
}

function CategoryIcon({ category, size = 16 }: { category: Category; size?: number }) {
  const item = categories.find((entry) => entry.name === category);
  const Icon = item?.icon ?? Compass;
  return <Icon size={size} strokeWidth={1.8} />;
}

function JobFacts({ job }: { job: JobDetails }) {
  return (
    <div className="job-facts">
      <div><span>发布主体</span><strong>{job.organization}</strong></div>
      <div><span>报酬标准</span><strong>{job.compensation}</strong></div>
      <div><span>结算方式</span><strong>{job.settlement}</strong></div>
    </div>
  );
}

function ErrandFacts({ location, dropName, reward }: { location?: string; dropName?: string; reward?: string }) {
  return (
    <div className="job-facts">
      <div><span>取货点</span><strong>{location || '待填写'}</strong></div>
      <div><span>送达点</span><strong>{dropName || '待填写'}</strong></div>
      <div><span>报酬</span><strong>{reward || '当面结清'}</strong></div>
    </div>
  );
}

/** 把 YYYY-MM-DD 转成「今天 14:30」「明天 14:30」「周五 14:30」这种自然语言。 */
function formatDeadline(dateStr: string, timeStr: string, now: Date = new Date()): string {
  const target = new Date(`${dateStr}T${timeStr || '23:59'}:00`);
  const diffDays = Math.round((target.setHours(0, 0, 0, 0) - new Date(now.toDateString()).getTime()) / 86_400_000);
  const time = timeStr || '';
  const weekLabels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const weekDay = weekLabels[new Date(`${dateStr}T00:00:00`).getDay()];
  const prefix = diffDays === 0 ? '今天' : diffDays === 1 ? '明天' : diffDays <= 6 ? weekDay : `${diffDays} 天后`;
  return `${prefix} ${time} 截止`;
}

function ActionCard({ action, onOpen, reason }: { action: ActionItem; onOpen: (id: string) => void; reason?: string }) {
  const status = actionStatus(action);
  const badge = action.joinStatus === 'host' && status !== 'closed' ? '我发起的' : statusLabel(action);
  const index = tongluIndex(action);
  const myCredit = action.joinStatus === 'host' && action.userCreated
    ? computeCredit(loadFulfillment().events)
    : null;
  const seatsLeft = Math.max(0, action.total - action.current);
  return (
    <article className={`action-card accent-${action.accent}`}>
      <div className="card-color-bar" />
      <div className="action-card-head">
        <span className="category-badge"><CategoryIcon category={action.category} />{action.category}</span>
        <span className={`status-dot status-${status}`}>
          {badge}
        </span>
      </div>
      <button className="card-title-button" onClick={() => onOpen(action.id)}>
        <h3>{action.title}</h3>
        <ArrowUpRight size={22} />
      </button>
      <p className="card-description">{action.description}</p>
      {reason && <p className="ai-reason"><Sparkles size={13} /><span>{reason}</span></p>}
      {action.job && <div className="job-card-summary"><Briefcase size={17} /><div><strong>{action.job.organization}</strong><span>{action.job.compensation}</span></div></div>}
      <div className="card-tags">
        <span>{action.mode}</span>
        {action.tags.slice(0, 2).map((tag) => <span key={tag}>{tag}</span>)}
        {action.minCredit ? <span className="tag-min-credit">信用 ≥ {action.minCredit}</span> : null}
      </div>
      <div className="card-info-grid">
        <div><CalendarDays size={16} /><span>{formatDate(action.date)} · {action.time}</span></div>
        <div><MapPin size={16} /><span>{action.location}</span></div>
      </div>
      {!index.expired && (
        <div className="card-progress-row">
          <div className="progress-seats">
            <span className="progress-bar"><i style={{ width: `${Math.round((action.current / action.total) * 100)}%` }} /></span>
            <span>{action.current}/{action.total} · 还差 {seatsLeft} 人</span>
          </div>
          <span className="progress-deadline">{formatDeadline(action.date, action.time)}</span>
        </div>
      )}
      <div className="card-footer">
        <div className="host-inline">
          <Avatar initials={action.host.initials} small />
          <div><strong>{action.host.name}</strong><span>{action.host.meta.split(' · ')[0]}</span></div>
          {myCredit !== null && (
            <span
              className={`credit-badge tone-${creditTier(myCredit).tone}`}
              title={`我的信用分 ${myCredit}：双方确认完成 +3 · 按时 +1 · 连续 3 次无违约 +2，满分 100`}
            >{creditTier(myCredit).label}</span>
          )}
        </div>
        <div className="card-metrics">
          {!index.expired && (
            <span
              className="tonglu-index"
              title={`同路指数 ${index.score} = 成行度 ${index.parts[0]?.value ?? 0}（报名进度）× 60% + 时间合适度 ${index.parts[1]?.value ?? 0} × 40%。越高越值得现在加入。`}
            ><Gauge size={15} /><b>{index.score}</b><small>同路指数</small></span>
          )}
          <div className="people-count"><UsersRound size={16} />{action.current}/{action.total}</div>
        </div>
      </div>
    </article>
  );
}

function HomePage({
  actions,
  onOpen,
  onPublish,
  onEvents,
}: {
  actions: ActionItem[];
  onOpen: (id: string) => void;
  onPublish: (input?: PublishInput) => void;
  onEvents: () => void;
}) {
  const [category, setCategory] = useState<'全部' | Category>('全部');
  const [search, setSearch] = useState('');
  const [idea, setIdea] = useState('');
  const [assistOpen, setAssistOpen] = useState(false);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'latest' | 'index' | 'progress' | 'urgent'>('latest');
  const [aiReasons, setAiReasons] = useState<Record<string, string>>({});
  const [reasonBusy, setReasonBusy] = useState(false);
  const [reasonMsg, setReasonMsg] = useState('');
  useEffect(() => {
    setAiReasons({});
    setReasonMsg('');
  }, [category, search, sortBy]);

  /** AI 只解释前 5 张候选卡为什么值得推荐，不改变同路指数排序。 */
  async function explainRecommendations() {
    const candidates = sorted.filter((action) => !tongluIndex(action).expired).slice(0, 5).map((action) => ({
      id: action.id,
      title: action.title,
      category: action.category,
      date: action.date,
      time: action.time,
      location: action.location,
      current: action.current,
      total: action.total,
      score: tongluIndex(action).score,
    }));
    if (!candidates.length) {
      setReasonMsg('当前没有可解读的卡片。');
      return;
    }
    setReasonBusy(true);
    setReasonMsg('');
    try {
      const result = await getRecommendReasons({ intent: search.trim(), candidates });
      if (result.source === 'ai') {
        setAiReasons(result.reasons);
        setReasonMsg(`理由由 AI 大模型（${result.model}）生成，只解释推荐，不改变排序；事实以卡片字段为准。`);
      } else {
        setReasonMsg('服务端未配置 AI 或模型暂时不可用，仍按同路指数规则排序。');
      }
    } catch {
      setReasonMsg('AI 解读请求失败，仍按同路指数规则排序。');
    } finally {
      setReasonBusy(false);
    }
  }
  const filtered = useMemo(() => actions.filter((action) => {
    const categoryMatch = category === '全部' || action.category === category;
    const keyword = search.trim().toLowerCase();
    const searchMatch = !keyword || `${action.title}${action.description}${action.location}${action.tags.join('')}`.toLowerCase().includes(keyword);
    return categoryMatch && searchMatch;
  }), [actions, category, search]);
  const sorted = useMemo(() => {
    const now = new Date();
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'index': {
          const ia = tongluIndex(a, now).score;
          const ib = tongluIndex(b, now).score;
          return ib - ia || b.date.localeCompare(a.date);
        }
        case 'progress': {
          const pa = a.current / a.total;
          const pb = b.current / b.total;
          return pb - pa || b.date.localeCompare(a.date);
        }
        case 'urgent': {
          const da = new Date(`${a.date}T${a.time || '23:59'}:00`).getTime();
          const db = new Date(`${b.date}T${b.time || '23:59'}:00`).getTime();
          return da - db;
        }
        default: // latest
          return b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '');
      }
    });
  }, [filtered, sortBy]);
  const routeActions = useMemo(() => actions.slice(0, 3), [actions]);
  const [routeIndex, setRouteIndex] = useState(0);
  const reduceMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const routeAction = routeActions.length ? routeActions[routeIndex % routeActions.length] : undefined;

  useEffect(() => {
    if (reduceMotion || routeActions.length < 2) return;
    const timer = window.setInterval(() => setRouteIndex((index) => index + 1), 4600);
    return () => window.clearInterval(timer);
  }, [reduceMotion, routeActions.length]);

  function submitIdea(event: FormEvent) {
    event.preventDefault();
    onPublish(idea.trim());
  }

  return (
    <>
      <section className="hero page-shell">
        <div className="hero-copy">
          <div className="eyebrow"><span /> 校园里的轻量同行</div>
          <h1>知道，到做到。<br />只差一个<span>同路的人。</span></h1>
          <p className="hero-description">行动卡，就是一件今天想完成的小事。<br />写清做什么、什么时候、在哪，再找刚好同路的人。</p>
          <div className="hero-start">
            <form className="quick-start hero-quick" onSubmit={submitIdea}>
              <span className="quick-icon"><Sparkles size={20} /></span>
              <input id="quick-idea" value={idea} onChange={(event) => setIdea(event.target.value)} placeholder="你现在想做什么？例如：明天下课去补办校园卡" aria-label="一句话描述你想做的事" />
              <button className="button button-primary" type="submit">发起<ArrowRight size={17} /></button>
            </form>
            <div className="hero-start-foot">
              <a className="text-link" href="#action-square">先看看谁在路上<ArrowRight size={16} /></a>
              <button type="button" className="hero-assist-toggle" onClick={() => setAssistOpen((open) => !open)} aria-expanded={assistOpen}>
                <Sparkles size={14} />{assistOpen ? '收起小助手' : '不会写？让小助手帮你拆'}
              </button>
            </div>
            {assistOpen && <AssistantPanel onUse={(draft) => { try { sessionStorage.setItem('tonglu-assist-draft', JSON.stringify(draft)); } catch { /* 隐私模式下可能不可用，忽略 */ } window.location.hash = '#publish'; }} />}
          </div>
          <div className="hero-proof">
            <div className="avatar-stack"><Avatar initials="林" small /><Avatar initials="周" small /><Avatar initials="陈" small /></div>
            <span>把「改天再说」，变成「一起走吧」</span>
          </div>
        </div>
        <div className="hero-side">
          <div className="route-poster" aria-label="同路行动路线示意图">
            <div className="poster-top"><span>同路行动单</span><span>NO. 001</span></div>
            <div className="poster-title">今天，<br />一起把事办了。</div>
            <svg className="route-line" viewBox="0 0 430 210" fill="none" aria-hidden="true">
              <path d="M35 164C88 170 79 70 145 80C210 90 179 183 251 159C321 136 269 45 393 45" stroke="currentColor" strokeWidth="2.5" strokeDasharray="7 8" />
              <circle cx="35" cy="164" r="8" fill="currentColor" />
              <circle cx="145" cy="80" r="7" fill="#E6EFC9" stroke="#F6F5EF" strokeWidth="4" />
              <circle cx="393" cy="45" r="11" fill="#D9ED9C" stroke="#F6F5EF" strokeWidth="4" />
              <circle cx="35" cy="164" r="6" fill="#D9ED9C" stroke="#1C2721" strokeWidth="3">
                {!reduceMotion && <animateMotion dur="16s" repeatCount="indefinite" path="M35 164C88 170 79 70 145 80C210 90 179 183 251 159C321 136 269 45 393 45" />}
              </circle>
            </svg>
            <div className="route-label label-start"><span>01</span><div><strong>各自准备</strong><small>带上问题与材料</small></div></div>
            <div className="route-label label-mid"><span>02</span><div><strong>大厅碰头</strong><small>14:20 · 不用破冰</small></div></div>
            <div className="route-label label-end"><Check size={16} /><div><strong>一起完成</strong><small>然后各自回到生活</small></div></div>
          </div>
          {routeAction && (
            <button type="button" className="route-live" onClick={() => onOpen(routeAction.id)} aria-label={`查看正在出发的行动卡：${routeAction.title}`}>
              <span className="route-live-dot" aria-hidden="true" />
              <span className="route-live-text">
                <small>正在出发 · {formatDate(routeAction.date)} {routeAction.time}</small>
                <strong>{routeAction.title}</strong>
                <span>{routeAction.location} · {routeAction.current}/{routeAction.total} 人</span>
              </span>
              <ArrowUpRight size={16} />
            </button>
          )}
        </div>
      </section>

      <section className="square page-shell" id="action-square">
        <div className="section-heading">
          <div><div className="eyebrow"><span /> 行动广场</div><h2>此刻，谁和你同路？</h2></div>
          <div className="square-count"><strong>{filtered.length.toString().padStart(2, '0')}</strong><span>张行动卡<br />正在等你翻开</span></div>
        </div>
        <div className="demo-notice"><Info size={16} /><span>广场含演示数据；登录云端后，你发布的卡片可跨设备同步。</span></div>
        <div className="filter-bar">
          <div className="category-filters">
            {(['全部', ...categories.map((item) => item.name)] as const).map((item) => (
              <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)} aria-pressed={category === item}>{item}</button>
            ))}
          </div>
          <div className="sort-selector">
            <MapIcon size={14} />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label="排序方式">
              <option value="latest">最新发布</option>
              <option value="index">同路指数优先</option>
              <option value="progress">成团进度优先</option>
              <option value="urgent">时间最紧迫</option>
            </select>
          </div>
          <label className="search-box"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜目标或地点" aria-label="搜索行动卡" />{search && <button onClick={() => setSearch('')} aria-label="清空搜索" type="button"><X size={15} /></button>}</label>
          {getRemoteBase() && (
            <button type="button" className="ai-reason-button" onClick={explainRecommendations} disabled={reasonBusy}>
              <Sparkles size={15} />{reasonBusy ? 'AI 解读中…' : 'AI 解读推荐'}
            </button>
          )}
        </div>
        {reasonMsg && <p className="ai-reason-note">{reasonMsg}</p>}

        <div className="square-layout">
          <div>
            {sorted.length ? (
              <div className="action-grid">{sorted.map((action) => <ActionCard key={action.id} action={action} onOpen={onOpen} reason={aiReasons[action.id]} />)}</div>
            ) : (
              <div className="empty-state"><Search size={30} /><h3>还没找到这张行动卡</h3><p>换个关键词，或者成为第一个发起的人。</p><button className="button button-primary" onClick={() => onPublish(search)}>发起这次同路</button></div>
            )}
          </div>
        </div>
      </section>

      <div className="zone-head page-shell"><div><h2>更多同路方式</h2></div></div>
      <section className="lab-teaser page-shell">
        <div className="lab-teaser-copy">
          <div className="eyebrow"><span />行动局</div>
          <h2>想玩大一点的？去行动局。</h2>
          <p>猫鼠游戏、校园寻迹、社团闯关，共用一套安全与战报底座。</p>
          <button className="text-link" onClick={onEvents}>进入行动局<ArrowRight size={17} /></button>
        </div>
        <div className="lab-teaser-cards">
          {eventTemplates.slice(0, 3).map((template) => {
            const Icon = template.icon;
            return (
              <button key={template.id} className={`lab-mini-card accent-${template.accent}`} onClick={onEvents}>
                <span className="lab-mini-icon"><Icon size={19} /></span>
                <span><strong>{template.name}</strong><small>{template.tagline}</small></span>
                {template.flagship && <em>旗舰</em>}
              </button>
            );
          })}
          <button className="lab-more" onClick={onEvents}>查看全部模板<ArrowRight size={16} /></button>
        </div>
      </section>

      <section className="nearby-teaser page-shell">
        <div className="nearby-teaser-text">
          <MapIcon size={19} />
          <div><strong>附近顺路</strong><span>用当前位置算 20 分钟内能到的行动，默认不请求定位。</span></div>
        </div>
        <button type="button" className="text-link" onClick={() => setNearbyOpen((open) => !open)} aria-expanded={nearbyOpen}>
          {nearbyOpen ? '收起' : '展开看看'}<ArrowRight size={16} />
        </button>
      </section>
      {nearbyOpen && <div className="nearby-body"><DiscoverySection actions={actions} onOpen={onOpen} /></div>}
    </>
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

function PublishPage({ initialInput, onCancel, onPublish }: { initialInput: PublishInput; onCancel: () => void; onPublish: (action: ActionItem) => void }) {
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

function useInstall() {
  const [available, setAvailable] = useState(false);
  const [installed, setInstalled] = useState(() => isStandalone());

  useEffect(() => {
    const handleAvailable = () => setAvailable(true);
    const handleInstalled = () => { setAvailable(false); setInstalled(true); };
    window.addEventListener('tonglu-install-available', handleAvailable);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('tonglu-install-available', handleAvailable);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  async function triggerInstall(onToast?: (m: string) => void) {
    if (!available) {
      onToast?.('请用浏览器菜单“安装应用/添加到主屏幕”；iPhone 与 iPad 请点“分享”后添加');
      return;
    }
    const outcome = await promptInstall();
    if (outcome === 'accepted') onToast?.('已安装，可从主屏幕打开同路');
    if (outcome === 'dismissed') onToast?.('已取消，之后仍可重试');
  }

  return { available, installed, triggerInstall };
}

function InstallAppPanel({ onToast }: { onToast: (message: string) => void }) {
  const { available, installed, triggerInstall } = useInstall();

  return (
    <section className="me-install" aria-label="安装同路应用">
      <div>
        <span>INSTALL</span>
        <h2>{installed ? '同路已在这台设备上' : '把同路装到设备上'}</h2>
        <p>{installed ? '当前正以独立应用窗口运行。' : 'PWA 独立窗口 · 离线可用 · 609KB 离线包'}</p>
      </div>
      <div className="me-install-actions">
        <a className="button button-primary" href="/download/tonglu.zip" download="tonglu.zip">
          <Download size={17} />下载离线包 (.zip)
        </a>
        {!installed && (
          <button
            className="button button-dark"
            type="button"
            onClick={() => triggerInstall(onToast)}
            title={available ? '唤起浏览器原生安装框' : '部分浏览器需从菜单手动安装'}
          >
            <Plus size={17} />{available ? '直接安装应用' : '手动安装指引'}
          </button>
        )}
      </div>
      <small className="me-install-hint">
        电脑 / Android：Chrome / Edge 菜单选「安装应用」。iPhone / iPad：Safari 点「分享」→「添加到主屏幕」。
      </small>
    </section>
  );
}

function MePage({ actions, unreadCount, onOpen, onHome, onPublish, onInbox, onTrust, onEvents, onToast }: { actions: ActionItem[]; unreadCount: number; onOpen: (id: string) => void; onHome: () => void; onPublish: () => void; onInbox: () => void; onTrust: () => void; onEvents: () => void; onToast: (message: string) => void }) {
  const [tab, setTab] = useState<'all' | 'host' | 'joined' | 'done'>('all');
  const [sessions] = useState<EventSession[]>(() => loadSessions());
  const myActions = actions.filter((action) => action.userCreated || action.joinStatus !== 'none' || action.receipt);
  const hostCount = myActions.filter((action) => action.userCreated || action.joinStatus === 'host').length;
  const joinedCount = myActions.filter((action) => action.joinStatus === 'requested').length;
  const doneCount = myActions.filter((action) => action.receipt && action.receipt.outcome !== 'missed').length;
  const tabs = [
    { key: 'all' as const, label: '全部', count: myActions.length },
    { key: 'host' as const, label: '我发起的', count: hostCount },
    { key: 'joined' as const, label: '我参与的', count: joinedCount },
    { key: 'done' as const, label: '已完成', count: doneCount },
  ];
  const visible = myActions
    .filter((action) => {
      if (tab === 'host') return action.userCreated || action.joinStatus === 'host';
      if (tab === 'joined') return action.joinStatus === 'requested';
      if (tab === 'done') return Boolean(action.receipt && action.receipt.outcome !== 'missed');
      return true;
    })
    .sort((a, b) => Number(Boolean(a.receipt)) - Number(Boolean(b.receipt)) || a.date.localeCompare(b.date));

  async function copySessionReport(item: EventSession) {
    try {
      await navigator.clipboard.writeText(sessionReportText(item));
      onToast('行动战报已复制');
    } catch {
      onToast('浏览器未允许复制，请手动选中战报文本');
    }
  }

  return (
    <section className="me-page page-shell">
      <div className="me-hero">
        <div className="me-identity">
          <Avatar initials="我" />
          <div><span>我的同路</span><h1>我的同路</h1><p>把每一次出发，留在这条线上。</p></div>
        </div>
        <div className="me-stats">
          <div><strong>{String(hostCount).padStart(2, '0')}</strong><span>我发起的</span></div>
          <div><strong>{String(joinedCount).padStart(2, '0')}</strong><span>我参与的</span></div>
          <div><strong>{String(doneCount).padStart(2, '0')}</strong><span>已完成</span></div>
        </div>
      </div>
      <div className="zone-head"><div><h2>我的行动</h2></div></div>
      <div className="me-tabs" role="group" aria-label="我的行动筛选">
        {tabs.map((item) => <button key={item.key} className={tab === item.key ? 'active' : ''} onClick={() => setTab(item.key)} aria-pressed={tab === item.key}>{item.label}<small>{item.count}</small></button>)}
      </div>
      {visible.length ? (
        <div className="my-list">
          {visible.map((action) => {
            const status = statusLabel(action);
            const isDone = Boolean(action.receipt && action.receipt.outcome !== 'missed');
            return (
              <button key={action.id} className="my-action" onClick={() => onOpen(action.id)}>
                <div className="my-action-date"><strong>{formatDate(action.date).replace(/周.*$/, '').trim()}</strong><span>{action.time}</span></div>
                <div className="my-action-main">
                  <div className="my-action-top"><span className={`my-status ${isDone ? 'done' : action.joinStatus === 'requested' ? 'joined' : 'host'}`}>{status}</span><span>{action.category}</span></div>
                  <h2>{action.title}</h2>
                  <p>{action.location} · {action.receipt ? action.receipt.note || receiptHeadline(action.receipt) : action.joinStatus === 'requested' ? '已申请，等待线下碰头' : '等待同路的人申请'}</p>
                </div>
                <ArrowRight size={18} />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="my-empty"><Compass size={30} /><h2>这里还没有你的同路</h2><p>先去广场翻一张行动卡，或者发起自己的第一次同路。</p><div><button className="button button-primary" onClick={onHome}>去广场看看</button><button className="button button-ghost" onClick={onPublish}>发起一次同路</button></div></div>
      )}
      <section className="me-sessions" aria-label="我的行动局场次">
        <div className="me-sessions-head">
          <div><span>ACTION LAB · 行动局</span><h2>线下场次</h2></div>
          <button className="text-link" onClick={onEvents}>去行动局<ArrowRight size={16} /></button>
        </div>
        {sessions.length ? (
          <div className="me-session-list">
            {recentSessions(sessions, 2).map((item) => (
              <div key={item.id} className="me-session">
                <div className="me-session-top">
                  <strong>{item.templateName}</strong>
                  <button className="me-session-copy" onClick={() => copySessionReport(item)}><Copy size={13} />复制战报</button>
                </div>
                <span>{sessionDay(item.finishedAt)} · {sessionMeta(item)}</span>
                {item.note && <em>“{item.note}”</em>}
              </div>
            ))}
          </div>
        ) : (
          <p className="me-session-empty">还没有场次。行动局跑完一次并安全收尾，战报会出现在这里。</p>
        )}
      </section>
      <section className="me-account" aria-label="账户与信用">
        <div className="zone-head"><div><h2>账户与信用</h2></div></div>
        <div className="me-account-list">
          <button onClick={onInbox}><Inbox size={17} /><span>消息与信用</span>{unreadCount > 0 && <span className="unread-badge" aria-label={`${unreadCount} 条未读消息`}>{unreadCount > 99 ? '99+' : unreadCount}</span>}<ChevronRight size={16} /></button>
          <button onClick={onTrust}><ShieldAlert size={17} /><span>信任与合规</span><ChevronRight size={16} /></button>
        </div>
      </section>
      <details className="me-fold">
        <summary><span>成长册</span><small>每月小结、签名与完成记录</small><ChevronDown size={17} /></summary>
        <div className="me-fold-body"><GrowthPanel actions={myActions} onOpen={onOpen} /></div>
      </details>
      <InstallAppPanel onToast={onToast} />
      <details className="me-fold">
        <summary><span>数据与同步</span><small>云端登录、备份恢复、演示数据与关页提醒，均为可选</small><ChevronDown size={17} /></summary>
        <div className="me-fold-body">
          <p className="me-footnote"><Info size={14} />默认只保存在当前浏览器；连接自建服务并用同一账号登录后，可与你的其他设备同步。</p>
          <SyncPanel onToast={onToast} />
          <DemoPanel onToast={onToast} />
          <PushPanel actions={actions} onToast={onToast} />
        </div>
      </details>
    </section>
  );
}

function EventsPage({ onOpenEvent, onPublish, onToast }: { onOpenEvent: (id: string) => void; onPublish: (input?: PublishInput) => void; onToast: (message: string) => void }) {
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

function TemplateModal({ template, onClose, onUse }: { template: EventTemplate; onClose: () => void; onUse: () => void }) {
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

function EventDetailPage({ template, onBack, onPublish, onToast }: { template: EventTemplate; onBack: () => void; onPublish: (input?: PublishInput) => void; onToast: (message: string) => void }) {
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
function PendingConfirms({ action, onConfirm }: { action: ActionItem; onConfirm: (userId: string, approve: boolean) => void }) {
  const pending = (action.participants ?? []).filter((item) => item.needsConfirm);
  if (!pending.length) return null;
  return (
    <div className="fl-card fl-confirm-list">
      <div className="fl-card-head">
        <div>
          <span className="fl-eyebrow">CONFIRM</span>
          <h2>{pending.length} 位报名者等你确认</h2>
          <p>对方信用分在 40–59（受限档），按规则需你人工确认后这次同路才算成行。</p>
        </div>
        <span className="fl-chip">仅发起人</span>
      </div>
      <ul className="fl-rules">
        {pending.map((item) => (
          <li key={item.userId}>
            <span>{item.username}{item.note ? `：${item.note}` : ''}</span>
            <span className="fl-confirm-buttons">
              <button type="button" className="button button-dark" onClick={() => onConfirm(item.userId, true)}>确认参与</button>
              <button type="button" className="button button-ghost" onClick={() => onConfirm(item.userId, false)}>婉拒</button>
            </span>
          </li>
        ))}
      </ul>
      <p className="fl-note"><Info size={14} />确认与婉拒都会写进这张卡的消息线程；婉拒会释放席位。未确认前对方无法提交回执，也就不会记完成分。</p>
    </div>
  );
}

/**
 * 跑腿违规标记：只有对方可标记（发起人标未送达、参与者标加价/拖欠），
 * 服务端校验双方关系、同卡同类只记一次；被标记者有异议走申诉，成立后由运营撤销扣分。
 */
function ErrandViolationPanel({ action, isHost, onMark }: { action: ActionItem; isHost: boolean; onMark: (type: CounterpartViolation, reason: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const type: CounterpartViolation = isHost ? 'errand-delivery' : 'errand-payment';
  const start = parseStartAt(action.date, action.time);
  // 还没到开始时间谈不上违约，不给标记入口。
  if (!start || start.getTime() > Date.now()) return null;
  return (
    <div className="fl-card fl-violation">
      <button type="button" className="text-link" onClick={() => setOpen((current) => !current)}>
        {isHost ? `标记对方未按约送达（对方 ${CREDIT_RULES['errand-delivery']}）` : `标记临时加价或拖欠报酬（发起人 ${CREDIT_RULES['errand-payment']}）`}
      </button>
      {open && (
        <div className="fl-form">
          <label className="fl-field">
            <span>说明（选填，最多 200 字）</span>
            <input value={reason} maxLength={200} placeholder={isHost ? '例如：约定 18:00 送到宿舍楼下，一直没有送达' : '例如：送达后临时要求加 10 元，否则不给报酬'} onChange={(event) => setReason(event.target.value)} />
          </label>
          <p className="fl-note"><Info size={14} />{CREDIT_RULE_LABELS[type]} 只能由对方标记，同一张卡只记一次；被标记者可以申诉，成立后由运营撤销扣分（事件留档不删除）。</p>
          <div className="fl-form-foot">
            <button type="button" className="button button-ghost" onClick={() => setOpen(false)}>先不标记</button>
            <button type="button" className="button button-dark" onClick={() => { onMark(type, reason); setOpen(false); setReason(''); }}>确认标记</button>
          </div>
        </div>
      )}
    </div>
  );
}

function DetailPage({
  action,
  onBack,
  onJoin,
  onCopy,
  copied,
  onComplete,
  onSaveReport,
  onCancelJoin,
  onCopyReport,
  onPatch,
  onReport,
  onMarkViolation,
  onConfirmParticipant,
  onToast,
  onReadThread,
}: {
  action: ActionItem;
  onBack: () => void;
  onJoin: () => void;
  onCopy: () => void;
  copied: boolean;
  onComplete: (receipt: Receipt) => void;
  onSaveReport: (report: string) => void;
  onCancelJoin: () => void;
  onCopyReport: () => void;
  onPatch: (patch: Partial<ActionItem>) => void;
  onReport: () => void;
  onMarkViolation: (type: CounterpartViolation, reason: string) => void;
  onConfirmParticipant: (userId: string, approve: boolean) => void;
  onToast: (message: string) => void;
  onReadThread: () => void;
}) {
  const [checked, setChecked] = useState<number[]>(action.receipt?.checklist ?? []);
  const [meetOpen, setMeetOpen] = useState(false);
  const [reportDraft, setReportDraft] = useState(action.receipt?.note ?? '');
  const remaining = action.total - action.current;
  /** 申请前校验信用档位与发起人门槛；信用分来自本机履约记录，新用户默认 60。 */
  function requestJoin() {
    const my = computeCredit(loadFulfillment().events);
    const tier = creditTierKey(my);
    if (tier === 'frozen') {
      onToast('信用分低于 40，账号已冻结，仅可浏览与申诉。');
      return;
    }
    if (action.minCredit && my < action.minCredit) {
      onToast(`发起人要求信用 ≥ ${action.minCredit}，当前 ${my} 分。先完成几次「按时到达」积累信用，再回来申请吧。`);
      return;
    }
    if (action.category === '跑腿互助') {
      const amount = rewardAmount(action.delivery?.reward);
      const cap = tier === 'good' ? 20 : tier === 'new' ? 10 : null;
      if (cap !== null && Number.isFinite(amount) && amount > cap) {
        onToast(`当前信用档位只能接 ≤ ${cap} 元的跑腿卡，这张报酬 ${amount} 元，暂时无法申请。`);
        return;
      }
    }
    if (tier === 'limited') {
      onToast('当前信用档位接单需发布者人工确认，请先在线程留言联系发起人。');
      return;
    }
    onJoin();
  }
  const isJob = action.category === '兼职协作';
  const isErrand = action.category === '跑腿互助';
  const receipt = action.receipt;
  const isHost = action.joinStatus === 'host';
  const ownReceiptSubmitted = action.receipts?.some((item) => item.role === (isHost ? 'host' : 'guest')) ?? false;
  const canSubmitReceipt = !receipt && !ownReceiptSubmitted && (isHost || action.joinStatus === 'requested');
  const joinText = action.completed ? '本次同路已完成' : isHost ? '这是我发起的行动' : action.joinStatus === 'requested' ? '已申请，可在消息线程商量' : remaining === 0 ? '这次已经约满' : isJob ? '申请这次兼职' : isErrand ? '申请帮这次忙' : '申请一起同路';
  const cta = receipt
    ? { text: '查看这次的战报', meta: `${receipt.attendees}/${action.total} 人到场`, dark: true, disabled: false, run: () => { document.getElementById('together-report')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }
    : canSubmitReceipt
      ? { text: isHost ? '提交完成回执' : '碰一碰，确认到达', meta: isHost ? '活动结束后记录这次同路' : '到场后和发起人核对暗号', dark: true, disabled: false, run: () => setMeetOpen(true) }
      : { text: joinText, meta: remaining > 0 ? `还有 ${remaining} 个位置` : '这次人数已满', dark: false, disabled: action.joinStatus !== 'none' || remaining === 0, run: requestJoin };
  return (
    <section className="detail-page page-shell">
      <div className="detail-topbar"><button className="back-link" onClick={onBack}><ArrowLeft size={17} />返回行动广场</button><button className="share-button" onClick={onCopy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '链接已复制' : '复制行动卡链接'}</button></div>
      <div className={`detail-hero accent-${action.accent}`}>
        <div className="detail-hero-main">
          <div className="detail-labels"><span className="category-badge"><CategoryIcon category={action.category} />{action.category}</span><span className="detail-demo-label">演示行动卡</span>{action.userCreated && <span className="detail-demo-label mine">我发布的</span>}{action.completed && <span className="detail-demo-label done">已完成</span>}</div>
          <h1>{action.title}</h1>
          <p>{action.description}</p>
          <div className="detail-quickfacts">
            <span><CalendarDays size={15} />{formatDate(action.date)} {action.time}</span>
            <span><MapPin size={15} />{action.location}</span>
            <span><UsersRound size={15} />{action.current}/{action.total} 人</span>
            {action.minCredit ? <span><ShieldCheck size={15} />申请需信用 ≥ {action.minCredit}</span> : null}
          </div>
          <div className="detail-tags">{[action.mode, ...action.tags].map((tag) => <span key={tag}>{tag}</span>)}</div>
        </div>
        <div className="detail-number"><span>TOGETHER /</span><strong>{String(action.total).padStart(2, '0')}</strong><small>个人数不多的<br />小小出发</small></div>
      </div>
      <div className="detail-layout">
        <div className="detail-content">
          {action.job && (
            <section className="detail-section job-detail-section">
              <div className="detail-section-title"><span>JOB</span><h2>兼职信息，先核对再申请</h2></div>
              <JobFacts job={action.job} />
              <div className="job-detail-warning"><ShieldAlert size={22} /><div><strong>先核实主体，不缴任何费用</strong><p>本原型不审核招聘主体，也不经手合同或报酬。不要缴纳押金、培训费或代付款；发现信息不符，请停止申请并离开。</p></div></div>
            </section>
          )}
          {isErrand && (
            <section className="detail-section job-detail-section">
              <div className="detail-section-title"><span>ERRAND</span><h2>取送信息，先看清再帮忙</h2></div>
              <ErrandFacts location={action.location} dropName={action.delivery?.dropName} reward={action.delivery?.reward} />
              <div className="job-detail-warning"><ShieldAlert size={22} /><div><strong>小额互助，边界先说清</strong><p>贵重物品当面点清，不代付大额款项，报酬当面结清，证件与校园卡不外借。报酬只是文字说明，平台不经手资金；任何一方都可以随时取消。</p></div></div>
            </section>
          )}
          <section className="detail-section schedule-section">
            <div className="detail-section-title"><span>01</span><h2>时间，和碰头的地方</h2></div>
            <div className="schedule-grid">
              <div><CalendarDays size={22} /><span>什么时候</span><strong>{formatDate(action.date)}</strong><p>{action.time} 开始，请提前 5 分钟到</p></div>
              <div><MapPin size={22} /><span>{isErrand ? '取货点' : '在哪里'}</span><strong>{action.location}</strong><p>{action.meetingPoint}</p></div>
              {isErrand && action.delivery && <div><MapPin size={22} /><span>送达点</span><strong>{action.delivery.dropName || '送达点待确认'}</strong><p>{action.delivery.reward ? `报酬 ${action.delivery.reward}，当面结清` : '报酬当面结清'}</p></div>}
            </div>
            {isErrand && action.locationPoint && action.delivery?.drop ? (
              <Suspense fallback={<div className="lazy-map-fallback" aria-hidden="true" />}>
                <ErrandRouteMap pickupName={action.location} pickup={action.locationPoint} dropName={action.delivery.dropName || '送达点'} drop={action.delivery.drop} />
              </Suspense>
            ) : (
              <>
                {action.locationPoint && (
                  <Suspense fallback={<div className="lazy-map-fallback" aria-hidden="true" />}>
                    <ActionLocationMap name={action.location} point={action.locationPoint} />
                  </Suspense>
                )}
                {isErrand && action.delivery?.drop && (
                  <Suspense fallback={<div className="lazy-map-fallback" aria-hidden="true" />}>
                    <ActionLocationMap name={action.delivery.dropName || '送达点'} point={action.delivery.drop} />
                  </Suspense>
                )}
              </>
            )}
          </section>
          <section className="detail-section">
            <div className="detail-section-title"><span>02</span><h2>我们会这样同路</h2></div>
            <div className="timeline">{action.steps.map((item, index) => <div key={index}><span>{index + 1}</span><p>{item}</p></div>)}</div>
          </section>
          <details className="detail-fold">
            <summary><span>03 · 出发前清单{action.checklist.length ? `（${action.checklist.length} 项）` : ''}</span></summary>
            <div className="detail-fold-body">
              {action.checklist.length ? <div className="checklist">{action.checklist.map((item, index) => <button key={item} className={checked.includes(index) ? 'checked' : ''} onClick={() => setChecked((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index])} aria-pressed={checked.includes(index)}>{checked.includes(index) ? <CheckCircle2 size={20} /> : <Circle size={20} />}<span>{item}</span></button>)}</div> : <p className="muted-copy">发起人没有添加额外物品，带上你自己和准时到达就好。</p>}
            </div>
          </details>
          <details className="detail-fold">
            <summary><span>安全边界 · 任何阶段都可以退出</span></summary>
            <div className="detail-fold-body">
              <section className="boundary-card"><ShieldCheck size={28} /><div><h3>{isJob ? '看清兼职边界，再决定是否到岗' : isErrand ? '跑腿虽小，边界先说清' : '安全感和分寸感，比热闹更重要'}</h3><p>{isJob ? '优先选择可核实的公开工作场所；不缴押金、不代付、不参与刷单；保留工作与结算约定。任何阶段发现异常，都可以停止并退出。' : isErrand ? '贵重物品当面点清，不代付大额款项，报酬当面结清，证件与校园卡不外借。任何一方在任何阶段都可以取消这次帮忙。' : '优先留在公共区域；不公开精确实时位置；不强制拍照、私聊或继续社交。任何阶段感到不适，都可以暂停或退出。'}</p></div></section>
            </div>
          </details>
          {receipt && (
            <section className="report-card" id="together-report">
              <div className="report-card-head"><span>TOGETHER REPORT</span><h2>这次同路，留下了什么？</h2></div>
              <p className="report-card-title">{receiptHeadline(receipt)}</p>
              <div className="report-meta"><span>{receiptDate(receipt.createdAt)}</span><span>{action.location}</span><span>{receipt.attendees}/{action.total} 人到场</span></div>
              {receipt.note && <blockquote className="report-quote">“{receipt.note}”</blockquote>}
              <div className="receipt-facts">
                <span>{ RECEIPT_OUTCOME_LABELS[receipt.outcome] }</span>
                <span>清单 {receipt.checklist.length}/{action.checklist.length}</span>
                <span>{receipt.role === 'host' ? '发起人回执' : '参与者回执'}</span>
              </div>
              <label className="report-input"><span>{receipt.note ? '修改一句战报' : '写一句战报'}</span><input value={reportDraft} onChange={(event) => setReportDraft(event.target.value)} maxLength={40} placeholder="例如：问清了材料，也顺便吃了顿饭" /><small>{reportDraft.length}/40</small></label>
              <div className="report-actions"><button className="button button-dark report-save" onClick={() => onSaveReport(reportDraft)}><Check size={17} />保存到同行战报</button><button className="button button-ghost report-copy" onClick={onCopyReport}><Copy size={16} />复制战报</button></div>
              <p className="receipt-source"><Info size={14} />完成回执是唯一事实源：修改它会同步更新战报与成长册。</p>
            </section>
          )}
          <details className="detail-fold" onToggle={(event) => { if (event.currentTarget.open) onReadThread(); }}>
            <summary><span>消息线程 · 和发起人商量细节</span></summary>
            <div className="detail-fold-body"><ThreadPanel key={`${action.id}:${action.joinStatus}`} action={{ id: action.id, title: action.title }} onToast={onToast} /></div>
          </details>
        </div>
        <aside className="join-panel">
          <div className="join-panel-top"><span>{isJob ? '兼职席位' : isErrand ? '互助席位' : '同行席位'}</span><strong>{action.current}<small> / {action.total}</small></strong><div className="seat-dots">{Array.from({ length: action.total }).map((_, index) => <span key={index} className={index < action.current ? 'filled' : ''} />)}</div><p>{receipt ? `已在 ${receiptDate(receipt.createdAt)} 留下回执` : isHost ? '等待同路的人发现这张行动卡' : remaining > 0 ? `还有 ${remaining} 个位置，刚好可以一起` : '这次人数已满，可以看看其他行动'}</p></div>
          {isHost && <PendingConfirms action={action} onConfirm={onConfirmParticipant} />}
          <div className="host-card"><Avatar initials={action.host.initials} /><div><span>{isJob ? '发布人 · 未认证' : '发起人'}</span><strong>{action.host.name}</strong><p>{action.host.meta}</p></div></div>
          <button className="button button-primary join-button" disabled={Boolean(receipt) || action.joinStatus !== 'none' || remaining === 0} onClick={onJoin}>{action.completed || action.joinStatus === 'requested' ? <Check size={18} /> : <HeartHandshake size={18} />}{joinText}</button>
          {canSubmitReceipt && (
            <div className="meet-block">
              <div className="meet-block-head"><span className="meet-pulse" />{isHost ? '完成回执 · 发起人' : '碰一碰 · 见面确认'}</div>
              <p>{isHost ? '活动结束后提交一次回执，人数、清单和一句话都会写进战报与成长册。' : '到达碰头地点后，和发起人核对 4 位暗号，再补一条回执，确认这次同路真的发生。'}</p>
              <button className="button button-dark meet-button" onClick={() => setMeetOpen(true)}>{isHost ? '提交完成回执' : '碰一碰，确认到达'}<ArrowRight size={17} /></button>
            </div>
          )}
          {receipt && <div className="meet-done"><CheckCircle2 size={19} /><div><strong>{statusLabel(action)}</strong><span>{receiptDate(receipt.createdAt)} · {receipt.attendees}/{action.total} 人到场 · 战报已生成</span></div></div>}
          {ownReceiptSubmitted && !receipt && <p className="local-hint"><Info size={14} />你的回执已保存，等待另一方确认；单方回执不加信用分。</p>}
          {action.joinStatus === 'requested' && !receipt && <button type="button" className="cancel-link" onClick={onCancelJoin}>临时有事，取消这次申请</button>}
          {action.joinStatus === 'requested' && !receipt && <p className="local-hint"><Info size={14} />申请后可在上方的消息线程里和发起人商量；暗号只用于线下确认碰头。</p>}
                    <details className="panel-fold">
            <summary>申请前须知</summary>
            <div className="panel-fold-body"><div className="join-reassurance">{isJob && <span><ShieldCheck size={14} />先核实主体，不缴押金或代付</span>}<span><Check size={14} />申请前无需公开联系方式</span><span><Check size={14} />临时有事，可以坦然取消</span></div></div>
          </details>
                    <details className="panel-fold">
            <summary>更多操作 · 改期 / 取消 / 举报</summary>
            <div className="panel-fold-body">
              <FulfillmentActions action={action} onChange={(patch) => onPatch(patch as Partial<ActionItem>)} onToast={onToast} />
              {isErrand && !action.cancelledAt && (isHost || action.joinStatus === 'requested') && (
                <ErrandViolationPanel action={action} isHost={isHost} onMark={onMarkViolation} />
              )}
              <div className="detail-compliance-row"><button type="button" className="text-link" onClick={onReport}>举报这张行动卡</button><button type="button" className="text-link" onClick={async () => { const url = `${window.location.origin}/#action/${action.id}`; try { await navigator.clipboard.writeText(url); onToast('卡片链接已复制，可以直接发给同路的同学'); } catch { onToast('复制失败，请手动复制地址栏链接'); } }}>复制卡片链接</button><span>本机会留存举报记录；登录云端同步后会同时提交到服务端</span></div>
            </div>
          </details>
        </aside>
      </div>
      <div className="detail-cta-bar">
        <div className="detail-cta-meta"><strong>{action.title}</strong><span>{cta.meta}</span></div>
        <button type="button" className={`button ${cta.dark ? 'button-dark' : 'button-primary'}`} disabled={cta.disabled} onClick={cta.run}>{cta.text}</button>
      </div>
      {meetOpen && <ReceiptModal action={action} role={isHost ? 'host' : 'guest'} checked={checked} onClose={() => setMeetOpen(false)} onSubmit={(input) => { setMeetOpen(false); onComplete(createReceipt(input, action.total)); }} />}
    </section>
  );
}

function ReceiptModal({ action, role, checked, onClose, onSubmit }: { action: ActionItem; role: 'host' | 'guest'; checked: number[]; onClose: () => void; onSubmit: (input: ReceiptInput) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<ReceiptOutcome>('done');
  const [attendees, setAttendees] = useState(action.current);
  const [note, setNote] = useState('');
  const expected = meetCodeFor(action.id);
  const verified = role === 'host' || code === expected;
  const outcomes: { key: ReceiptOutcome; label: string; hint: string }[] = [
    { key: 'done', label: '完成了', hint: '按计划把这件事办完' },
    { key: 'partial', label: '完成一部分', hint: '有推进，可以下次继续' },
    { key: 'missed', label: '没成行', hint: '如实记录，也算一次经验' },
  ];

  function submit() {
    if (!verified) {
      setError('暗号不对，再和发起人核对一下。');
      return;
    }
    onSubmit({ outcome, attendees, note, checklist: checked, role, source: role === 'host' ? 'manual' : 'meet' });
  }

  return (
    <Modal onClose={onClose} label="提交完成回执">
      <div className="meet-modal-heading"><span>COMPLETION RECEIPT</span><h2>{role === 'host' ? '活动结束，' : '碰一碰，'}<br />把这次同路记下来。</h2><p>回执记录到场人数、清单和一句话，它是战报与成长册的唯一依据。</p></div>
      <div className="join-modal-action"><CategoryIcon category={action.category} size={20} /><div><strong>{action.title}</strong><span>{formatDate(action.date)} · {action.time} · {action.meetingPoint}</span></div></div>
      {role === 'guest' && (
        <>
          <label className="field"><span>4 位碰头暗号</span><input className="meet-code-input" value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 4)); setError(''); }} inputMode="numeric" maxLength={4} placeholder="0000" /></label>
          <p className="meet-demo-hint"><Info size={14} />演示提示：本次暗号为 <strong>{expected}</strong>，真实产品中由发起人线下告知。</p>
        </>
      )}
      <div className="receipt-outcome" role="group" aria-label="这次同路的结果">
        {outcomes.map((item) => (
          <button key={item.key} type="button" className={outcome === item.key ? 'active' : ''} onClick={() => setOutcome(item.key)} aria-pressed={outcome === item.key}>
            <strong>{item.label}</strong><small>{item.hint}</small>
          </button>
        ))}
      </div>
      <div className="receipt-attendees">
        <span>实际到场人数</span>
        <div><button type="button" onClick={() => setAttendees((value) => Math.max(1, value - 1))} disabled={attendees <= 1} aria-label="减少到场人数"><Minus size={16} /></button><strong>{attendees}<small> / {action.total}</small></strong><button type="button" onClick={() => setAttendees((value) => Math.min(action.total, value + 1))} disabled={attendees >= action.total} aria-label="增加到场人数"><Plus size={16} /></button></div>
      </div>
      <label className="field"><span>一句话记录（选填）</span><input value={note} onChange={(event) => setNote(event.target.value.slice(0, 40))} placeholder={outcome === 'missed' ? '下次想改的地方是…' : '这次最有用的是…'} /><small>{note.length}/40</small></label>
      {error && <div className="form-error" role="alert"><Info size={17} />{error}</div>}
      <button className="button button-primary modal-primary" disabled={role === 'guest' && code.length !== 4} onClick={submit}><HeartHandshake size={18} />提交回执，生成战报</button>
    </Modal>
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
      <div className="guide-list"><div><span>01</span><div><h3>把目的放在人脉前面</h3><p>具体说清要完成什么，不以“交朋友”为名模糊索取陪伴。</p></div></div><div><span>02</span><div><h3>允许安静，也允许退出</h3><p>不强制破冰、交换联系方式或合影；边界不需要被反复解释。</p></div></div><div><span>03</span><div><h3>把安全放在成行前面</h3><p>优先公共区域，保护位置与个人信息。遇到要求缴费、押金、代付或危险运动时及时停止。</p></div></div></div>
      <button className="button button-dark guide-done" onClick={onClose}>知道了，轻松出发<ArrowRight size={17} /></button>
    </Modal>
  );
}

function JoinModal({ action, onClose, onSubmit }: { action: ActionItem; onClose: () => void; onSubmit: (message: string) => void }) {
  const isJob = action.category === '兼职协作';
  const cloudReady = Boolean(getSession() && getRemoteBase());
  const [message, setMessage] = useState(isJob ? '你好，我已阅读工作内容、报酬和结算方式，想申请这次兼职。我会按时到，并希望先核实发布主体与具体安排。' : '你好，我也想完成这个小目标。时间会准时到，需要的话我可以先做准备。');
  return (
    <Modal onClose={onClose} label={isJob ? '申请兼职协作' : '申请一起同路'}>
      <div className="join-modal-heading"><span>{isJob ? 'CLEAR TERMS FIRST' : 'ONE SMALL STEP'}</span><h2>{isJob ? '先核对，再申请兼职' : '先打个简单的招呼'}</h2><p>{isJob ? '确认主体、报酬与结算方式，不缴纳任何费用或代付款。' : '不用证明自己有趣，说清楚为什么同路就好。'}</p></div>
      <div className="join-modal-action"><CategoryIcon category={action.category} size={20} /><div><strong>{action.title}</strong><span>{formatDate(action.date)} · {action.time}</span></div></div>
      {action.job && <div className="job-apply-details"><JobFacts job={action.job} /><p><ShieldAlert size={15} />主体未经平台认证；报酬不由本原型托管或结算。</p></div>}
      <label className="field"><span>给发起人的话</span><textarea rows={4} value={message} onChange={(event) => setMessage(event.target.value)} maxLength={160} /><small>{message.length}/160</small></label>
      <div className="modal-local-notice"><Info size={17} /><p>{cloudReady ? '申请会真实发送到自建服务器；提交后可在消息线程里继续和发起人商量。' : '当前未登录云端：提交只保存本机申请意向，不会真实发送给发起人。'}</p></div>
      <button className="button button-primary modal-primary" disabled={!message.trim()} onClick={() => onSubmit(message.trim())}>{cloudReady ? (isJob ? '发送兼职申请' : '发送同路申请') : (isJob ? '保存兼职申请意向' : '保存申请意向')}<ArrowRight size={18} /></button>
    </Modal>
  );
}

function ReportModal({ action, onClose, onSubmit }: { action: ActionItem; onClose: () => void; onSubmit: (reason: ReportReason, detail: string) => void }) {
  const [reason, setReason] = useState<ReportReason>('harassment');
  const [detail, setDetail] = useState('');
  return (
    <Modal onClose={onClose} label="举报这张行动卡">
      <div className="modal-head"><h2>举报这张行动卡</h2><p>{action.title}</p><p>本机会留存一份记录；登录云端同步后，举报会同时提交到自建服务器。服务端目前没有人工审核流程，提交不等于会被处置。</p></div>
      <div className="report-reasons" role="group" aria-label="举报原因">
        {(Object.keys(REPORT_REASON_LABELS) as ReportReason[]).map((key) => (
          <button key={key} type="button" className={reason === key ? 'active' : ''} onClick={() => setReason(key)} aria-pressed={reason === key}>{REPORT_REASON_LABELS[key]}</button>
        ))}
      </div>
      <label className="field"><span>补充说明（可选，最多 200 字）</span><textarea value={detail} onChange={(event) => setDetail(event.target.value.slice(0, 200))} rows={3} placeholder="写清发生了什么，方便你自己回看" /></label>
      <div className="modal-local-notice"><Info size={17} /><p>未登录时举报只留在本机；登录后会提交到服务端，但服务端暂无人工审核。如需帮助请联系学校相关部门。</p></div>
      <button className="button button-primary modal-primary" onClick={() => onSubmit(reason, detail)}>提交这条举报</button>
    </Modal>
  );
}

function AppRail({ view, onHome, onPublish, onGuide, onMe, onEvents, onAbout }: { view: View; onHome: () => void; onPublish: () => void; onGuide: () => void; onMe: () => void; onEvents: () => void; onAbout: () => void }) {
  const eventsActive = view === 'events' || view === 'event';
  const items = [
    { key: 'home', label: '行动广场', icon: Compass, active: view === 'home', action: onHome },
    { key: 'publish', label: '发起同路', icon: Plus, active: view === 'publish', action: onPublish },
    { key: 'events', label: '行动局', icon: Flag, active: eventsActive, action: onEvents },
    { key: 'me', label: '我的同路', icon: UserRound, active: view === 'me', action: onMe },
  ];
  return (
    <aside className="app-rail" aria-label="应用导航">
      <button className="rail-brand" onClick={onHome} aria-label="同路首页">
        <span className="rail-brand-mark"><Route size={20} /></span>
        <span>同路<small>TOGETHER, CAMPUS.</small></span>
      </button>
      <nav className="rail-nav">
        {items.map(({ key, label, icon: Icon, active, action }) => (
          <button key={key} className={active ? 'active' : ''} onClick={action} aria-current={active ? 'page' : undefined}>
            <Icon size={18} /><span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="rail-foot">
        <button className="rail-sub" onClick={onGuide}><BookOpen size={16} />同行手册</button>
        <button className="rail-sub" onClick={onAbout}><Info size={16} />项目说明</button>
        <span className="rail-chip"><span />交互原型 · 本地数据</span>
      </div>
    </aside>
  );
}

function Header({ view, onHome, onPublish, onGuide, onMe, onEvents }: { view: View; onHome: () => void; onPublish: () => void; onGuide: () => void; onMe: () => void; onEvents: () => void }) {
  const eventsActive = view === 'events' || view === 'event';
  return (
    <header className="site-header"><div className="header-inner page-shell"><button className="brand" onClick={onHome} aria-label="同路首页"><span className="brand-mark"><Route size={23} /></span><span className="brand-name">同路<small>TOGETHER, CAMPUS.</small></span></button><nav className="desktop-nav" aria-label="主导航"><button className={view === 'home' ? 'active' : ''} onClick={onHome} aria-current={view === 'home' ? 'page' : undefined}>行动广场</button><button className={view === 'publish' ? 'active' : ''} onClick={onPublish} aria-current={view === 'publish' ? 'page' : undefined}>发起同路</button><button className={eventsActive ? 'active' : ''} onClick={onEvents} aria-current={eventsActive ? 'page' : undefined}>行动局</button><button className={view === 'me' ? 'active' : ''} onClick={onMe} aria-current={view === 'me' ? 'page' : undefined}>我的同路</button><button onClick={onGuide}>同行手册</button></nav><div className="header-right"><span className="prototype-chip"><span />交互原型</span><a className="header-install" href="/download/tonglu.zip" download="tonglu.zip" title="下载同路应用离线包（204KB）"><Download size={16} /><span>下载</span></a><button className={`profile-button ${view === 'me' ? 'active' : ''}`} onClick={onMe} aria-label="我的同路" aria-current={view === 'me' ? 'page' : undefined}><Avatar initials="我" small /></button></div></div></header>
  );
}

function MobileNav({ view, onHome, onPublish, onEvents, onMe }: { view: View; onHome: () => void; onPublish: () => void; onEvents: () => void; onMe: () => void }) {
  const eventsActive = view === 'events' || view === 'event';
  return <nav className="mobile-nav" aria-label="移动端主导航"><button className={view === 'home' ? 'active' : ''} onClick={onHome} aria-current={view === 'home' ? 'page' : undefined}><Compass size={21} /><span>广场</span></button><button className={eventsActive ? 'active' : ''} onClick={onEvents} aria-current={eventsActive ? 'page' : undefined}><Flag size={21} /><span>行动局</span></button><button className={view === 'publish' ? 'active publish-mobile' : 'publish-mobile'} onClick={onPublish} aria-current={view === 'publish' ? 'page' : undefined}><Plus size={23} /><span>发起</span></button><button className={view === 'me' ? 'active' : ''} onClick={onMe} aria-current={view === 'me' ? 'page' : undefined}><UserRound size={21} /><span>我的</span></button></nav>;
}

export default function App() {
  const initialRoute = routeFromHash();
  const [actions, setActions] = useState<ActionItem[]>(() => loadActions(demoActions));
  const [view, setView] = useState<View>(initialRoute.view);
  const [selectedId, setSelectedId] = useState(initialRoute.view === 'event' ? demoActions[0].id : initialRoute.id ?? demoActions[0].id);
  const [selectedEventId, setSelectedEventId] = useState(initialRoute.view === 'event' ? initialRoute.id ?? 'cat-mouse' : 'cat-mouse');
  const [publishInput, setPublishInput] = useState<PublishInput>('');
  const [guideOpen, setGuideOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [copied, setCopied] = useState(false);
  const [reportTarget, setReportTarget] = useState<ActionItem | null>(null);
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => onUpdateAvailable(() => setUpdateReady(true)), []);

  useEffect(() => {
    function reloadFromStorage() {
      setActions(loadActions(demoActions));
    }
    window.addEventListener('tonglu:actions-synced', reloadFromStorage);
    return () => window.removeEventListener('tonglu:actions-synced', reloadFromStorage);
  }, []);

  useEffect(() => {
    if (saveActions(actions)) setToast('浏览器存储空间不可用，本次改动只在当前页面生效');
  }, [actions]);

  useEffect(() => {
    function syncRoute() {
      const route = routeFromHash();
      setView(route.view);
      if (route.id && route.view === 'detail') setSelectedId(route.id);
      if (route.id && route.view === 'event') setSelectedEventId(route.id);
      setJoinOpen(false);
      if (window.location.hash === '#action-square') {
        window.requestAnimationFrame(() => document.getElementById('action-square')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        return;
      }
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
  const selectedEvent = eventTemplates.find((template) => template.id === selectedEventId) ?? eventTemplates[0];

  useEffect(() => {
    if (view === 'detail' && selectedAction) document.title = `${selectedAction.title}｜同路`;
    else if (view === 'publish') document.title = '发起一次同路｜同路';
    else if (view === 'me') document.title = '我的同路｜同路';
    else if (view === 'events') document.title = '行动局｜同路';
    else if (view === 'event') document.title = `${selectedEvent.name}｜同路行动局`;
    else if (view === 'inbox') document.title = '消息与信用｜同路';
    else if (view === 'trust') document.title = '信任与合规｜同路';
    else if (view === 'about') document.title = '项目说明｜同路';
    else document.title = '同路｜校园同行，从此简单';
  }, [view, selectedAction, selectedEvent]);

  function goHome() {
    setView('home');
    window.location.hash = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goPublish(input: PublishInput = '') {
    setPublishInput(input);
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

  function goMe() {
    setView('me');
    window.location.hash = 'me';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goEvents() {
    setView('events');
    window.location.hash = 'events';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goEvent(id: string) {
    setSelectedEventId(id);
    setView('event');
    window.location.hash = `event/${id}`;
    window.scrollTo({ top: 0 });
  }

  function goInbox() {
    setView('inbox');
    window.location.hash = 'inbox';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goAbout() {
    setView('about');
    window.location.hash = 'about';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goTrust() {
    setView('trust');
    window.location.hash = 'trust';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function patchAction(id: string, patch: Partial<ActionItem>) {
    setActions((current) => current.map((action) => action.id === id ? { ...action, ...patch } : action));
  }

  function submitReport(reason: ReportReason, detail: string) {
    if (!reportTarget) return;
    const target = reportTarget;
    const trimmed = detail.trim();
    addReport({ target: target.id, targetTitle: target.title, reason, detail: trimmed });
    setReportTarget(null);
    const session = getSession();
    if (!session) {
      setToast('举报已保存在本机；登录云端同步后才会提交到服务端');
      return;
    }
    sendReport(session.token, { target: target.id, targetTitle: target.title, reason, detail: trimmed })
      .then((result) => setToast(`举报已提交到服务端：${result.note}`))
      .catch(() => setToast('举报已保存在本机，但提交到服务端失败，请稍后重试'));
  }

  /** 跑腿违规只能由对方标记，扣分记在对方名下；本机无法扣他人分，未登录时只留一条本机线索。 */
  async function markViolation(type: CounterpartViolation, reason: string) {
    const action = selectedAction;
    const note = reason.trim().slice(0, 200);
    const label = CREDIT_RULE_LABELS[type];
    const session = getSession();
    if (!session || !getRemoteBase()) {
      appendMessage(action.id, 'system', `想标记「${label}」，但没有登录云端，未提交${note ? `（说明：${note}）` : ''}。本机无法扣减他人信用分。`);
      setToast('标记对方违约需要登录云端：本机无法扣他人信用分，已把这条记录留在本机线程');
      return;
    }
    try {
      const result = await markCounterpartViolation(session.token, action.id, type, note);
      appendMessage(action.id, 'system', `已标记「${label}」，${CREDIT_RULES[type]} 分记在对方名下，对方当前 ${result.score} 分；如有异议可申诉，成立后撤销。`);
      setToast(`已提交到服务端：${label} ${CREDIT_RULES[type]} 分记在对方名下，对方可申诉`);
    } catch (error) {
      setToast(`标记未成功：${error instanceof Error ? error.message : '请稍后重试'}`);
    }
  }

  function publishAction(action: ActionItem) {
    // 发布前本地预检，与服务端分级拦截一致；服务端仍会二次校验。
    const myEvents = loadFulfillment().events;
    const my = computeCredit(myEvents);
    const tier = creditTierKey(my);
    if (tier === 'frozen' || tier === 'limited') {
      setToast('当前信用档位暂不能发布行动卡，先完成几次同路积累信用。');
      return;
    }
    if (action.category === '兼职协作' && tier === 'new') {
      const completed = myEvents.some((event) => event.type === 'complete' && !event.reversedAt);
      if (!completed) {
        setToast('新手期发布兼职卡需先完成 1 次同路，先去广场接一张卡吧。');
        return;
      }
    }
    setActions((current) => [action, ...current]);
    goDetail(action.id);
    // 登录了云端就发布即同步：不让用户误以为“还要手动点一次立即同步别人才能看到”
    if (!getSession() || !getRemoteBase()) {
      setToast('行动卡已发布，并保存在当前浏览器（登录云端后可同步到其他设备）');
      return;
    }
    setToast('行动卡已发布，正在同步到云端…');
    void syncNow()
      .then((result) => {
        if (result.needsReauth) {
          setToast('已保存在本机；云端登录已失效，请重新登录后同步');
          return;
        }
        if (result.failed.length > 0) {
          setToast(`已保存在本机；${result.failed.length} 项同步失败，可到「数据与同步」重试`);
          return;
        }
        setToast('行动卡已发布并同步到云端，其他设备也能看到');
      })
      .catch(() => {
        setToast('已保存在本机；云端同步失败，可到「数据与同步」重试');
      });
  }

  const [cloudThreads, setCloudThreads] = useState<Record<string, { unread: number; latest?: ThreadMessage }>>({});

  // 真实云端未读：只查自己发起/已申请的行动，别人发来的新消息计入未读
  useEffect(() => {
    let cancelled = false;
    async function loadUnread() {
      const session = getSession();
      if (!session || !getRemoteBase()) {
        if (!cancelled) setCloudThreads({});
        return;
      }
      const myId = session.user.id;
      const candidates = actions.filter((item) => item.joinStatus === 'host' || item.joinStatus === 'requested').slice(0, 8);
      const readMap = getReadMap();
      const next: Record<string, { unread: number; latest?: ThreadMessage }> = {};
      await Promise.all(candidates.map(async (item) => {
        try {
          const messages = await listThread(item.id);
          next[item.id] = {
            unread: countUnread(messages, myId, readMap[item.id] || 0),
            latest: latestFromOthers(messages, myId),
          };
        } catch {
          // 卡片还没同步到云端或没有权限时，不参与未读统计
        }
      }));
      if (!cancelled) setCloudThreads(next);
    }
    void loadUnread();
    const timer = window.setInterval(() => void loadUnread(), 60000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [actions]);

  const unreadTotal = Object.values(cloudThreads).reduce((sum, item) => sum + item.unread, 0);

  async function saveJoinRequest(message: string) {
    const action = selectedAction;
    const note = message.trim() || '我想一起参加，方便带上我吗？';
    if (getSession() && getRemoteBase()) {
      try {
        await joinRemoteAction(action.id, note);
        setActions((current) => current.map((item) => item.id === action.id ? { ...item, joinStatus: 'requested', current: Math.min(item.total, item.current + 1) } : item));
        setJoinOpen(false);
        setToast('申请已真实发送给发起人，可在消息线程里继续商量');
        return;
      } catch (error) {
        setJoinOpen(false);
        setActions((current) => current.map((item) => item.id === action.id ? { ...item, joinStatus: 'requested' } : item));
        setToast(`云端申请未成功：${error instanceof Error ? error.message : '请稍后再试'}。已保留本机意向，可先在「数据与同步」上传这张卡再申请`);
        return;
      }
    }
    setActions((current) => current.map((item) => item.id === action.id ? { ...item, joinStatus: 'requested' } : item));
    setJoinOpen(false);
    setToast('未登录云端：申请意向仅保存在本机，登录并同步后才能真实发送');
  }

  async function completeMeet(receipt: Receipt) {
    const actionId = selectedAction.id;
    const original = selectedAction;
    const session = getSession();

    function saveLocalPair() {
      const receipts = [...(original.receipts ?? []).filter((item) => item.role !== receipt.role), receipt];
      const host = receipts.find((item) => item.role === 'host');
      const guest = receipts.find((item) => item.role === 'guest');
      const confirmed = Boolean(host && guest);
      appendReceiptCredits(original, receipts, receipt.role);
      setActions((current) => current.map((action) => action.id === actionId ? {
        ...action,
        receipts,
        receipt: confirmed ? host : undefined,
        completed: confirmed ? host?.outcome !== 'missed' && guest?.outcome !== 'missed' : false,
        completedAt: confirmed ? receipt.createdAt.slice(0, 10) : undefined,
        report: confirmed ? host?.note || guest?.note || '' : '',
      } : action));
      return confirmed;
    }

    if (session && getRemoteBase()) {
      try {
        const result = await submitActionReceipt(session.token, actionId, receipt);
        mergeCreditEvents(result.creditEvents);
        const receipts = result.action.receipts ?? original.receipts ?? [];
        const host = receipts.find((item) => item.role === 'host');
        const guest = receipts.find((item) => item.role === 'guest');
        const confirmed = Boolean(result.action.receipt || (host && guest));
        setActions((current) => current.map((action) => action.id === actionId ? {
          ...action,
          ...result.action,
          joinStatus: action.joinStatus,
          userCreated: action.userCreated,
          receipts,
          receipt: result.action.receipt ?? (confirmed ? host : undefined),
        } : action));
        setToast(result.creditEvents.some((event) => event.type === 'complete')
          ? '双方已确认，完成与按时信用分已记入；连续守约奖励按规则另计'
          : confirmed ? '双方已确认，回执与战报已同步' : '回执已同步，等待另一方确认；单方回执不加信用分');
        return;
      } catch (error) {
        const confirmed = saveLocalPair();
        setToast(`云端回执提交失败：${error instanceof Error ? error.message : '请稍后重试'}。已仅保存在本机${confirmed ? '，本机双方记录已确认' : '，等待另一方确认'}`);
        return;
      }
    }

    const confirmed = saveLocalPair();
    setToast(confirmed ? '双方回执已在本机确认，信用事件已记录' : '回执已保存在本机，等待另一方确认；单方回执不加信用分');
  }

  /** 发起人确认/婉拒受限档报名：必须走云端，本机无法代替服务端放行回执与加分。 */
  async function confirmParticipantDecision(userId: string, approve: boolean) {
    const action = selectedAction;
    const session = getSession();
    if (!session || !getRemoteBase()) {
      setToast('确认报名需要登录云端：报名名单与回执门禁都在服务端，本机点不了');
      return;
    }
    const name = action.participants?.find((item) => item.userId === userId)?.username ?? '对方';
    try {
      const result = await confirmParticipant(session.token, action.id, userId, approve);
      const participants = result.action.participants ?? [];
      setActions((current) => current.map((item) => item.id === action.id ? {
        ...item,
        participants,
        current: result.action.current ?? item.current,
      } : item));
      setToast(approve ? `已确认 ${name} 参与，对方现在可以提交回执` : `已婉拒 ${name} 的报名，席位已释放`);
    } catch (error) {
      setToast(`操作未成功：${error instanceof Error ? error.message : '请稍后重试'}`);
    }
  }

  function saveReport(report: string) {
    const note = report.trim().slice(0, 40);
    setActions((current) => current.map((action) => action.id === selectedAction.id ? {
      ...action,
      report: note,
      receipt: action.receipt ? { ...action.receipt, note } : action.receipt,
    } : action));
    setToast(note ? '同行战报已保存' : '战报已清空');
  }

  function cancelJoin() {
    setActions((current) => current.map((action) => action.id === selectedAction.id ? { ...action, joinStatus: 'none', completed: false, completedAt: undefined, report: '', receipt: undefined, cancelledAt: undefined } : action));
    setToast('已取消这次申请，行动卡已放回广场');
  }

  async function copyReport() {
    if (!selectedAction.receipt) return;
    const text = receiptText(selectedAction, selectedAction.receipt);
    try {
      await navigator.clipboard.writeText(text);
      setToast('战报已复制，可以分享给同路的人');
    } catch {
      setToast('浏览器未允许复制，请手动选中战报文本');
    }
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
    <div className="app" data-view={view}>
      <button type="button" className="skip-link" onClick={() => document.getElementById('main-content')?.focus()}>跳到主要内容</button>
      <AppRail view={view} onHome={goHome} onPublish={() => goPublish()} onGuide={() => setGuideOpen(true)} onMe={goMe} onEvents={goEvents} onAbout={goAbout} />
      <div className="app-body">
      <Header view={view} onHome={goHome} onPublish={() => goPublish()} onGuide={() => setGuideOpen(true)} onMe={goMe} onEvents={goEvents} />
      <main id="main-content" tabIndex={-1}>
        {view === 'home' && <HomePage actions={filterBlocked(actions)} onOpen={goDetail} onPublish={goPublish} onEvents={goEvents} />}
        {view === 'publish' && <PublishPage key={typeof publishInput === 'string' ? publishInput || 'blank' : publishInput.id} initialInput={publishInput} onCancel={goHome} onPublish={publishAction} />}
        {view === 'detail' && selectedAction && <DetailPage key={selectedAction.id} action={selectedAction} onBack={goHome} onJoin={() => setJoinOpen(true)} onCopy={copyLink} copied={copied} onComplete={completeMeet} onSaveReport={saveReport} onCancelJoin={cancelJoin} onCopyReport={copyReport} onPatch={(patch) => patchAction(selectedAction.id, patch)} onReport={() => setReportTarget(selectedAction)} onMarkViolation={markViolation} onConfirmParticipant={confirmParticipantDecision} onToast={setToast} onReadThread={() => { markThreadRead(selectedAction.id); setCloudThreads((current) => ({ ...current, [selectedAction.id]: { ...(current[selectedAction.id] || { unread: 0 }), unread: 0 } })); }} />}
        {view === 'me' && <MePage actions={actions} unreadCount={unreadTotal} onOpen={goDetail} onHome={goHome} onPublish={() => goPublish()} onInbox={goInbox} onTrust={goTrust} onEvents={goEvents} onToast={setToast} />}
        {view === 'inbox' && <InboxPage actions={actions} cloudThreads={Object.entries(cloudThreads).map(([id, value]) => ({ id, title: actions.find((item) => item.id === id)?.title || '同路行动', ...value }))} onOpen={goDetail} onBack={goMe} onHome={goHome} onPublish={() => goPublish()} onToast={setToast} />}
        {view === 'trust' && <TrustCenterPage onBack={goMe} onHome={goHome} onToast={setToast} />}
      {view === 'about' && <AboutPage onHome={goHome} onPublish={() => goPublish()} />}
        {view === 'events' && <EventsPage onOpenEvent={goEvent} onPublish={goPublish} onToast={setToast} />}
        {view === 'event' && <EventDetailPage key={selectedEvent.id} template={selectedEvent} onBack={goEvents} onPublish={goPublish} onToast={setToast} />}
      </main>
      <footer className="site-footer"><div className="page-shell"><div className="footer-brand"><Route size={20} /><strong>同路</strong><span>让知道到做到，只差一个同路的人。</span></div><div className="footer-meta"><button type="button" className="text-link" onClick={goAbout}>项目说明</button><span>2026 TRAE AI 创造力大赛 · 校园生活赛道 · 原创交互原型</span></div></div></footer>
      </div>
      <MobileNav view={view} onHome={goHome} onPublish={() => goPublish()} onEvents={goEvents} onMe={goMe} />
      {guideOpen && <GuideModal onClose={() => setGuideOpen(false)} />}
      {joinOpen && selectedAction && <JoinModal action={selectedAction} onClose={() => setJoinOpen(false)} onSubmit={saveJoinRequest} />}
      {reportTarget && <ReportModal action={reportTarget} onClose={() => setReportTarget(null)} onSubmit={submitReport} />}
      {updateReady && (
        <div role="status" style={{ position: 'fixed', left: 16, right: 16, bottom: 88, zIndex: 60, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderRadius: 14, background: '#173f32', color: '#f6f4ee', boxShadow: '0 10px 30px rgba(17,42,33,0.28)' }}>
          <span style={{ fontSize: 14 }}>同路已发布新版本，刷新后即可用上最新内容。</span>
          <button type="button" className="button button-primary" onClick={applyUpdate}>立即更新</button>
        </div>
      )}
      {toast && <div className="toast" role="status" aria-live="polite"><CheckCircle2 size={18} />{toast}</div>}
    </div>
  );
}
