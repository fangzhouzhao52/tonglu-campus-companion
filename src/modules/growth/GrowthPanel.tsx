import { ArrowRight, Award, CalendarCheck2, ChartNoAxesColumn, Quote, Sparkles } from 'lucide-react';
import type { ActionItem } from '../../lib/types';
import { buildGrowth } from './logic';

export function GrowthPanel({ actions, onOpen }: { actions: ActionItem[]; onOpen: (id: string) => void }) {
  const growth = buildGrowth(actions);
  const pending = actions.find((action) => growth.month.nextTry?.title === action.title);
  const earned = growth.badges.filter((badge) => badge.earned).length;

  return (
    <section className="growth" aria-label="我的成长册">
      <header className="growth-head">
        <div>
          <span className="growth-kicker"><Sparkles size={13} />GROWTH BOOK</span>
          <h2>成长册</h2>
          <p>每一次完成回执，都会在这里留下证据。</p>
        </div>
        <div className="growth-total">
          <strong>{String(growth.completed).padStart(2, '0')}</strong>
          <span>累计完成</span>
        </div>
      </header>

      <div className="growth-month">
        <div className="growth-month-head"><span>{growth.month.label}小结</span><small>数据来自完成回执</small></div>
        <div className="growth-grid">
          <div>
            <span>这个月完成</span>
            <strong>{growth.month.total}<small> 件</small></strong>
            <p>{growth.month.empty ? '还没有记录，想从哪件小事开始？' : growth.month.total >= 3 ? '比上个月更容易出发了' : '已经开始有记录了'}</p>
          </div>
          <div>
            <span>最常出现的分类</span>
            <strong>{growth.topCategory ? growth.topCategory.name : '等待第一次'}</strong>
            <p>{growth.topCategory ? `共 ${growth.topCategory.count} 次` : '完成一次后自动统计'}</p>
          </div>
          <div className="growth-note">
            <span>你自己写的一句话</span>
            {growth.month.longestNote ? <p className="growth-quote"><Quote size={13} />{growth.month.longestNote.text}</p> : <p>完成回执时可以写一句，选填。</p>}
          </div>
          <div>
            <span>还没做的一件</span>
            {growth.month.nextTry ? (
              <button type="button" className="growth-next" onClick={() => pending && onOpen(pending.id)}>
                {growth.month.nextTry.title}<ArrowRight size={14} />
              </button>
            ) : (
              <p>全部都有回执了，可以发起新的一次。</p>
            )}
          </div>
        </div>
      </div>

      <div className="growth-bars">
        <div className="growth-month-head"><span><ChartNoAxesColumn size={14} />完成分布</span><small>{growth.hostCount} 次发起 · {growth.guestCount} 次参与</small></div>
        {growth.categoryBars.length ? growth.categoryBars.map((bar) => (
          <div className="growth-bar" key={bar.name}>
            <span>{bar.name}</span>
            <div><i style={{ width: `${bar.percent}%` }} /></div>
            <strong>{bar.count}</strong>
          </div>
        )) : <p className="growth-empty"><CalendarCheck2 size={16} />还没有完成回执，完成一次就会出现在这里。</p>}
      </div>

      <div className="growth-badges">
        <div className="growth-month-head"><span><Award size={14} />徽章 {earned}/{growth.badges.length}</span><small>只升不降</small></div>
        <div className="badge-grid">
          {growth.badges.map((badge) => (
            <div key={badge.id} className={`badge-card ${badge.earned ? 'earned' : ''}`}>
              <span className="badge-mark"><Award size={18} /></span>
              <div><strong>{badge.name}</strong><p>{badge.description}</p></div>
              <small>{badge.earned ? '已获得' : badge.progress}</small>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
