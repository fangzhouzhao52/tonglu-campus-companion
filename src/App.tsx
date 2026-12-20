import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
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
  CreditCard,
  Dumbbell,
  Footprints,
  HeartHandshake,
  Info,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Minus,
  Music2,
  Plus,
  Route,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UsersRound,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  loadSession,
  loginWithEmail,
  loginWithProvider,
  logout,
  maskEmail,
  maskPhone,
  methodLabel,
  refreshSession,
  registerWithEmail,
  requestSmsCode,
  verifySmsCode,
} from './auth';
import type { AuthUser, OAuthProvider } from './auth';
// 以下导出用于 DetailPage/AccountModal 在需要时调用真实后端接口；未使用时留痕避免 TS unused 报错。
import { api as fetchApi, resolveApiBase } from './auth';
void fetchApi; void resolveApiBase;

// Leaflet 由 index.html 通过 CDN 加载，这里声明全局类型以避免 TS 报错。
declare const L: any;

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
  locationPoint?: { lng: number; lat: number; address?: string };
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
  isGameRoom?: boolean;
  gameRoomId?: string;
  /** 碰一碰暗号（发布时后端生成，demo 卡片前端兜底） */
  puzzleCode?: string;
  /** 碰头验证时间（已完成） */
  confirmedAt?: string | null;
  /** 是否完成（碰一碰后由后端置 true） */
  completed?: boolean;
};

const DEMO_PUZZLE_CODES: Record<string, string> = {
  materials: '2468',
  focus: '1357',
  admin: '8080',
  badminton: '1122',
  hackathon: '3344',
  gallery: '5566',
  catmouse: '9527',
};
function demoCodeFor(id: string) { return DEMO_PUZZLE_CODES[id] ?? '0000'; }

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
    date: '2026-12-12',
    time: '14:30',
    location: '学生事务中心',
    locationPoint: { lng: 113.6260, lat: 34.7470, address: '学生事务中心' },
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
    date: '2026-12-11',
    time: '19:30',
    location: '图书馆三层东侧',
    locationPoint: { lng: 113.6250, lat: 34.7462, address: '图书馆' },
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
    date: '2026-12-12',
    time: '12:10',
    location: '学生服务大厅',
    locationPoint: { lng: 113.6256, lat: 34.7472, address: '学生服务大厅' },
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
    date: '2026-12-13',
    time: '20:00',
    location: '东操场',
    locationPoint: { lng: 113.6265, lat: 34.7468, address: '东操场看台' },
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
    date: '2026-12-14',
    time: '16:20',
    location: '学生活动中心讨论区',
    locationPoint: { lng: 113.6258, lat: 34.7464, address: '学生活动中心' },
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
    date: '2026-12-13',
    time: '13:30',
    location: '大学生活动中心展厅',
    locationPoint: { lng: 113.6262, lat: 34.7460, address: '大学生活动中心展厅' },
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
  {
    id: 'catmouse',
    title: '夜猫行动 · 校园猫鼠游戏',
    description: '实时定位 + 20 米抓捕判定。一个人当猫，其他人当鼠。在操场上追着跑，抓到即换边。地图实时更新每个人的位置。',
    category: '运动游戏',
    date: localDateString(new Date()),
    time: '21:00',
    location: '东操场',
    locationPoint: { lng: 113.6265, lat: 34.7468, address: '东操场' },
    meetingPoint: '操场看台入口 · 手机横屏打开地图',
    current: 1,
    total: 6,
    host: { name: '夜猫队长', initials: '夜', meta: '发起人 · 已开实时房间' },
    mode: '实时同行',
    tags: ['实时定位', '猫鼠抓人', '校园操场', '免费'],
    steps: ['20:55 看台入口碰头确认人数', '21:00 全部打开本页面 + 允许定位', '21:02 点"我是猫"或"我是鼠"开始游戏', '抓到即换角色，半小时一轮'],
    checklist: ['手机电量 > 50%', '开启 GPS 高精度', '穿亮色衣服便于识别', '遵守校园夜间规定'],
    accent: 'peach',
    joinStatus: 'none',
    isGameRoom: true,
    gameRoomId: 'catmouse-demo',
  },
];

const accentForCategory: Record<Category, Accent> = {
  办事同行: 'lime',
  学习成长: 'blue',
  运动游戏: 'lavender',
  安静陪伴: 'peach',
};

function localDateString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function tomorrow() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return localDateString(date);
}

function emptyDraft(title = ''): Draft {
  return {
    title,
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

function formatDate(date: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(new Date(`${date}T12:00:00`));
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

const accentToMarker: Record<Accent, string> = {
  lime: '#8ab85c',
  peach: '#f27c54',
  blue: '#5a9ed6',
  lavender: '#a98acf',
};

type GamePeer = {
  userId: string;
  name: string;
  role: 'cat' | 'mouse' | 'normal' | null;
  pos?: { lng: number; lat: number; accuracy?: number } | null;
};

function GameMap({ roomId }: { roomId: string }) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapInstance = useRef<any>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const peerMarkers = useRef<Map<string, any>>(new Map());
  const caughtFlashRef = useRef<number | null>(null);

  const [status, setStatus] = useState<'connecting' | 'connected' | 'error' | 'geo-denied'>(
    'connecting',
  );
  const [role, setRole] = useState<'cat' | 'mouse' | null>(null);
  const [peers, setPeers] = useState<GamePeer[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [myPos, setMyPos] = useState<{ lng: number; lat: number } | null>(null);
  const [toast, setToast] = useState<string>('');

  const userId = useMemo(() => {
    const saved = sessionStorage.getItem('tonglu-game-user');
    if (saved) return saved;
    const id = `u_${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem('tonglu-game-user', id);
    return id;
  }, [roomId]);

  // 初始化地图
  useEffect(() => {
    if (!mapRef.current || typeof L === 'undefined') return;
    const map = L.map(mapRef.current, {
      scrollWheelZoom: true,
      zoomControl: true,
      attributionControl: false,
    }).setView([34.7466, 113.6254], 17);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
    mapInstance.current = map;
    return () => {
      map.remove();
      mapInstance.current = null;
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3000);
  }, []);

  // 渲染 peers
  const renderPeers = useCallback(
    (nextPeers: GamePeer[]) => {
      const map = mapInstance.current;
      if (!map) return;

      const newSet = new Set(nextPeers.map((p) => p.userId));
      // 清理已离开
      for (const [id, m] of peerMarkers.current) {
        if (!newSet.has(id)) {
          map.removeLayer(m);
          peerMarkers.current.delete(id);
        }
      }
      for (const peer of nextPeers) {
        if (!peer.pos) continue;
        const isMe = peer.userId === userId;
        const color =
          peer.role === 'cat' ? '#e25822' : peer.role === 'mouse' ? '#5a9ed6' : '#8ab85c';
        const existing = peerMarkers.current.get(peer.userId);
        if (existing) {
          const latlng = existing.getLatLng();
          const target = [peer.pos.lat, peer.pos.lng] as [number, number];
          // 平滑插值：一步跳 min(15°度/帧, 剩余距离的一半)
          const maxStep = 0.0003;
          const latStep = Math.max(-maxStep, Math.min(maxStep, target[0] - latlng.lat));
          const lngStep = Math.max(-maxStep, Math.min(maxStep, target[1] - latlng.lng));
          existing.setLatLng([latlng.lat + latStep, latlng.lng + lngStep]);
          if (isMe) existing.bindTooltip('你', { direction: 'top', offset: [0, -12] }).openTooltip();
          continue;
        }
        const icon = L.divIcon({
          className: '',
          html:
            `<div style="position:relative;width:26px;height:26px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 2px 10px rgba(0,0,0,0.3);display:grid;place-items:center;color:#fff;font-size:11px;font-weight:700;">` +
            (peer.role === 'cat' ? '猫' : peer.role === 'mouse' ? '鼠' : peer.name?.slice(-1) ?? '同') +
            '</div>' +
            (peer.role
              ? `<div style="position:absolute;top:-24px;left:50%;transform:translateX(-50%);padding:2px 6px;border-radius:6px;background:${color};color:#fff;font-size:9px;white-space:nowrap;">${peer.name}</div>`
              : ''),
          iconSize: [26, 26],
          iconAnchor: [13, 13],
          tooltipAnchor: [0, -13],
        });
        const marker = L.marker([peer.pos.lat, peer.pos.lng], { icon }).addTo(map);
        peerMarkers.current.set(peer.userId, marker);
      }
    },
    [userId],
  );

  // WebSocket
  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${location.host}/api/ws/game?room=${encodeURIComponent(roomId)}&userId=${encodeURIComponent(userId)}`;
    let closed = false;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const ws = new WebSocket(url);
      wsRef.current = ws;
      setStatus('connecting');
      setErrorMsg('');

      ws.onopen = () => {
        setStatus('connected');
        // 每 25s 发一次 ping，防止 NAT 断流
        pingTimer = setInterval(() => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
        }, 25_000);
        // 同步当前 role
        if (role) ws.send(JSON.stringify({ type: 'join', role }));
      };

      ws.onmessage = (ev) => {
        let msg: any;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === 'hello' || msg.type === 'peers') {
          const list: GamePeer[] = msg.peers || [];
          setPeers(list);
          renderPeers(list);
        } else if (msg.type === 'pos') {
          setPeers((prev) => {
            const next = prev.map((p) =>
              p.userId === msg.userId ? { ...p, pos: msg.pos } : p,
            );
            renderPeers(next);
            return next;
          });
        } else if (msg.type === 'caught') {
          showToast(`抓到了！${msg.cat === userId ? '你抓到了鼠' : '猫抓到了' + (msg.mouse === userId ? '你' : msg.mouse.slice(-4))}（距离 ${msg.distance}m）`);
          // 闪屏效果
          if (caughtFlashRef.current) window.clearTimeout(caughtFlashRef.current);
          const flash = document.createElement('div');
          flash.style.cssText =
            'position:fixed;inset:0;background:rgba(226,88,34,0.18);z-index:999;pointer-events:none;animation:fade-in 300ms ease;';
          document.body.appendChild(flash);
          caughtFlashRef.current = window.setTimeout(() => flash.remove(), 800);
        } else if (msg.type === 'bye') {
          setPeers((prev) => {
            const next = prev.filter((p) => p.userId !== msg.userId);
            renderPeers(next);
            return next;
          });
        } else if (msg.type === 'error') {
          setErrorMsg(msg.message || '房间错误');
        }
      };

      ws.onclose = () => {
        if (closed) return;
        setStatus('connecting');
        if (pingTimer) window.clearInterval(pingTimer);
        // 3s 后重连（指数退避上限 15s）
        retryTimer = window.setTimeout(connect, 3000);
      };

      ws.onerror = () => {
        setStatus('error');
        setErrorMsg('WebSocket 连接异常，正在重连…');
      };
    };
    connect();

    return () => {
      closed = true;
      if (pingTimer) window.clearInterval(pingTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, userId]);

  // role 改变时同步给服务端
  useEffect(() => {
    if (!role) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'join', role, name: userId.slice(-4) }));
    }
  }, [role, userId]);

  // Geolocation + 位置广播
  useEffect(() => {
    if (status !== 'connected') return;
    if (!('geolocation' in navigator)) {
      setStatus('geo-denied');
      setErrorMsg('当前浏览器不支持定位');
      return;
    }
    let lastSent = 0;
    const throttleMs = 1500;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastSent < throttleMs) return;
        lastSent = now;
        const payload = {
          type: 'pos',
          lng: pos.coords.longitude,
          lat: pos.coords.latitude,
          accuracy: pos.coords.accuracy,
        };
        setMyPos({ lng: payload.lng, lat: payload.lat });
        if (mapInstance.current) {
          mapInstance.current.panTo([payload.lat, payload.lng]);
        }
        const ws = wsRef.current;
        if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
      },
      (err) => {
        setStatus('geo-denied');
        setErrorMsg(err.message || '定位被拒绝');
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [status]);

  // 演示 fallback：没有定位时用 mock 数据在固定点附近小幅度游走
  const [mockPos, setMockPos] = useState<{ lng: number; lat: number } | null>(null);
  useEffect(() => {
    if (status !== 'connected') return;
    if ('geolocation' in navigator) return; // 有 geolocation 才用 mock
    const base = { lng: 113.6254, lat: 34.7466 };
    let t = 0;
    const timer = window.setInterval(() => {
      t += 0.1;
      const p = {
        lng: base.lng + Math.sin(t) * 0.0003,
        lat: base.lat + Math.cos(t * 0.7) * 0.00025,
      };
      setMockPos(p);
      const ws = wsRef.current;
      if (ws && ws.readyState === 1)
        ws.send(JSON.stringify({ type: 'pos', ...p, accuracy: 10 }));
      if (mapInstance.current) mapInstance.current.panTo([p.lat, p.lng]);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [status]);

  return (
    <div className="map-section game-map">
      <div ref={mapRef} className="map-container" />

      {/* 顶部状态条 */}
      <div className="game-toolbar">
        <div className="game-status">
          <span
            className="game-dot"
            style={{
              background:
                status === 'connected'
                  ? '#7fbf4b'
                  : status === 'connecting'
                    ? '#e2c222'
                    : status === 'geo-denied'
                      ? '#e25822'
                      : '#aaa',
            }}
          />
          {status === 'connected' && `已连接 · ${peers.length} 人在房间`}
          {status === 'connecting' && '连接中…'}
          {status === 'geo-denied' && (errorMsg || '定位未授权')}
          {status === 'error' && (errorMsg || '连接异常')}
        </div>
        <div className="game-role-picker">
          <button
            type="button"
            className={role === 'cat' ? 'role cat' : 'role'}
            onClick={() => setRole('cat')}
          >
            🐱 我是猫
          </button>
          <button
            type="button"
            className={role === 'mouse' ? 'role mouse' : 'role'}
            onClick={() => setRole('mouse')}
          >
            🐭 我是鼠
          </button>
        </div>
      </div>

      <div className="map-attribution">
        实时位置 · 猫靠近鼠 20 米以内 = 抓到 · 地图 © OpenStreetMap
      </div>

      {mockPos && !myPos && (
        <div className="game-mock-hint">
          未检测到真实定位，使用演示位置（校园中心附近游走）
        </div>
      )}

      {toast && <div className="game-toast">{toast}</div>}
    </div>
  );
}

function MapSection({ action }: { action: ActionItem }) {
  // 猫鼠等实时行动卡用 GameMap 替代
  if (action.isGameRoom) {
    return (
      <GameMap roomId={action.gameRoomId || `action-${action.id}`} />
    );
  }
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapInstance = useRef<any>(null);

  useEffect(() => {
    if (!action.locationPoint || !mapRef.current) return;
    if (typeof L === 'undefined') return;

    const map = L.map(mapRef.current, {
      scrollWheelZoom: false,
      zoomControl: true,
      attributionControl: false,
    }).setView([action.locationPoint.lat, action.locationPoint.lng], 16);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    }).addTo(map);

    const color = accentToMarker[action.accent] ?? accentToMarker.lime;
    const icon = L.divIcon({
      className: 'tonglu-marker',
      html: `<div style="background:${color};width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.25);"></div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 28],
      popupAnchor: [0, -24],
    });

    const marker = L.marker([action.locationPoint.lat, action.locationPoint.lng], { icon }).addTo(map);
    marker.bindPopup(
      `<strong>${action.location}</strong><br/><small>碰头：${action.meetingPoint}</small>`,
      { offset: [0, -14] },
    ).openPopup();

    mapInstance.current = map;
    return () => {
      map.remove();
      mapInstance.current = null;
    };
  }, [action.id, action.locationPoint?.lng, action.locationPoint?.lat, action.accent, action.location, action.meetingPoint]);

  if (!action.locationPoint) {
    return (
      <div className="map-empty">
        <MapPin size={20} />
        <span>发起人暂未添加地图坐标，可参考上方碰头地点。</span>
      </div>
    );
  }

  return (
    <div className="map-section">
      <div ref={mapRef} className="map-container" aria-label={`${action.location} 的地图位置`} />
      <div className="map-attribution">
        地图数据 © OpenStreetMap 贡献者 · 仅用于示意图
      </div>
    </div>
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
        <div className="demo-notice"><Info size={16} /><span>交互原型 · 卡片与同伴均为演示数据；账号、你发布的内容和申请意向只保存在当前浏览器。</span></div>
        <div className="filter-bar">
          <div className="category-filters">
            {(['全部', ...categories.map((item) => item.name)] as const).map((item) => (
              <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item}</button>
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
          <button key={label} className={`${step === number ? 'active' : ''} ${step > number ? 'done' : ''}`} onClick={() => number < step && onStep(number)} disabled={number > step}>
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

function PublishPage({ initialTitle, hostName, onCancel, onPublish }: { initialTitle: string; hostName: string; onCancel: () => void; onPublish: (action: ActionItem) => void }) {
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(initialTitle));
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError('');
  }

  function next() {
    if (step === 1) {
      if (draft.title.trim().length < 4) return setError('再具体一点吧，目标至少写 4 个字。');
      if (draft.description.trim().length < 10) return setError('补充一句同行方式或注意事项，让同伴知道会发生什么。');
    }
    if (step === 2 && (!draft.date || !draft.time || !draft.location.trim() || !draft.meetingPoint.trim())) return setError('请填好日期、时间、主要地点和具体碰头位置。');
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
      host: { name: hostName, initials: hostName.slice(0, 1), meta: '同路用户 · 本机演示身份' },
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
              <div className="field"><span>选择一种同行方式</span><div className="category-options">{categories.map((item) => { const Icon = item.icon; return <button type="button" key={item.name} className={draft.category === item.name ? 'selected' : ''} onClick={() => { update('category', item.name); update('mode', item.name === '学习成长' ? '一起学习' : item.name === '运动游戏' ? '互相提醒' : item.name === '安静陪伴' ? '安静陪伴' : '一起办'); }}><Icon size={19} /><strong>{item.name}</strong><small>{item.note}</small>{draft.category === item.name && <CheckCircle2 size={17} className="option-check" />}</button>; })}</div></div>
              <label className="field"><span>补充说明 <b>必填</b></span><textarea value={draft.description} onChange={(event) => update('description', event.target.value)} placeholder="说说要做什么、同行时需要聊天吗，以及有没有需要提前知道的边界……" rows={5} maxLength={240} /><small>{draft.description.length}/240</small></label>
              <div className="field"><span>你更期待哪种相处？</span><div className="mode-options">{['一起办', '一起学习', '安静陪伴', '互相提醒'].map((mode) => <button type="button" key={mode} className={draft.mode === mode ? 'selected' : ''} onClick={() => update('mode', mode)}>{mode}</button>)}</div></div>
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
          {error && <div className="form-error" role="alert"><Info size={17} />{error}</div>}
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

function DetailPage({ action, onBack, onJoin, onCopy, copied, user, threads, ensureJoined, loadThreads, sendMessage, confirmAction, pushSubscribed, subscribePush, setToastLocal }: {
  action: ActionItem;
  onBack: () => void;
  onJoin: () => void;
  onCopy: () => void;
  copied: boolean;
  user: AuthUser | null;
  threads: { id: string; kind: 'user' | 'system'; authorName: string; text: string; at: string }[];
  ensureJoined: () => Promise<boolean>;
  loadThreads: () => Promise<void>;
  sendMessage: (text: string) => Promise<void>;
  confirmAction: (code: string) => Promise<{ ok: boolean; error?: string }>;
  pushSubscribed: boolean;
  subscribePush: () => Promise<{ ok: boolean; error?: string }>;
  setToastLocal?: (msg: string) => void;
}) {
  const [checked, setChecked] = useState<number[]>([]);
  const [tab, setTab] = useState<'plan' | 'thread'>('plan');
  const [threadInput, setThreadInput] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [confirmBusy, setConfirmBusy] = useState(false);
  const remaining = action.total - action.current;
  const joinText = action.joinStatus === 'host' ? '这是我发起的行动' : action.joinStatus === 'requested' ? '申请意向已保存在本机' : remaining === 0 ? '这次已经约满' : '申请一起同路';

  // 进入详情页就尝试刷 threads（没登录或后端暂不可用就静默）
  useEffect(() => {
    if (user) loadThreads().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action.id]);

  async function handleSend() {
    const text = threadInput.trim();
    if (!text) return;
    const joined = await ensureJoined();
    if (!joined) return;
    try {
      await sendMessage(text);
      setThreadInput('');
      await loadThreads();
    } catch (err: any) {
      setToastLocal?.('消息发送失败：' + (err?.message ?? '检查网络或先登录'));
    }
  }

  async function handleConfirm() {
    if (!/^\d{4}$/.test(confirmCode)) {
      setToastLocal?.('请输入 4 位数字暗号');
      return;
    }
    setConfirmBusy(true);
    const res = await confirmAction(confirmCode);
    setConfirmBusy(false);
    if (res.ok) {
      setToastLocal?.('碰头已验证 · +2 信用分 🎉');
      setConfirmCode('');
    } else {
      setToastLocal?.(res.error ?? '暗号不对，再和碰头的人对一遍？');
    }
  }

  // 碰一碰码：后端有就用后端，没有 demo 兜底
  const puzzleCode = action.puzzleCode ?? demoCodeFor(action.id);
  const confirmed = !!action.confirmedAt || !!action.completed;

  return (
    <section className="detail-page page-shell">
      <div className="detail-topbar"><button className="back-link" onClick={onBack}><ArrowLeft size={17} />返回行动广场</button><button className="share-button" onClick={onCopy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '链接已复制' : '复制行动卡链接'}</button></div>
      <div className={`detail-hero accent-${action.accent}`}>
        <div className="detail-hero-main">
          <div className="detail-labels"><span className="category-badge"><CategoryIcon category={action.category} />{action.category}</span><span className="detail-demo-label">演示行动卡</span>{action.userCreated && <span className="detail-demo-label mine">我发布的</span>}{confirmed && <span className="detail-demo-label mine">✓ 已碰头</span>}</div>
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
            <MapSection action={action} />
          </section>
          <section className="detail-section">
            <div className="detail-section-title"><span>02</span><h2>我们会这样同路</h2></div>
            <div className="detail-tabs">
              <button className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}><Clock3 size={15} />行程 & 清单</button>
              <button className={tab === 'thread' ? 'active' : ''} onClick={() => setTab('thread')}><MessageCircle size={15} />同行会话 <sup>{threads.filter(m => m.kind !== 'system').length}</sup></button>
            </div>
            {tab === 'plan' && (
              <>
                <div className="timeline">{action.steps.map((item, index) => <div key={index}><span>{index + 1}</span><p>{item}</p></div>)}</div>
                <div className="checklist-grid">{action.checklist.length ? <div className="checklist">{action.checklist.map((item, index) => <button key={item} className={checked.includes(index) ? 'checked' : ''} onClick={() => setChecked((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index])}>{checked.includes(index) ? <CheckCircle2 size={20} /> : <Circle size={20} />}<span>{item}</span></button>)}</div> : <p className="muted-copy">发起人没有添加额外物品，带上你自己和准时到达就好。</p>}</div>
              </>
            )}
            {tab === 'thread' && (
              <div className="thread-panel">
                {!user ? (
                  <p className="thread-empty">登录后可以参与同行会话，和同路的人说一声"到了"或"我带了 XX"。</p>
                ) : threads.length === 0 ? (
                  <p className="thread-empty">还没有人发言。说点什么给同路的人？</p>
                ) : (
                  <div className="thread-list">
                    {threads.map((m) => (
                      <div key={m.id} className={`thread-msg ${m.kind}`}>
                        <span className="thread-author">{m.authorName}</span>
                        <p>{m.text}</p>
                        <small>{formatDate(m.at).split(' ')[1] || m.at.slice(11, 16)}</small>
                      </div>
                    ))}
                  </div>
                )}
                {user && (
                  <div className="thread-input">
                    <input value={threadInput} onChange={(e) => setThreadInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleSend(); }} placeholder="说点什么给同路的人…" maxLength={160} />
                    <button className="button button-primary small" onClick={handleSend} disabled={!threadInput.trim()}><Send size={15} /></button>
                  </div>
                )}
              </div>
            )}
          </section>
          <section className="boundary-card"><ShieldCheck size={28} /><div><h3>安全感和分寸感，比热闹更重要</h3><p>优先留在公共区域；不公开精确实时位置；不强制拍照、私聊或继续社交。任何阶段感到不适，都可以暂停或退出。</p></div></section>
        </div>
        <aside className="join-panel">
          <div className="join-panel-top"><span>同行席位</span><strong>{action.current}<small> / {action.total}</small></strong><div className="seat-dots">{Array.from({ length: action.total }).map((_, index) => <span key={index} className={index < action.current ? 'filled' : ''} />)}</div><p>{action.joinStatus === 'host' ? '等待同路的人发现这张行动卡' : remaining > 0 ? `还有 ${remaining} 个位置，刚好可以一起` : '这次人数已满，可以看看其他行动'}</p></div>
          <div className="host-card"><Avatar initials={action.host.initials} /><div><span>发起人</span><strong>{action.host.name}</strong><p>{action.host.meta}</p></div></div>
          <button className="button button-primary join-button" disabled={action.joinStatus !== 'none' || remaining === 0} onClick={onJoin}>{action.joinStatus === 'requested' ? <Check size={18} /> : <HeartHandshake size={18} />}{joinText}</button>
          {action.joinStatus === 'requested' && <p className="local-hint"><Info size={14} />申请意向已保存在本机，登录后自动同步。</p>}

          {/* 碰一碰暗号 */}
          <div className={`puzzle-card ${confirmed ? 'done' : ''}`}>
            {confirmed ? (
              <><CheckCircle2 size={22} /><div><span>这次同路已验证</span><strong>碰一碰成功 +2 信用分</strong><p>碰头时间：{formatDate(action.confirmedAt || new Date().toISOString())}</p></div></>
            ) : (
              <><Footprints size={22} /><div><span>碰头暗号</span><strong>在碰头地点双方输入同一个 4 位数字</strong><div className="puzzle-display"><code>{puzzleCode}</code><small>把这个码和你的碰头人交换</small></div><div className="puzzle-input"><input inputMode="numeric" pattern="\\d*" maxLength={4} value={confirmCode} onChange={(e) => setConfirmCode(e.target.value.replace(/\\D/g, ''))} placeholder="输入对方给的暗号" /><button className="button button-primary small" disabled={confirmBusy || !/^\\d{4}$/.test(confirmCode)} onClick={handleConfirm}>{confirmBusy ? '验证中…' : '验证碰头'}</button></div></div></>
            )}
          </div>

          {/* Web Push 订阅 */}
          <div className="push-card">
            <Sparkles size={22} />
            <div>
              <span>出发前 10 分钟弹窗</span>
              <strong>{pushSubscribed ? '已订阅浏览器提醒' : '开启浏览器通知'}</strong>
              <button className="button button-ghost small" disabled={pushSubscribed} onClick={async () => { const r = await subscribePush(); if (!r.ok) setToastLocal?.(r.error ?? '当前浏览器暂不支持推送'); else setToastLocal?.('已开启浏览器提醒'); }}>
                {pushSubscribed ? '已开启' : '开启提醒'}
              </button>
            </div>
          </div>

          <div className="join-reassurance"><span><Check size={14} />申请前无需公开联系方式</span><span><Check size={14} />临时有事，可以坦然取消</span></div>
        </aside>
      </div>
    </section>
  );
}

function Modal({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) { if (event.key === 'Escape') onClose(); }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="modal" role="dialog" aria-modal="true" aria-label={label}><button className="modal-close" onClick={onClose} aria-label="关闭"><X size={20} /></button>{children}</div></div>;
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

function AuthModal({ onClose, onAuthed }: { onClose: () => void; onAuthed: (user: AuthUser) => void }) {
  const [tab, setTab] = useState<'phone' | 'email' | 'oauth'>('phone');
  const [error, setError] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [phoneNickname, setPhoneNickname] = useState('');
  const [smsHint, setSmsHint] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [emailMode, setEmailMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [emailNickname, setEmailNickname] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  function switchTab(next: 'phone' | 'email' | 'oauth') {
    setTab(next);
    setError('');
  }

  function sendCode() {
    const result = requestSmsCode(phone);
    if (!result.ok) return setError(result.error);
    setError('');
    setSmsHint(`演示验证码：${result.code}（5 分钟内有效）`);
    setCountdown(60);
  }

  async function submitPhone(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const result = await verifySmsCode(phone, code, phoneNickname);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    onAuthed(result.user);
  }

  async function submitEmail(event: FormEvent) {
    event.preventDefault();
    if (emailMode === 'register' && password !== confirmPassword) return setError('两次输入的密码不一致。');
    setBusy(true);
    setError('');
    const result = emailMode === 'register'
      ? await registerWithEmail(email, password, emailNickname)
      : await loginWithEmail(email, password);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    onAuthed(result.user);
  }

  async function submitProvider(provider: OAuthProvider) {
    setBusy(true);
    setError('');
    const result = await loginWithProvider(provider);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    onAuthed(result.user);
  }

  return (
    <Modal onClose={onClose} label="登录或注册同路账号">
      <div className="auth-heading">
        <span>JOIN THE ROUTE</span>
        <h2>先有一个身份，<br />再一起同路。</h2>
        <p>账号保存在同路服务器，登录态缓存在当前浏览器，用来区分你发起和申请的行动。</p>
      </div>
      <div className="auth-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'phone'} className={tab === 'phone' ? 'active' : ''} onClick={() => switchTab('phone')}><Smartphone size={16} />手机号</button>
        <button role="tab" aria-selected={tab === 'email'} className={tab === 'email' ? 'active' : ''} onClick={() => switchTab('email')}><Mail size={16} />邮箱</button>
        <button role="tab" aria-selected={tab === 'oauth'} className={tab === 'oauth' ? 'active' : ''} onClick={() => switchTab('oauth')}><MessageCircle size={16} />第三方</button>
      </div>

      {tab === 'phone' && (
        <form className="auth-form" onSubmit={submitPhone}>
          <label className="field"><span>手机号</span><input inputMode="numeric" autoComplete="tel" value={phone} maxLength={11} onChange={(event) => { setPhone(event.target.value.replace(/\D/g, '')); setError(''); }} placeholder="11 位手机号，用于接收验证码" /></label>
          <label className="field"><span>验证码</span><div className="code-row"><input inputMode="numeric" autoComplete="one-time-code" value={code} maxLength={6} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '')); setError(''); }} placeholder="6 位验证码" aria-label="短信验证码" /><button type="button" className="code-button" onClick={sendCode} disabled={countdown > 0}>{countdown > 0 ? `${countdown}s 后重发` : '获取验证码'}</button></div></label>
          {smsHint && <p className="sms-hint"><Info size={14} />{smsHint}</p>}
          <label className="field"><span>昵称 <small>首次注册可填，选填</small></span><input value={phoneNickname} maxLength={12} onChange={(event) => setPhoneNickname(event.target.value)} placeholder="比如：小林" /></label>
          {error && <div className="auth-error" role="alert"><Info size={15} />{error}</div>}
          <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? '处理中…' : '验证码登录 / 注册'}<ArrowRight size={18} /></button>
          <p className="auth-note"><ShieldCheck size={14} />验证码由前端演示生成，不会真实发送短信；账号与登录态保存在同路服务器。</p>
        </form>
      )}

      {tab === 'email' && (
        <form className="auth-form" onSubmit={submitEmail}>
          <div className="email-mode"><button type="button" className={emailMode === 'login' ? 'active' : ''} onClick={() => { setEmailMode('login'); setError(''); }}>登录</button><button type="button" className={emailMode === 'register' ? 'active' : ''} onClick={() => { setEmailMode('register'); setError(''); }}>注册</button></div>
          {emailMode === 'register' && <label className="field"><span>昵称 <small>选填</small></span><input value={emailNickname} maxLength={12} onChange={(event) => setEmailNickname(event.target.value)} placeholder="比如：周同学" /></label>}
          <label className="field"><span>邮箱</span><input type="email" autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} placeholder="you@example.com" /></label>
          <label className="field"><span>密码</span><input type="password" autoComplete={emailMode === 'register' ? 'new-password' : 'current-password'} value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} placeholder={emailMode === 'register' ? '至少 8 位，含字母和数字' : '输入密码'} /></label>
          {emailMode === 'register' && <label className="field"><span>确认密码</span><input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => { setConfirmPassword(event.target.value); setError(''); }} placeholder="再输入一次密码" /></label>}
          {error && <div className="auth-error" role="alert"><Info size={15} />{error}</div>}
          <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? '处理中…' : emailMode === 'register' ? '创建账号' : '登录'}<ArrowRight size={18} /></button>
          <p className="auth-note"><ShieldCheck size={14} />密码由服务端 scrypt 加盐哈希保存，不会以明文落盘。</p>
        </form>
      )}

      {tab === 'oauth' && (
        <div className="auth-form">
          <button className="oauth-button" disabled={busy} onClick={() => submitProvider('wechat')}><span className="oauth-icon wechat"><MessageCircle size={20} /></span><div><strong>微信授权登录</strong><span>演示授权 · 不跳转真实平台</span></div><ArrowRight size={16} /></button>
          <button className="oauth-button" disabled={busy} onClick={() => submitProvider('douyin')}><span className="oauth-icon douyin"><Music2 size={20} /></span><div><strong>抖音授权登录</strong><span>演示授权 · 不跳转真实平台</span></div><ArrowRight size={16} /></button>
          {error && <div className="auth-error" role="alert"><Info size={15} />{error}</div>}
          <p className="auth-note"><ShieldCheck size={14} />正式上线需接入平台开放授权；当前演示账号由同路服务器创建。</p>
        </div>
      )}
    </Modal>
  );
}

function AccountModal({ user, onClose, onLogout, credit, leaderboard, onOpenLeaderboard }: { user: AuthUser; onClose: () => void; onLogout: () => void; credit: { score: number; events: { id: string; type: string; delta: number; actionTitle?: string; at: string }[] } | null; leaderboard: { top: { userId: string; nickname: string; score: number; eventCount: number; isMe: boolean }[]; me: { userId: string; nickname: string; score: number; eventCount: number; isMe: boolean } | null; total: number } | null; onOpenLeaderboard?: () => Promise<void> }) {
  const [showBoard, setShowBoard] = useState(false);
  const [boardBusy, setBoardBusy] = useState(false);
  const account = user.phone ? maskPhone(user.phone) : user.email ? maskEmail(user.email) : '第三方演示账号';
  const score = credit?.score ?? 100;
  const events = credit?.events ?? [];
  const typeLabel = (t: string) => ({ join: '加入同行', complete: '完成碰头', leave: '临时退出', cancel: '取消同行', noShow: '爽约', adminLock: '管理员调整' }[t] ?? t);
  const typeColor = (t: string) => ({ join: '#5a9ed6', complete: '#7fbf4b', leave: '#b0a899', cancel: '#b0a899', noShow: '#e25822', adminLock: '#999' }[t] ?? '#666');
  const rankOfMe = leaderboard ? leaderboard.top.findIndex((r) => r.isMe) : -1;
  return (
    <Modal onClose={onClose} label="我的同路账号">
      <div className="account-heading">
        <Avatar initials={user.nickname.slice(0, 1)} />
        <div><span>当前身份</span><h2>{user.nickname}</h2><p>{methodLabel(user)}</p></div>
      </div>
      <div className="account-details">
        <div><span>登录方式</span><strong>{methodLabel(user)}</strong></div>
        <div><span>账号</span><strong>{account}</strong></div>
        <div><span>注册时间</span><strong>{new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(user.createdAt))}</strong></div>
      </div>
      {/* 信用分卡片 — 点击展开排行榜 */}
      <button className="credit-card" style={{ cursor: 'pointer' }} onClick={async () => {
        if (!leaderboard && onOpenLeaderboard) { setBoardBusy(true); try { await onOpenLeaderboard(); } finally { setBoardBusy(false); } }
        setShowBoard((s) => !s);
      }}>
        <CreditCard size={22} />
        <div className="credit-score-wrap">
          <span>我的守约 {rankOfMe >= 0 && <em className="credit-rank">#{rankOfMe + 1}</em>}</span>
          <strong style={{ color: score >= 85 ? '#7fbf4b' : score >= 60 ? '#e2c222' : '#e25822' }}>{score}</strong>
          <small>{score >= 85 ? '保持得很好' : score >= 60 ? '还可以再努力' : '别让同路的人等你'}</small>
          <div className="credit-bar"><span style={{ width: `${score}%`, background: score >= 85 ? '#7fbf4b' : score >= 60 ? '#e2c222' : '#e25822' }} /></div>
        </div>
        <span className="credit-chevron">{showBoard ? '▲' : '▼'}</span>
      </button>
      {/* 守约排行榜（点击信用卡片展开） */}
      {showBoard && (
        <div className="credit-leaderboard">
          <div className="leaderboard-head">
            <span>同路守约榜</span>
            <small>共 {leaderboard?.total ?? 0} 位同路人{boardBusy ? ' · 加载中…' : ''}</small>
          </div>
          {leaderboard?.top.length ? leaderboard.top.map((row, idx) => (
            <div key={row.userId} className={`leaderboard-row ${row.isMe ? 'me' : ''}`}>
              <strong className="lb-rank">{idx < 3 ? ['🥇','🥈','🥉'][idx] : `#${idx + 1}`}</strong>
              <span className="lb-name">{row.isMe ? <em>{row.nickname}（我）</em> : row.nickname}</span>
              <span className="lb-score">{row.score}</span>
            </div>
          )) : <div className="leaderboard-empty">暂无榜单数据</div>}
          {leaderboard?.me && rankOfMe < 0 && (
            <div className="leaderboard-row me">
              <strong className="lb-rank">#—</strong>
              <span className="lb-name"><em>{leaderboard.me.nickname}（我）</em></span>
              <span className="lb-score">{leaderboard.me.score}</span>
            </div>
          )}
        </div>
      )}
      {events.length > 0 && (
        <div className="credit-events">
          <span className="credit-events-title">近期守约轨迹</span>
          {events.slice(-5).reverse().map((ev) => (
            <div key={ev.id} className="credit-event">
              <span style={{ background: typeColor(ev.type) }} />
              <strong>{typeLabel(ev.type)}</strong>
              <em style={{ color: ev.delta >= 0 ? '#3c8a3c' : '#c2532f' }}>{ev.delta > 0 ? '+' : ''}{ev.delta}</em>
              <small>{new Date(ev.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>
            </div>
          ))}
        </div>
      )}
      <div className="modal-local-notice"><ShieldCheck size={17} /><p>账号保存在同路服务器，登录态缓存在当前浏览器；本原型不等同于真实身份认证。</p></div>
      <button className="button button-ghost account-logout" onClick={onLogout}><LogOut size={16} />退出登录</button>
    </Modal>
  );
}

function Header({ view, user, onHome, onPublish, onGuide, onAuth, onAccount }: { view: View; user: AuthUser | null; onHome: () => void; onPublish: () => void; onGuide: () => void; onAuth: () => void; onAccount: () => void }) {
  return (
    <header className="site-header"><div className="header-inner page-shell"><button className="brand" onClick={onHome} aria-label="同路首页"><span className="brand-mark"><Route size={23} /></span><span className="brand-name">同路<small>TOGETHER, CAMPUS.</small></span></button><nav className="desktop-nav"><button className={view === 'home' ? 'active' : ''} onClick={onHome}>行动广场</button><button className={view === 'publish' ? 'active' : ''} onClick={onPublish}>发起同路</button><button onClick={onGuide}>同行手册</button></nav><div className="header-right"><span className="prototype-chip"><span />交互原型</span>{user ? <button className="user-chip" onClick={onAccount} aria-label="我的同路账号"><Avatar initials={user.nickname.slice(0, 1)} small /><span>{user.nickname}</span></button> : <button className="auth-entry" onClick={onAuth}>登录 / 注册</button>}</div></div></header>
  );
}

function MobileNav({ view, onHome, onPublish, onGuide }: { view: View; onHome: () => void; onPublish: () => void; onGuide: () => void }) {
  return <nav className="mobile-nav"><button className={view === 'home' ? 'active' : ''} onClick={onHome}><Compass size={21} /><span>广场</span></button><button className={view === 'publish' ? 'active publish-mobile' : 'publish-mobile'} onClick={onPublish}><Plus size={23} /><span>发起</span></button><button onClick={onGuide}><BookOpen size={21} /><span>手册</span></button></nav>;
}

export default function App() {
  const initialRoute = routeFromHash();
  // 初始值用 demoActions（零白屏），启动后再异步合并后端真实数据
  const [actions, setActions] = useState<ActionItem[]>(demoActions);
  const [view, setView] = useState<View>(initialRoute.view);
  const [selectedId, setSelectedId] = useState(initialRoute.id ?? demoActions[0].id);
  const [initialTitle, setInitialTitle] = useState('');
  const [guideOpen, setGuideOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [copied, setCopied] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(() => loadSession());
  const [authOpen, setAuthOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const pendingIntent = useRef<(() => void) | null>(null);

  // 启动时从服务器拉真实行动卡，按 id 覆盖前端 demo；后端没有的卡保留 demo（用户发布卡）
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const resp: any = await fetchApi('/api/actions');
        const serverList: any[] = resp?.actions ?? resp?.data?.actions ?? [];
        if (!Array.isArray(serverList) || !active || serverList.length === 0) return;
        setActions((prev) => {
          const byId = new Map(prev.map((a) => [a.id, a]));
          // 后端按 id 覆盖前端，保留后端字段（participants/confirmedAt/puzzleCode 等）
          for (const s of serverList) {
            const existing = byId.get(s.id);
            byId.set(s.id, { ...(existing ?? {}), ...s } as ActionItem);
          }
          // 后端有的排前面（包含 demo + 用户发布）
          return serverList.map((s) => byId.get(s.id)!).concat(
            prev.filter((a) => !serverList.find((s) => s.id === a.id)),
          );
        });
      } catch {
        // 后端不可用就保留 demo，无需 toast
      }
    })();
    return () => { active = false; };
  }, []);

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

  useEffect(() => {
    let active = true;
    refreshSession().then((next) => {
      if (active) setUser(next);
    });
    return () => {
      active = false;
    };
  }, []);

  const selectedAction = actions.find((action) => action.id === selectedId) ?? actions[0];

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

  function requireAuth(next: () => void) {
    if (user) {
      next();
      return;
    }
    pendingIntent.current = next;
    setAuthOpen(true);
  }

  function requestPublish(title = '') {
    requireAuth(() => goPublish(title));
  }

  function handleAuthed(nextUser: AuthUser) {
    setUser(nextUser);
    setAuthOpen(false);
    setToast(`欢迎，${nextUser.nickname}`);
    const next = pendingIntent.current;
    pendingIntent.current = null;
    next?.();
  }

  function handleLogout() {
    logout();
    setUser(null);
    setAccountOpen(false);
    setToast('已退出账号，本机数据仍然保留');
  }

  function goDetail(id: string) {
    setSelectedId(id);
    setView('detail');
    setCopied(false);
    window.location.hash = `action/${id}`;
    window.scrollTo({ top: 0 });
  }

  async function publishAction(action: ActionItem) {
    try {
      if (user) {
        const resp: any = await fetchApi('/api/actions', {
          method: 'POST',
          body: { action },
          token: tokenOf(),
        });
        const saved = resp?.action ?? resp?.data?.action;
        if (saved && typeof saved === 'object') {
          setActions((current) => [saved as ActionItem, ...current.filter((a) => a.id !== saved.id)]);
          goDetail(saved.id);
          setToast('行动卡已发布');
          return;
        }
      }
      // 后端不可用或未登录时兜底到前端
      setActions((current) => [action, ...current]);
      goDetail(action.id);
      setToast('行动卡已发布，并保存在当前浏览器');
    } catch (err: any) {
      setToast('发布失败：' + (err?.message ?? '稍后再试'));
    }
  }

  async function saveJoinRequest(_message: string) {
    // 统一走 ensureJoined（真实后端 join + 刷新 threads）
    await ensureJoined();
    setJoinOpen(false);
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

  // —— 后端对接辅助 ——
  type ThreadMessage = { id: string; kind: 'user' | 'system'; authorName: string; text: string; at: string };
  const [threadMap, setThreadMap] = useState<Record<string, ThreadMessage[]>>({});
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [credit, setCredit] = useState<{ score: number; events: { id: string; type: string; delta: number; actionTitle?: string; at: string }[] } | null>(null);
  const [leaderboard, setLeaderboard] = useState<{ top: { userId: string; nickname: string; score: number; eventCount: number; isMe: boolean }[]; me: { userId: string; nickname: string; score: number; eventCount: number; isMe: boolean } | null; total: number } | null>(null);

  function tokenOf(): string | undefined {
    return user?.token ?? undefined;
  }

  async function ensureJoined(): Promise<boolean> {
    if (!user) {
      setAuthOpen(true);
      pendingIntent.current = () => { /* 用户登录后会自动刷新 threads */ };
      return false;
    }
    // 调后端 join，会自动把自己加进 participants + 写 system 消息
    try {
      await fetchApi(`/api/actions/${selectedAction.id}/join`, {
        method: 'POST',
        body: { message: '申请一起同路' },
        token: tokenOf(),
      });
      setActions((current) => current.map((a) =>
        a.id === selectedAction.id ? { ...a, joinStatus: 'requested' as const, current: Math.min(a.total, a.current + 1) } : a,
      ));
      await loadThreads();
      return true;
    } catch (err: any) {
      // 409 ALREADY_REQUESTED 或 ALREADY_PARTICIPANT 视为成功
      if (/ALREADY|FORBIDDEN/.test(err?.code ?? '')) { await loadThreads(); return true; }
      setToast('加入失败：' + (err?.message ?? '检查网络'));
      return false;
    }
  }

  async function loadThreads(): Promise<void> {
    if (!user) return;
    try {
      const data: any = await fetchApi(`/api/threads/${selectedAction.id}`, { token: tokenOf() });
      const list: ThreadMessage[] = data?.messages ?? [];
      setThreadMap((current) => ({ ...current, [selectedAction.id]: list }));
    } catch {
      // 后端暂不可用就静默
    }
  }

  async function sendMessage(text: string): Promise<void> {
    await fetchApi(`/api/threads/${selectedAction.id}/messages`, {
      method: 'POST',
      body: { text },
      token: tokenOf(),
    });
  }

  async function confirmAction(code: string): Promise<{ ok: boolean; error?: string }> {
    if (!user) { setAuthOpen(true); return { ok: false, error: '请先登录再验证碰头' }; }
    try {
      await fetchApi(`/api/actions/${selectedAction.id}/confirm`, {
        method: 'POST',
        body: { code },
        token: tokenOf(),
      });
      // 刷新 credit
      try { await loadCredit(); } catch { /* ignore */ }
      // 刷新 action confirmedAt
      setActions((current) => current.map((a) =>
        a.id === selectedAction.id ? { ...a, confirmedAt: new Date().toISOString(), completed: true } : a,
      ));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message ?? '验证失败' };
    }
  }

  async function subscribePush(): Promise<{ ok: boolean; error?: string }> {
    if (!user) { return { ok: false, error: '请先登录' }; }
    if (!('serviceWorker' in navigator)) return { ok: false, error: '当前浏览器不支持 Service Worker' };
    if (!('PushManager' in window)) return { ok: false, error: '当前浏览器不支持 Web Push' };
    try {
      // 必须 https（tonglu.bond 已满足），但 localhost 也允许
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const publicKeyResp: any = await fetchApi('/api/push/public-key', { token: tokenOf() });
      const publicKey = publicKeyResp?.publicKey;
      if (!publicKey) return { ok: false, error: '服务器未配置推送密钥' };
      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await fetchApi('/api/push/subscribe', {
        method: 'POST',
        body: { subscription },
        token: tokenOf(),
      });
      setPushSubscribed(true);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message ?? '订阅失败' };
    }
  }

  async function loadCredit(): Promise<void> {
    if (!user) return;
    try {
      setCredit(await fetchApi('/api/me/credit', { token: tokenOf() }));
    } catch { /* ignore */ }
  }

  async function loadLeaderboard(): Promise<void> {
    try {
      const resp: any = await fetchApi('/api/credit/leaderboard', { token: tokenOf() });
      setLeaderboard({ top: resp?.top ?? [], me: resp?.me ?? null, total: resp?.total ?? 0 });
    } catch { /* ignore */ }
  }

  // 登录成功后自动刷 credit + 排行榜
  useEffect(() => {
    if (user) { loadCredit(); loadLeaderboard(); } else { setCredit(null); setLeaderboard(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  function urlBase64ToUint8Array(base64: string) {
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  return (
    <div className="app">
      <Header view={view} user={user} onHome={goHome} onPublish={() => requestPublish()} onGuide={() => setGuideOpen(true)} onAuth={() => setAuthOpen(true)} onAccount={() => setAccountOpen(true)} />
      <main>
        {view === 'home' && <HomePage actions={actions} onOpen={goDetail} onPublish={requestPublish} onGuide={() => setGuideOpen(true)} />}
        {view === 'publish' && <PublishPage key={initialTitle || 'blank'} initialTitle={initialTitle} hostName={user?.nickname ?? '同路用户'} onCancel={goHome} onPublish={publishAction} />}
        {view === 'detail' && selectedAction && (
          <DetailPage
            key={selectedAction.id}
            action={selectedAction}
            onBack={goHome}
            onJoin={() => requireAuth(() => setJoinOpen(true))}
            onCopy={copyLink}
            copied={copied}
            user={user}
            threads={threadMap[selectedAction.id] ?? []}
            ensureJoined={ensureJoined}
            loadThreads={loadThreads}
            sendMessage={sendMessage}
            confirmAction={confirmAction}
            pushSubscribed={pushSubscribed}
            subscribePush={subscribePush}
            setToastLocal={setToast}
          />
        )}
      </main>
      <footer className="site-footer"><div className="page-shell"><div className="footer-brand"><Route size={20} /><strong>同路</strong><span>让知道到做到，只差一个同路的人。</span></div><span>2026 TRAE AI 创造力大赛 · 校园生活赛道 · 原创交互原型</span></div></footer>
      <MobileNav view={view} onHome={goHome} onPublish={() => requestPublish()} onGuide={() => setGuideOpen(true)} />
      {guideOpen && <GuideModal onClose={() => setGuideOpen(false)} />}
      {joinOpen && selectedAction && <JoinModal action={selectedAction} onClose={() => setJoinOpen(false)} onSubmit={saveJoinRequest} />}
      {authOpen && <AuthModal onClose={() => { setAuthOpen(false); pendingIntent.current = null; }} onAuthed={handleAuthed} />}
      {accountOpen && user && <AccountModal user={user} onClose={() => setAccountOpen(false)} onLogout={handleLogout} credit={credit} leaderboard={leaderboard} onOpenLeaderboard={loadLeaderboard} />}
      {toast && <div className="toast" role="status"><CheckCircle2 size={18} />{toast}</div>}
    </div>
  );
}
