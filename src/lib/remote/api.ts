/** 云端同步：后端 API 契约的薄封装，字段与 server 端严格一致。 */

import type { ActionItem, Category, Receipt } from '../types';
import { request } from './client';
import type { RequestOptions } from './client';

/** 行动卡在同步层的形态：在 ActionItem 之上带服务端维护的时间戳。 */
export type RemoteAction = ActionItem & {
  createdAt?: string;
  updatedAt?: string;
};

export type OAuthProvider = 'wechat' | 'douyin';

export type RemoteUser = {
  id: string;
  username: string;
  nickname?: string;
  channel?: 'password' | 'email' | 'phone' | 'oauth';
  phone?: string;
  email?: string;
  provider?: OAuthProvider;
  createdAt: string;
};

export type AuthPayload = {
  token: string;
  user: RemoteUser;
};

export type PhoneCodePayload = {
  challengeId: string;
  expiresAt: string;
  demo: true;
  demoCode: string;
  message: string;
};

export type HealthPayload = {
  status: string;
  time: string;
  version: string;
  users: number;
  actions: number;
  /** 服务端实例标识：每次部署重建数据目录都会变，用于检测「服务端被重置」。 */
  instanceId: string;
  createdAt?: string;
  bootedAt?: string;
  snapshotAt?: string;
};

export type ThreadMessage = {
  id: string;
  actionId: string;
  kind: 'system' | 'user';
  authorId: string;
  authorName: string;
  text: string;
  at: string;
};

/** 举报记录与信用分只做展示，字段以服务端返回为准，这里按契约最小化声明。 */
export type ReportInput = {
  target: string;
  targetTitle: string;
  reason: string;
  detail: string;
};

export type RemoteReport = ReportInput & {
  id?: string;
  at?: string;
  authorId?: string;
};

export type ReportResult = {
  report: RemoteReport;
  note: string;
};

export type CreditEvent = {
  id?: string;
  actionId?: string;
  type?: string;
  role?: 'host' | 'guest' | 'system';
  reason?: string;
  delta?: number;
  at?: string;
  createdAt?: string;
  counterpartId?: string;
  receiptId?: string;
};

export type CreditSummary = {
  score: number;
  events: CreditEvent[];
};

/** 一条信用扣分申诉的处理状态。 */
export type AppealStatus = 'pending' | 'approved' | 'rejected';

/** 服务端 GET /api/me/appeals 返回的申诉记录。 */
export type AppealRecord = {
  id: string;
  userId?: string;
  eventId: string;
  actionId: string;
  type: string;
  delta: number;
  reason: string;
  status: AppealStatus;
  createdAt: string;
  note?: string;
  resolvedAt?: string;
  resolution?: string;
};

/** 申诉提交后的返回：note 固定说明「需运营方人工处理，不会自动通过」。 */
export type AppealResult = {
  appeal: AppealRecord;
  note: string;
};

/** 云端整库备份（GET /api/export）的结构；reports / appeals / creditEvents 直接透传服务端字段。 */
export type ExportPayload = {
  version: string;
  exportedAt: string;
  instanceId: string;
  actions: RemoteAction[];
  reports: RemoteReport[];
  appeals?: AppealRecord[];
  creditEvents: CreditEvent[];
};

export type RestoreInput = {
  actions: RemoteAction[];
  reports: RemoteReport[];
  appeals?: AppealRecord[];
  creditEvents: CreditEvent[];
};

export type RestoreCounts = {
  actions: number;
  reports: number;
  appeals?: number;
  creditEvents: number;
};

/** 合并式恢复的返回：服务端可能把条数放在 restored 里，也可能平铺，这里两种都接受。 */
export type RestoreResult = {
  restored?: Partial<RestoreCounts>;
  instanceId?: string;
} & Partial<RestoreCounts>;

export const EXPORT_KEY_HEADER = 'x-export-key';

export function health(): Promise<HealthPayload> {
  return request<HealthPayload>('/api/health');
}

export function register(username: string, password: string, nickname?: string): Promise<AuthPayload> {
  return request<AuthPayload>('/api/auth/register', { method: 'POST', body: { username, password, nickname } });
}

export function login(username: string, password: string): Promise<AuthPayload> {
  return request<AuthPayload>('/api/auth/login', { method: 'POST', body: { username, password } });
}

export function registerWithEmail(email: string, password: string, nickname?: string): Promise<AuthPayload> {
  return request<AuthPayload>('/api/auth/register', { method: 'POST', body: { email, password, nickname } });
}

export function loginWithEmail(email: string, password: string): Promise<AuthPayload> {
  return request<AuthPayload>('/api/auth/login', { method: 'POST', body: { email, password } });
}

export function requestPhoneCode(phone: string): Promise<PhoneCodePayload> {
  return request<PhoneCodePayload>('/api/auth/phone/code', { method: 'POST', body: { phone } });
}

export function loginWithPhone(phone: string, code: string, challengeId: string, nickname?: string): Promise<AuthPayload> {
  return request<AuthPayload>('/api/auth/phone', { method: 'POST', body: { phone, code, challengeId, nickname } });
}

const OAUTH_SUBJECT_KEY = 'tonglu-oauth-subject-v1';
let oauthSubjectFallback = '';

/** 每个浏览器一个随机演示身份，避免所有访客共用同一个第三方演示账号。 */
function getOAuthSubject(): string {
  try {
    const saved = window.localStorage.getItem(OAUTH_SUBJECT_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,64}$/.test(saved)) return saved;
    const created = crypto.randomUUID().replace(/-/g, '');
    window.localStorage.setItem(OAUTH_SUBJECT_KEY, created);
    return created;
  } catch {
    // localStorage 不可用时退化为当前页面会话内的固定标识
    if (!oauthSubjectFallback) oauthSubjectFallback = crypto.randomUUID().replace(/-/g, '');
    return oauthSubjectFallback;
  }
}

export function loginWithProvider(provider: OAuthProvider): Promise<AuthPayload> {
  return request<AuthPayload>('/api/auth/oauth', { method: 'POST', body: { provider, subject: getOAuthSubject() } });
}

/** AI 一句话成卡的草稿字段，与服务端 sanitize 后的结构一致；跑腿卡额外带送达点与报酬。 */
export type AiActionDraft = {
  title: string;
  description: string;
  category: Category;
  mode: string;
  date: string;
  time: string;
  total: number;
  location: string;
  dropLocation?: string;
  reward?: string;
};

/**
 * source='ai' 才表示真的走了大模型；'unavailable' 表示服务端未配置模型或调用失败，
 * 前端必须回退本地规则并如实标注，不能把本地结果写成 AI。
 */
export type AiParseResult =
  | { source: 'ai'; model: string; draft: AiActionDraft }
  | { source: 'unavailable'; reason?: string };

export function parseActionWithAI(text: string): Promise<AiParseResult> {
  return request<AiParseResult>('/api/ai/parse-action', { method: 'POST', body: { text } });
}

/** 推荐理由候选卡：只传脱敏后的展示字段，排序仍由同路指数决定。 */
export type AiCandidate = {
  id: string;
  title: string;
  category: Category;
  date: string;
  time: string;
  location: string;
  current: number;
  total: number;
  score: number;
  routeLabel?: string;
};

export type AiReasonResult =
  | { source: 'ai'; model: string; reasons: Record<string, string> }
  | { source: 'unavailable'; reason?: string };

export function getRecommendReasons(input: { intent?: string; candidates: AiCandidate[] }): Promise<AiReasonResult> {
  return request<AiReasonResult>('/api/ai/recommend-reasons', { method: 'POST', body: input });
}

export type AiEnrichResult =
  | { source: 'ai'; model: string; draft: { steps: string[]; checklist: string[] } }
  | { source: 'unavailable'; reason?: string };

export function enrichActionWithAI(input: {
  title: string;
  category: Category;
  description: string;
  location: string;
  date: string;
  time: string;
}): Promise<AiEnrichResult> {
  return request<AiEnrichResult>('/api/ai/enrich-action', { method: 'POST', body: input });
}

/** 一句话找卡的结果项：顺序沿用规则预排序，reason 在 source='ai' 时才是模型写的。 */
export type AiMatch = {
  id: string;
  title: string;
  reason: string;
};

/**
 * source='ai' 表示大模型在规则筛过的候选里做了语义配对；
 * 'unavailable' 时 matches 是服务端本地关键词+分类规则的回退结果（或为空），前端不得标成 AI。
 */
export type AiMatchResult =
  | { source: 'ai'; model: string; matches: AiMatch[] }
  | { source: 'unavailable'; reason?: string; matches: AiMatch[] };

export function matchActionsWithAI(text: string, token?: string): Promise<AiMatchResult> {
  return request<AiMatchResult>('/api/ai/match', { method: 'POST', body: { text }, token });
}

export function me(token: string): Promise<{ user: RemoteUser }> {
  return request<{ user: RemoteUser }>('/api/auth/me', { token });
}

export function listActions(token: string, since?: string): Promise<RemoteAction[]> {
  const query = since ? `?since=${encodeURIComponent(since)}` : '';
  return request<{ actions: RemoteAction[] }>(`/api/actions${query}`, { token })
    .then((data) => data.actions);
}

export function saveAction(token: string, action: RemoteAction): Promise<RemoteAction> {
  return request<{ action: RemoteAction }>('/api/actions', { method: 'POST', body: { action }, token })
    .then((data) => data.action);
}

export function patchAction(token: string, id: string, patch: Partial<RemoteAction>): Promise<RemoteAction> {
  return request<{ action: RemoteAction }>(`/api/actions/${encodeURIComponent(id)}`, { method: 'PATCH', body: { patch }, token })
    .then((data) => data.action);
}

export function submitActionReceipt(token: string, id: string, receipt: Receipt): Promise<{ action: RemoteAction; receipt: Receipt; creditEvents: CreditEvent[] }> {
  return request<{ action: RemoteAction; receipt: Receipt; creditEvents: CreditEvent[] }>(`/api/actions/${encodeURIComponent(id)}/receipts`, {
    method: 'POST',
    body: { receipt },
    token,
  });
}

export function joinAction(token: string, id: string, message: string): Promise<{ action: RemoteAction; messages: ThreadMessage[] }> {
  return request<{ action: RemoteAction; messages: ThreadMessage[] }>(`/api/actions/${encodeURIComponent(id)}/join`, {
    method: 'POST',
    body: { message },
    token,
  });
}

/**
 * 发起人人工确认信用受限档（40–59）的报名：approve=false 为婉拒（移除该报名者）。
 * 只有发布者能调用；对方报名不需要确认时服务端返回 409 NOT_PENDING。
 */
export function confirmParticipant(
  token: string,
  id: string,
  userId: string,
  approve = true,
): Promise<{ action: RemoteAction; messages: ThreadMessage[]; approved: boolean }> {
  return request<{ action: RemoteAction; messages: ThreadMessage[]; approved: boolean }>(
    `/api/actions/${encodeURIComponent(id)}/confirm`,
    { method: 'POST', body: { userId, approve }, token },
  );
}

/**
 * 删除自己发布的行动卡（DELETE /api/actions/:id）。
 * 服务端会一并清掉该卡的线程消息与推送提醒；非发布者得到 403，卡不存在得到 404。
 */
export function deleteAction(token: string, id: string): Promise<{ deleted: boolean; id: string; creditEvent?: CreditEvent | null }> {
  // client.ts 的 RequestOptions.method 目前只声明了 GET/POST/PATCH：这里复用同一个 request 封装，
  // 仅把 method 拓宽成 DELETE，不另拼 fetch。
  const options = { method: 'DELETE', token } as unknown as RequestOptions;
  return request<{ deleted: boolean; id: string; creditEvent?: CreditEvent | null }>(`/api/actions/${encodeURIComponent(id)}`, options);
}

export function listThread(token: string, actionId: string): Promise<ThreadMessage[]> {
  return request<{ messages: ThreadMessage[] }>(`/api/threads/${encodeURIComponent(actionId)}`, { token })
    .then((data) => data.messages);
}

export function sendMessage(token: string, actionId: string, text: string): Promise<ThreadMessage> {
  return request<{ message: ThreadMessage }>(`/api/threads/${encodeURIComponent(actionId)}/messages`, {
    method: 'POST',
    body: { text },
    token,
  }).then((data) => data.message);
}

export function sendReport(token: string, input: ReportInput): Promise<ReportResult> {
  return request<ReportResult>('/api/reports', { method: 'POST', body: input, token });
}

export function getCredit(token: string): Promise<CreditSummary> {
  return request<CreditSummary>('/api/me/credit', { token });
}

/** 只能由对方标记的跑腿违规：未送达记参与者 −15，加价/拖欠报酬记发起人 −25。 */
export type CounterpartViolation = 'errand-delivery' | 'errand-payment';

/**
 * 提交一次对方违规标记。服务端校验分类、开始时间、双方关系与确认状态，同卡同类只记一次。
 * 返回的 score / event 都属于**被标记者**（不是自己的），因此不要 merge 进本机事件；
 * 服务端不再回传对方完整流水，界面只需要「这次标记成立、对方现在多少分」。
 */
export function markCounterpartViolation(
  token: string,
  actionId: string,
  type: CounterpartViolation,
  reason?: string,
): Promise<{ score: number; event: CreditEvent }> {
  return request<{ score: number; event: CreditEvent }>('/api/me/credit', {
    method: 'POST',
    body: { actionId, type, ...(reason ? { reason } : {}) },
    token,
  });
}

/**
 * 对自己名下的一条扣分提交申诉。同一条扣分只受理一次，
 * 处理在审计侧（批准会连带撤销扣分），不会自动通过。
 */
export function submitAppeal(token: string, eventId: string, reason: string): Promise<AppealResult> {
  return request<AppealResult>('/api/appeals', { method: 'POST', body: { eventId, reason }, token });
}

/** 我的申诉记录，新的在前。 */
export function listMyAppeals(token: string): Promise<{ appeals: AppealRecord[]; note: string }> {
  return request<{ appeals: AppealRecord[]; note: string }>('/api/me/appeals', { token });
}

/** 拉取云端整库备份；exportKey 必填，服务端用请求头 x-export-key 校验。 */
export function exportSnapshot(exportKey: string, token?: string): Promise<ExportPayload> {
  return request<ExportPayload>('/api/export', {
    token,
    headers: { [EXPORT_KEY_HEADER]: exportKey },
    timeoutMs: 30_000,
  });
}

/** 把本地备份文件合并式写回服务器。 */
export function restoreSnapshot(exportKey: string, body: RestoreInput, token?: string): Promise<RestoreResult> {
  return request<RestoreResult>('/api/restore', {
    method: 'POST',
    body,
    token,
    headers: { [EXPORT_KEY_HEADER]: exportKey },
    timeoutMs: 30_000,
  });
}
