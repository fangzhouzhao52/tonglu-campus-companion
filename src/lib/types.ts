import type { LucideIcon } from 'lucide-react';
import type { MapPoint } from '../Amap';

export type Category = '办事同行' | '学习成长' | '运动游戏' | '安静陪伴' | '兼职协作';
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

/** 完成回执：所有「完成 / 到场」记录的唯一事实源。 */
export type ReceiptOutcome = 'done' | 'partial' | 'missed';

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
  receipt?: Receipt;
  cancelledAt?: string;
  userCreated?: boolean;
  job?: JobDetails;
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
  /** 参与信用门槛；undefined 表示不限。 */
  minCredit?: number;
};
