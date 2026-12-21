// 履约闭环的结构化子集：App 的 ActionItem 可直接传入。
export type FulfillAction = {
  id: string;
  title: string;
  date: string;
  time: string;
  location: string;
  joinStatus?: string;
  completed?: boolean;
  completedAt?: string;
};

export type MessageKind = 'system' | 'me';

export type ThreadMessage = {
  id: string;
  actionId: string;
  kind: MessageKind;
  text: string;
  at: string;
};

export type CreditRole = 'host' | 'guest' | 'system';
export type CreditEventType =
  | 'complete'
  | 'no-show'
  | 'late-cancel'
  | 'on-time'
  | 'streak-repair'
  | 'errand-delivery'
  | 'errand-payment'
  | 'host-cancel'
  | 'report-verified'
  | 'false-report';

export type CreditEvent = {
  id: string;
  actionId: string;
  type: CreditEventType;
  delta: number;
  /** 旧字段：保留用于兼容已保存的事件，新事件与 createdAt 相同。 */
  at: string;
  createdAt: string;
  role: CreditRole;
  /** 同一对搭档的另一次计分去重与频次限制使用。 */
  counterpartId?: string;
  receiptId?: string;
  /** 申诉成立后撤销扣分的时间；计分自动排除，留档不删除。 */
  reversedAt?: string;
  reversalReason?: string;
};

export type SchedulePatch = {
  date: string;
  time: string;
  at: string;
  reason?: string;
};
