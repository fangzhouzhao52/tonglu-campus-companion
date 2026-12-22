/**
 * 任务卡与卡片内的小部件：头像、分类图标、兼职/跑腿信息行、截止时间文案、任务卡本体。
 *
 * 从 App.tsx 抽出来的纯展示组件，状态全部由调用方通过 props 传入。
 * ActionCard 里唯一一处读存储是「我发布的任务」要显示自己的信用档位，其余无副作用。
 */
import {
  ArrowUpRight,
  Briefcase,
  CalendarDays,
  Compass,
  Gauge,
  MapPin,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import type { ActionItem, Category, JobDetails } from '../lib/types';
import { formatDate } from '../lib/utils';
import { categories } from '../data/catalog';
import { actionStatus, statusLabel } from '../modules/receipt';
import { tongluIndex } from '../modules/discovery/tongluIndex';
import { computeCredit, creditTier } from '../modules/fulfillment/logic';
import { loadFulfillment } from '../modules/fulfillment/store';

export function Avatar({ initials, small = false }: { initials: string; small?: boolean }) {
  return <span className={`avatar ${small ? 'avatar-small' : ''}`}>{initials}</span>;
}

export function CategoryIcon({ category, size = 16 }: { category: Category; size?: number }) {
  const item = categories.find((entry) => entry.name === category);
  const Icon = item?.icon ?? Compass;
  return <Icon size={size} strokeWidth={1.8} />;
}

export function JobFacts({ job }: { job: JobDetails }) {
  return (
    <div className="job-facts">
      <div><span>发布主体</span><strong>{job.organization}</strong></div>
      <div><span>报酬标准</span><strong>{job.compensation}</strong></div>
      <div><span>结算方式</span><strong>{job.settlement}</strong></div>
    </div>
  );
}

export function ErrandFacts({ location, dropName, reward }: { location?: string; dropName?: string; reward?: string }) {
  return (
    <div className="job-facts">
      <div><span>取货点</span><strong>{location || '待填写'}</strong></div>
      <div><span>送达点</span><strong>{dropName || '待填写'}</strong></div>
      <div><span>报酬</span><strong>{reward || '当面结清'}</strong></div>
    </div>
  );
}

/** 把 YYYY-MM-DD 转成「今天 14:30」「明天 14:30」「周五 14:30」这种自然语言。 */
export function formatDeadline(dateStr: string, timeStr: string, now: Date = new Date()): string {
  const target = new Date(`${dateStr}T${timeStr || '23:59'}:00`);
  const diffDays = Math.round((target.setHours(0, 0, 0, 0) - new Date(now.toDateString()).getTime()) / 86_400_000);
  const time = timeStr || '';
  const weekLabels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const weekDay = weekLabels[new Date(`${dateStr}T00:00:00`).getDay()];
  const prefix = diffDays === 0 ? '今天' : diffDays === 1 ? '明天' : diffDays <= 6 ? weekDay : `${diffDays} 天后`;
  return `${prefix} ${time} 截止`;
}

export function ActionCard({ action, onOpen, reason }: { action: ActionItem; onOpen: (id: string) => void; reason?: string }) {
  const status = actionStatus(action);
  const badge = action.joinStatus === 'host' && status !== 'closed'
    ? '我发布的'
    : action.joinStatus === 'requested' && status !== 'closed'
      ? '已接取'
      : statusLabel(action);
  const index = tongluIndex(action);
  const myCredit = action.joinStatus === 'host' && action.userCreated
    ? computeCredit(loadFulfillment().events)
    : null;
  const seatsLeft = Math.max(0, action.total - action.current);
  return (
    <article className={`action-card accent-${action.accent}`}>
      <div className="card-color-bar" />
      <div className="action-card-head">
        <span className="category-badge"><CategoryIcon category={action.category} />{action.category}</span>
        <span className={`status-dot status-${status}`}>
          {badge}
        </span>
      </div>
      <button className="card-title-button" onClick={() => onOpen(action.id)}>
        <h3>{action.title}</h3>
        <ArrowUpRight size={22} />
      </button>
      <p className="card-description">{action.description}</p>
      {reason && <p className="ai-reason"><Sparkles size={13} /><span>{reason}</span></p>}
      {action.job && <div className="job-card-summary"><Briefcase size={17} /><div><strong>{action.job.organization}</strong><span>{action.job.compensation}</span></div></div>}
      <div className="card-tags">
        <span>{action.mode}</span>
        {action.tags.slice(0, 2).map((tag) => <span key={tag}>{tag}</span>)}
        {action.minCredit ? <span className="tag-min-credit">信用 ≥ {action.minCredit}</span> : null}
      </div>
      <div className="card-info-grid">
        <div><CalendarDays size={16} /><span>{formatDate(action.date)} · {action.time}</span></div>
        <div><MapPin size={16} /><span>{action.location}</span></div>
      </div>
      {!index.expired && (
        <div className="card-progress-row">
          <div className="progress-seats">
            <span className="progress-bar"><i style={{ width: `${Math.round((action.current / action.total) * 100)}%` }} /></span>
            <span>已接取 {action.current}/{action.total}{seatsLeft > 0 ? ` · 还缺 ${seatsLeft} 人` : ''}</span>
          </div>
          <span className="progress-deadline">{formatDeadline(action.date, action.time)}</span>
        </div>
      )}
      <div className="card-footer">
        <div className="host-inline">
          <Avatar initials={action.host.initials} small />
          <div><strong>{action.host.name}</strong><span>{action.host.meta.split(' · ')[0]}</span></div>
          {myCredit !== null && (
            <span
              className={`credit-badge tone-${creditTier(myCredit).tone}`}
              title={`我的信用分 ${myCredit}：双方确认完成 +3 · 按时 +1 · 连续 3 次无违约 +2，满分 100`}
            >{creditTier(myCredit).label}</span>
          )}
        </div>
        <div className="card-metrics">
          {!index.expired && (
            <span
              className="tonglu-index"
              title={`同路指数 ${index.score} = 成行度 ${index.parts[0]?.value ?? 0}（接取进度）× 60% + 时间合适度 ${index.parts[1]?.value ?? 0} × 40%。越高越值得现在接取。`}
            ><Gauge size={15} /><b>{index.score}</b><small>同路指数</small></span>
          )}
          <div className="people-count"><UsersRound size={16} />{action.current}/{action.total}</div>
        </div>
      </div>
    </article>
  );
}
