import { useState } from 'react';
import { Sparkles, ArrowRight, Wand2 } from 'lucide-react';
import { parseIntent, type AssistantDraft } from './parseIntent';
import './assistant.css';

const EXAMPLES = ['明天下午三点去图书馆自习两小时', '今晚七点半去操场跑步，三个人', '后天上午去菜市场采购，两个人'];

export function AssistantPanel({ onUse }: { onUse: (draft: AssistantDraft) => void }) {
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<AssistantDraft | null>(null);

  function handleParse() {
    setDraft(parseIntent(text));
  }

  return (
    <div className="assistant-card">
      <div className="assistant-head">
        <span className="assistant-badge"><Sparkles size={15} />小助手</span>
        <span className="assistant-note">用一句话说出你的安排，我帮你把卡片字段填好</span>
      </div>
      <div className="assistant-input-row">
        <input
          className="assistant-input"
          value={text}
          placeholder="例如：明天下午三点去图书馆自习两小时"
          onChange={(e) => { setText(e.target.value); setDraft(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleParse(); } }}
          aria-label="用一句话描述你的安排"
        />
        <button className="button button-dark assistant-submit" onClick={handleParse} disabled={!text.trim()}>
          <Wand2 size={16} />解析
        </button>
      </div>
      <div className="assistant-examples">
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" className="assistant-chip" onClick={() => { setText(ex); setDraft(parseIntent(ex)); }}>{ex}</button>
        ))}
      </div>
      {draft && (
        <div className="assistant-result">
          <div className="assistant-result-head">
            <strong>{draft.title}</strong>
            <span>{draft.date} · {draft.time} · {draft.total} 人 · {draft.category}</span>
          </div>
          <ul className="assistant-notes">
            {draft.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
          <div className="assistant-actions">
            <button className="button button-primary" onClick={() => onUse(draft)}>
              用这个草稿去发布<ArrowRight size={16} />
            </button>
            <span className="assistant-disclaimer">本地关键词规则解析，不调用大模型、不联网，识别不了的部分会在发布页留给你改。</span>
          </div>
        </div>
      )}
    </div>
  );
}
