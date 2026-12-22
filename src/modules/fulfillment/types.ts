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

// 角色与事件类型直接取自共享规则模块，前后端不可能各写一份枚举。
import type { SharedEventType, SharedRole } from '../../../server/credit-rules.js';

export type CreditRole = SharedRole;
export type CreditEventType = SharedEventType;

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
  /** 扣分理由（由标记方填写）。自己的事件才看得到，申诉时需要据此说明情况。 */
  reason?: string;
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
