import type { LucideIcon } from 'lucide-react';
import type { MapPoint } from '../Amap';

export type Category = '办事同行' | '学习成长' | '运动游戏' | '安静陪伴' | '兼职协作' | '跑腿互助';
export type View = 'home' | 'publish' | 'detail' | 'me' | 'events' | 'event' | 'inbox' | 'trust' | 'about';
export type JoinStatus = 'none' | 'requested' | 'host';
export type Accent = 'lime' | 'peach' | 'blue' | 'lavender';
export type EventMode = 'trail' | 'chase';

export type EventRun = {
  mode: EventMode;
  checks: number[];
  started: boolean;
  startedAt: string | null;
  paused: boolean;
  done: number[];
  closeoutConfirmed: boolean;
  finished: boolean;
};

export type EventTemplate = {
  id: string;
  name: string;
  english: string;
  tagline: string;
  description: string;
  duration: string;
  scale: string;
  intensity: string;
  modeLabel: string;
  accent: Accent;
  icon: LucideIcon;
  flagship?: boolean;
  scenarios: string[];
  highlights: string[];
  actionDraft: {
    category: Category;
    mode: string;
    total: number;
    checklist: string[];
    steps: string[];
  };
};

export type PublishInput = string | EventTemplate;

export type JobDetails = {
  organization: string;
  compensation: string;
  settlement: string;
};

/** 跑腿互助的送达信息：dropName 为送达点文字描述，drop 为高德选点（未选点时可缺省），reward 为报酬说明（仅文字展示）。 */
export type ErrandDelivery = {
  dropName: string;
  drop?: MapPoint;
  reward: string;
};

/** 完成回执：所有「完成 / 到场」记录的唯一事实源。 */
export type ReceiptOutcome = 'done' | 'partial' | 'missed';

/** 云端报名记录：受限档（信用 40–59）报名带 needsConfirm，需发起人人工确认后才能成行。 */
export type Participant = {
  userId: string;
  username: string;
  /** ISO 报名时间 */
  at: string;
  note?: string;
  needsConfirm?: boolean;
  /** 发起人确认时间；未确认时缺省。 */
  confirmedAt?: string;
};

export type Receipt = {
  id: string;
  outcome: ReceiptOutcome;
  /** 实际到场人数，含发起人 */
  attendees: number;
  /** 一句话记录，最多 40 字 */
  note: string;
  /** 出发前清单中被勾选的序号 */
  checklist: number[];
  /** ISO 时间 */
  createdAt: string;
  role: 'host' | 'guest';
  source: 'meet' | 'manual' | 'legacy';
  /** 云端回执归属，用于识别同一搭档；本机旧回执可以没有。 */
  userId?: string;
};

export type ActionItem = {
  id: string;
  title: string;
  description: string;
  category: Category;
  date: string;
  time: string;
  location: string;
  locationPoint?: MapPoint;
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
  /** @deprecated 由 receipt.outcome 派生，保留用于旧数据兼容 */
  completed?: boolean;
  completedAt?: string;
  /** @deprecated 由 receipt.note 派生 */
  report?: string;
  /** 双方确认后用于展示战报的主回执；旧版单方回执也保留在这里。 */
  receipt?: Receipt;
  /** 发起人与各参与者分别提交的回执；单方提交不会触发完成加分。 */
  receipts?: Receipt[];
  /** 云端报名名单；本机自建卡没有该字段。受限档报名带 needsConfirm 待发起人确认。 */
  participants?: Participant[];
  cancelledAt?: string;
  userCreated?: boolean;
  job?: JobDetails;
  /** 跑腿互助卡专有：送达点与报酬说明。 */
  delivery?: ErrandDelivery;
  /** 发起人设置的参与信用门槛；不设置表示不限。 */
  minCredit?: number;
};

export type Draft = {
  title: string;
  description: string;
  category: Category;
  mode: string;
  date: string;
  time: string;
  location: string;
  locationPoint: MapPoint | null;
  meetingPoint: string;
  total: number;
  checklist: string;
  steps: string[];
  organization: string;
  compensation: string;
  settlement: string;
  jobSafetyConfirmed: boolean;
  /** 跑腿互助：送达点（文字 + 高德选点）与报酬说明。 */
  dropLocation: string;
  dropPoint: MapPoint | null;
  reward: string;
  /** 参与信用门槛；undefined 表示不限。 */
  minCredit?: number;
};
