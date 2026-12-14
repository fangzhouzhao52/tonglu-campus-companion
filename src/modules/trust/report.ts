import { loadTrust, saveTrust } from './storage';
import type { ReportReason, ReportRecord, ReportTarget } from './types';

let sequence = 0;

function makeId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

/** 新增一条举报记录。举报只保存在本机，不会发送到任何服务端。 */
export function addReport(input: {
  target: string;
  targetTitle: string;
  reason: ReportReason;
  detail: string;
}): ReportRecord {
  const record: ReportRecord = {
    id: makeId('report'),
    target: input.target,
    targetTitle: input.targetTitle,
    reason: input.reason,
    detail: (input.detail ?? '').trim().slice(0, 200),
    at: new Date().toISOString(),
  };
  const snapshot = loadTrust();
  saveTrust({ reports: [record, ...snapshot.reports] });
  return record;
}

export function listReports(): ReportRecord[] {
  return loadTrust().reports.slice().sort((a, b) => b.at.localeCompare(a.at));
}

export function listBlocked(): ReportTarget[] {
  return loadTrust().blocked;
}

export function blockTarget(target: ReportTarget): ReportTarget[] {
  const snapshot = loadTrust();
  if (snapshot.blocked.some((item) => item.id === target.id)) return snapshot.blocked;
  const blocked: ReportTarget[] = [target, ...snapshot.blocked];
  saveTrust({ blocked });
  return blocked;
}

export function unblockTarget(id: string): ReportTarget[] {
  const snapshot = loadTrust();
  const blocked = snapshot.blocked.filter((item) => item.id !== id);
  saveTrust({ blocked });
  return blocked;
}

export function isBlocked(id: string): boolean {
  return loadTrust().blocked.some((item) => item.id === id);
}

/** 从列表里剔除已拉黑的条目（广场、我的同路等列表都可以直接套用）。 */
export function filterBlocked<T extends { id: string }>(items: T[]): T[] {
  const blockedIds = new Set(loadTrust().blocked.map((item) => item.id));
  return items.filter((item) => !blockedIds.has(item.id));
}
