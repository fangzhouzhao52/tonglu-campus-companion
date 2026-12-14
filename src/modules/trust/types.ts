export type TrustState = {
  verified: boolean;
  school: string;
  code: string;
  at: string;
};

export type ReportTarget = {
  id: string;
  title: string;
};

export type ReportReason = 'harassment' | 'spam' | 'fraud' | 'safety' | 'other';

export type ReportRecord = {
  id: string;
  target: string;
  targetTitle: string;
  reason: ReportReason;
  detail: string;
  at: string;
};

/** localStorage 中 `tonglu-trust-v1` 的完整结构。 */
export type TrustSnapshot = {
  version: 1;
  state: TrustState | null;
  reports: ReportRecord[];
  blocked: ReportTarget[];
};

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  harassment: '骚扰或人身攻击',
  spam: '广告刷屏与导流',
  fraud: '诈骗与收费陷阱',
  safety: '人身安全风险',
  other: '其他违规内容',
};
