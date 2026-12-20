/**
 * 举报。
 *
 * 诚实说明：举报会真实写进 db.json，但本项目没有任何人工审核后台，
 * 接口返回里固定带 note，告诉客户端「已记录，暂无人工审核流程」，
 * 不做「已受理/已处理」之类的假状态。
 */
import * as store from '../store.js';
import { ApiError, charLength, truncate } from '../http.js';
import { newId, nowIso } from '../ids.js';

const REASONS = new Set(['harassment', 'spam', 'fraud', 'safety', 'other']);

export const REPORT_NOTE = '已记录，暂无人工审核流程';

export function createReport(ctx) {
  const target = truncate(typeof ctx.body.target === 'string' ? ctx.body.target : '', 200).trim();
  if (!target) throw new ApiError(400, 'INVALID_TARGET', 'target 不能为空');

  const reason = typeof ctx.body.reason === 'string' ? ctx.body.reason.trim() : '';
  if (!REASONS.has(reason)) {
    throw new ApiError(400, 'INVALID_REASON', 'reason 只能是 harassment / spam / fraud / safety / other');
  }

  const detail = truncate(typeof ctx.body.detail === 'string' ? ctx.body.detail : '', 501).trim();
  if (charLength(detail) > 500) throw new ApiError(400, 'INVALID_DETAIL', 'detail 最多 500 字');

  const report = {
    id: newId('r'),
    target,
    targetTitle: truncate(typeof ctx.body.targetTitle === 'string' ? ctx.body.targetTitle : '', 200).trim(),
    reason,
    detail,
    reporterId: ctx.user.id,
    at: nowIso(),
    note: REPORT_NOTE,
  };

  store.data().reports.push(report);
  store.save();
  return { status: 201, data: { report, note: REPORT_NOTE } };
}
