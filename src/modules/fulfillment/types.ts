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

export type CreditEventType = 'complete' | 'no-show' | 'late-cancel' | 'on-time';

export type CreditEvent = {
  id: string;
  actionId: string;
  type: CreditEventType;
  delta: number;
  at: string;
};

export type SchedulePatch = {
  date: string;
  time: string;
  at: string;
  reason?: string;
};
