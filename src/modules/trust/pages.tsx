import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  Download,
  FileText,
  Info,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { DEMO_INVITE_SAMPLES, verifyInviteCode } from './invite';
import { unblockTarget } from './report';
import { clearLocalData, collectLocalData, loadTrust } from './storage';
import { REPORT_REASON_LABELS } from './types';
import type { TrustSnapshot } from './types';
import './trust.css';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dateStamp(date = new Date()): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

type Tone = 'ok' | 'error';

export function TrustCenterPage({ onBack, onHome, onToast }: { onBack: () => void; onHome: () => void; onToast: (msg: string) => void }) {
  const [snapshot, setSnapshot] = useState<TrustSnapshot>(() => loadTrust());
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: Tone; text: string } | null>(null);
  const [legalDoc, setLegalDoc] = useState<'privacy' | 'terms' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const reports = useMemo(
    () => snapshot.reports.slice().sort((a, b) => b.at.localeCompare(a.at)),
    [snapshot.reports],
  );
  const dataKeyCount = useMemo(() => Object.keys(collectLocalData()).length, [snapshot]);

  if (legalDoc) {
    return <LegalPage doc={legalDoc} onBack={() => setLegalDoc(null)} />;
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verifying) return;
    setVerifying(true);
    setFeedback(null);
    const result = await verifyInviteCode(code);
    setVerifying(false);
    if (!result.ok) {
      setFeedback({ tone: 'error', text: result.error ?? '邀请码未通过本地校验。' });
      return;
    }
    setSnapshot(loadTrust());
    setCode('');
    setFeedback({ tone: 'ok', text: `本地校验通过，已标记为「${result.school}」的同行成员（演示）。` });
    onToast('同校认证已保存在本机（本地演示校验）');
  }

  function handleUnblock(id: string, title: string) {
    unblockTarget(id);
    setSnapshot(loadTrust());
    onToast(`已解除对「${title}」的拉黑`);
  }

  function exportData() {
    const payload = {
      app: '同路 · 校园同行原型',
      exportedAt: new Date().toISOString(),
      note: '本文件由浏览器本地生成，内容仅来自当前设备的 localStorage。',
      storage: collectLocalData(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tonglu-data-${dateStamp()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onToast('已导出本机数据 JSON');
  }

  function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const removed = clearLocalData();
    setConfirmDelete(false);
    setSnapshot(loadTrust());
    setFeedback(null);
    setCode('');
    onToast(removed > 0 ? `已删除本机 ${removed} 项同路数据` : '本机没有可删除的同路数据');
  }

  const state = snapshot.state;

  return (
    <section className="trust-page page-shell">
      <div className="trust-topbar">
        <button className="back-link" onClick={onBack}>
          <ArrowLeft size={17} />
          返回我的同路
        </button>
        <span className="trust-topbar-note">本地原型 · 数据只存在这台设备</span>
      </div>

      <header className="trust-hero">
        <div className="eyebrow">
          <span />
          TRUST &amp; COMPLIANCE
        </div>
        <h1>
          信任，先说清楚
          <br />
          边界在哪里。
        </h1>
        <p>
          认证、举报、拉黑和数据处理都在你的浏览器里完成。这里没有账号体系，也没有接入任何学校的统一身份认证，同校标记只是一个本机演示状态。
        </p>
        <div className="trust-hero-tags">
          <span>
            <ShieldCheck size={14} />
            本地校验
          </span>
          <span>
            <Ban size={14} />
            随时可撤回
          </span>
          <span>
            <FileText size={14} />
            可导出、可删除
          </span>
        </div>
      </header>

      <section className="trust-card">
        <div className="trust-card-head">
          <span className="trust-card-index">01</span>
          <div>
            <h2>同校认证</h2>
            <p>用邀请码在本机标记自己的校区，方便判断信息来自哪一片校园。</p>
          </div>
        </div>

        <div className="trust-notice">
          <Info size={17} />
          <div>
            <strong>这是本地校验，不是真实身份认证</strong>
            <p>
              本原型没有接入任何学校教务系统或统一身份认证接口，内置邀请码是人造演示码，校验结果只写在本机浏览器里。它不能证明你是谁，也不代表学校认可；正式产品需要接入校方授权渠道并做隐私评估。
            </p>
          </div>
        </div>

        {state && state.verified ? (
          <div className="trust-status trust-status-on">
            <ShieldCheck size={22} />
            <div>
              <strong>{state.school}</strong>
              <span>
                本地演示认证 · 邀请码 {state.code} · 记录于 {formatDateTime(state.at)}
              </span>
            </div>
          </div>
        ) : (
          <div className="trust-status">
            <ShieldAlert size={22} />
            <div>
              <strong>还没有同校标记</strong>
              <span>不认证也能浏览和发起同路，标记只是本机的一个演示状态。</span>
            </div>
          </div>
        )}

        <form className="trust-invite-form" onSubmit={submitCode}>
          <label className="field trust-field">
            <span>
              同校邀请码 <small>6—20 位字母、数字或短横线</small>
            </span>
            <input
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                setFeedback(null);
              }}
              placeholder="TONG-LU-2026"
              autoComplete="off"
              spellCheck={false}
              maxLength={20}
            />
          </label>
          <button className="button button-dark" type="submit" disabled={verifying}>
            {verifying ? '本地校验中' : '校验邀请码'}
          </button>
        </form>

        <p className="trust-hint">
          演示码：
          {DEMO_INVITE_SAMPLES.map((item, index) => (
            <span key={item.code}>
              {index > 0 ? ' / ' : ''}
              <code>{item.code}</code>（{item.school}）
            </span>
          ))}
        </p>

        {feedback && (
          <div className={`trust-feedback ${feedback.tone}`} role="status" aria-live="polite">
            {feedback.tone === 'ok' ? <CheckCircle2 size={16} /> : <Info size={16} />}
            <span>{feedback.text}</span>
          </div>
        )}
      </section>

      <section className="trust-card">
        <div className="trust-card-head">
          <span className="trust-card-index">02</span>
          <div>
            <h2>举报记录</h2>
            <p>你提交的举报只保存在本机，用于自己回溯，不会发送给任何人。</p>
          </div>
        </div>
        {reports.length ? (
          <ul className="trust-list">
            {reports.map((record) => (
              <li key={record.id} className="trust-report">
                <div className="trust-report-top">
                  <span className="trust-chip">{REPORT_REASON_LABELS[record.reason]}</span>
                  <span className="trust-time">{formatDateTime(record.at)}</span>
                </div>
                <strong>{record.targetTitle}</strong>
                {record.detail && <p>{record.detail}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="trust-empty">
            还没有举报记录。在行动卡里遇到风险内容时，可以使用举报入口。
            <button type="button" className="button button-ghost" onClick={onHome}>去广场看看</button>
          </div>
        )}
      </section>

      <section className="trust-card">
        <div className="trust-card-head">
          <span className="trust-card-index">03</span>
          <div>
            <h2>拉黑名单</h2>
            <p>被拉黑的行动不会出现在你的列表里，随时可以解除。</p>
          </div>
        </div>
        {snapshot.blocked.length ? (
          <ul className="trust-list">
            {snapshot.blocked.map((target) => (
              <li key={target.id} className="trust-blocked">
                <div>
                  <strong>{target.title}</strong>
                  <span className="trust-time">编号 {target.id}</span>
                </div>
                <button className="button button-ghost trust-small-button" onClick={() => handleUnblock(target.id, target.title)}>
                  解除拉黑
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="trust-empty">名单是空的。被拉黑的对象不会出现在你的行动广场里。</p>
        )}
      </section>

      <section className="trust-card">
        <div className="trust-card-head">
          <span className="trust-card-index">04</span>
          <div>
            <h2>我的数据</h2>
            <p>当前浏览器里共有 {dataKeyCount} 项以 tonglu- 开头的本地数据，包括行动卡、活动记录和这份信任设置。</p>
          </div>
        </div>
        <div className="trust-data-actions">
          <button className="button button-ghost" onClick={exportData}>
            <Download size={17} />
            导出为 JSON
          </button>
          <button className={`button ${confirmDelete ? 'trust-danger' : 'button-ghost'}`} onClick={handleDelete}>
            <Trash2 size={17} />
            {confirmDelete ? '确认删除本机数据' : '删除全部本地数据'}
          </button>
        </div>
        {confirmDelete && (
          <div className="trust-confirm" role="alert">
            <ShieldAlert size={17} />
            <div>
              <strong>删除后无法恢复</strong>
              <p>
                将清空本机所有以 tonglu- 开头的存储键，包括你发起的行动、活动进度、战报、举报与拉黑记录。不会影响其他网站的数据。确认请再点一次「确认删除本机数据」。
              </p>
              <button className="trust-text-button" onClick={() => setConfirmDelete(false)}>
                取消
              </button>
            </div>
          </div>
        )}
        <p className="trust-hint">导出文件名为 tonglu-data-{dateStamp()}.json，内容由本机直接生成。</p>
      </section>

      <section className="trust-card">
        <div className="trust-card-head">
          <span className="trust-card-index">05</span>
          <div>
            <h2>隐私政策与服务条款</h2>
            <p>写清我们收集什么、不收集什么，以及线下见面时你自己要守的边界。</p>
          </div>
        </div>
        <div className="trust-legal-actions">
          <button className="trust-legal-button" onClick={() => setLegalDoc('privacy')}>
            <FileText size={18} />
            <span>
              <strong>隐私政策</strong>
              <small>数据范围、保留期、第三方 SDK 与用户权利</small>
            </span>
            <ArrowRight size={16} />
          </button>
          <button className="trust-legal-button" onClick={() => setLegalDoc('terms')}>
            <FileText size={18} />
            <span>
              <strong>服务条款</strong>
              <small>服务性质、禁止行为、违规处置与责任限制</small>
            </span>
            <ArrowRight size={16} />
          </button>
        </div>
      </section>

      <p className="trust-footnote">
        <Info size={14} />
        本页所有状态都保存在当前浏览器，清除站点数据或换一台设备就会消失。
      </p>
    </section>
  );
}

type LegalSection = { title: string; paragraphs: string[]; bullets?: string[] };

const PRIVACY_SECTIONS: LegalSection[] = [
  {
    title: '一、我们收集哪些信息',
    paragraphs: [
      '同路是纯前端原型：没有注册登录，也没有服务器数据库。你在页面里产生的信息只会写入当前浏览器的 localStorage。',
      '具体包括：你填写并发布的行动卡（标题、说明、时间、地点文字、清单与步骤）、报名与取消状态、碰头完成状态与一句战报、活动局的检查点进度、同校认证标记（邀请码仅保留前 4 位用于展示）、举报记录与拉黑名单。',
    ],
    bullets: [
      '不收集：真实姓名、学号、身份证号、手机号、通讯录、短信、相册与麦克风权限数据。',
      '不收集：精确实时位置轨迹。只有你在发布页主动选择地图点位并授权定位时，坐标才随行动卡保存在本机。',
      '不收集：任何用于画像、广告或风控的标识符。',
    ],
  },
  {
    title: '二、存放位置与保留期',
    paragraphs: [
      '所有数据存放在你当前设备、当前浏览器的 localStorage 中，键名以 tonglu- 开头（tonglu-actions-v1 行动卡、tonglu-event-run-v1:* 活动进度、tonglu-trust-v1 认证与举报设置）。',
      '保留期由你决定：数据会一直留在本机，直到你在「我的数据」中删除、或在浏览器设置里清除站点数据。我们不做服务端备份，因此删除后无法恢复，也无法代为找回。',
      '浏览器无痕/隐私模式可能禁止写入，此时页面仍可浏览，但刷新后记录会丢失。',
    ],
  },
  {
    title: '三、不出境、不共享',
    paragraphs: [
      '本原型没有服务端，因此不存在数据上传、跨境传输、数据共享或出售。我们不会把你的行动卡、举报内容提供给任何第三方、学校或家长。',
      '如果未来接入后端，会在本政策中补充数据类型、处理目的、保存期限与删除方式，并重新取得你的同意。',
    ],
  },
  {
    title: '四、第三方 SDK 与外部请求',
    paragraphs: [
      '高德地图 JavaScript API：仅在你打开地图选点或查看行动地点时加载，会向高德请求地图资源。为完成定位与地图渲染，高德可能获取你的定位授权结果、IP 地址、设备与浏览器信息，并按高德自身的隐私政策处理。拒绝定位授权时，你仍可以手动填写地点文字，只是没有地图预览。',
      '网页字体：界面字体通过 Google Fonts 的样式表加载，请求会把 IP 地址与浏览器信息发送给该服务；网络不可用或请求被拦截时会自动回退到系统字体，不影响功能。',
      '图标与组件：图标库随页面代码一起打包，不发额外网络请求。除此之外，原型没有接入统计、广告、推送或支付类 SDK。',
    ],
  },
  {
    title: '五、未成年人保护',
    paragraphs: [
      '同路面向在校学生，其中可能包含未成年人。我们遵循最小必要原则：不收集年龄、身份证明与生物识别信息，不做用户画像，也不提供陌生人私信能力。',
      '未满 18 周岁的同学应在监护人知情的前提下使用；未满 14 周岁的同学请在监护人指导下使用，并避免单独与陌生人线下见面。',
      '若你发现涉及未成年人的风险内容（诱导见面、索要照片、金钱往来等），请使用举报入口记录，并在真实部署环境中联系运营方；遇到紧急人身安全风险，请立即联系校园保卫部门或拨打 110。',
    ],
  },
  {
    title: '六、你的权利',
    paragraphs: [
      '查看与导出：在「我的数据」中可以把全部 tonglu- 前缀的本地数据导出为 JSON 文件，随时带走。',
      '删除：同一处可以一次性清空全部本地数据，只作用于本应用的键，不影响其他网站。',
      '撤回定位授权：在浏览器地址栏的站点权限设置里关闭定位权限即可，已保存的地图点位可连同本地数据一起删除。',
      '撤回同校标记：删除本地数据即可清除认证状态；也可以在页面中重新用其他邀请码覆盖。',
      '以上操作都在本机即时生效，不需要提交申请，也不需要等待人工处理。',
    ],
  },
  {
    title: '七、举报与处置',
    paragraphs: [
      '举报记录保存在本机，用于你自己回溯，不会自动上报。真实部署时，运营方应在收到举报后 24 小时内完成初核，并按情节采取提醒、修改、下架、限制发布等措施；涉嫌违法的，移交相应机构处理。',
      '涉及人身安全的紧急情况，请不要等待平台流程，优先联系校园保卫部门、当地警方（110）或急救（120）。',
    ],
  },
  {
    title: '八、安全提示与免责',
    paragraphs: [
      '同路只做信息展示与本地记录，不核验身份、不担保信息真实、不经手合同与支付、不提供保险。线下见面的判断与风险由参与者自行承担。',
      '建议：首次见面选在白天与公共区域，把时间地点告知一位朋友，不向对方转账、不代付、不缴纳任何押金或培训费，感到不适时随时离开。',
    ],
  },
  {
    title: '九、生效日期与联系方式',
    paragraphs: [
      '本政策自 2026-12-01 起生效，适用于同路原型的所有页面。内容如有更新，会在本页公示并更新生效日期。',
      '隐私问题与数据请求请联系：privacy@tonglu.example（占位邮箱，正式上线前替换为真实联系方式）。也可以通过校内运营同学反馈。',
    ],
  },
];

const TERMS_SECTIONS: LegalSection[] = [
  {
    title: '一、服务性质',
    paragraphs: [
      '同路是校园互助的信息撮合工具，帮助同学发布和发现「一起办事、一起学习、一起运动、安静陪伴、兼职协作、跑腿互助」这类小型同行需求。',
      '同路不是活动组织者，不参与线下行程安排，不提供身份核验、合同签署、报酬结算、支付托管或人身保险。平台展示的信息由发布者自行填写，真实性由发布者负责。',
    ],
  },
  {
    title: '二、身份与认证说明',
    paragraphs: [
      '原型没有账号体系。页面内的同校标记来自本地邀请码校验，码为人造演示码，只在本机比对摘要，不构成学校背书，也不能作为真实身份证明。',
      '任何以「已认证」为由要求你转账、提供证件照片或代付的行为都应被当作风险信号。',
    ],
  },
  {
    title: '三、禁止行为',
    paragraphs: ['发布或参与下列内容，属于违反本条款：'],
    bullets: [
      '违法违规：代考、替考、代写论文、出售答案、办假证、赌博博彩、毒品与枪支、色情与性交易。',
      '收费导流：以兼职为名收取招聘费、押金、培训费、服装费，要求代付、垫付或转账到个人账户，组织刷单刷信誉。',
      '骚扰与攻击：辱骂、人身威胁、纠缠式私聊、未经同意拍摄或传播他人影像。',
      '虚假与冒充：冒用他人或组织名义发布信息，虚构活动、名额、报酬或资质。',
      '侵犯隐私：公开他人姓名、学号、联系方式、住址、行程等个人信息。',
      '商业滥用：批量发布广告、拉群导流、爬取内容用于商业用途。',
      '涉及未成年人的不当内容：诱导未成年人单独见面、索要照片、金钱往来。',
    ],
  },
  {
    title: '四、违规处置',
    paragraphs: [
      '发布前，页面会在本地对文本做一次关键词扫描，命中高危词时阻止发布，命中联系方式与金额要求时给出提示。该扫描只是辅助，不能替代人工判断。',
      '你可以对任意行动卡提交举报、把发布者加入拉黑名单，被拉黑的内容不会再出现在你的列表里。',
      '真实部署时，运营方可以按情节采取提醒、要求修改、下架内容、限制发布、移交相关部门等措施；涉嫌犯罪的，依法配合调查。',
    ],
  },
  {
    title: '五、责任限制',
    paragraphs: [
      '因下列原因造成的损失，本原型在法律允许范围内不承担责任：用户之间的纠纷与线下意外；用户自行填写的虚假或误导信息；浏览器清除数据、无痕模式、设备损坏导致的数据丢失；高德地图、字体服务等第三方服务中断或变更；不可抗力。',
      '同路按「现状」提供，不对可用性、连续性、特定用途适用性作明示或默示担保。你因使用本原型产生的风险由自己承担。',
    ],
  },
  {
    title: '六、内容与知识产权',
    paragraphs: [
      '你对自己发布的内容负责，并保证拥有相应权利。你同意这些内容可以在本机页面中展示给其他使用者查看。',
      '界面设计、文案与代码归项目作者所有；未经许可不得用于商业分发或冒充官方产品。',
    ],
  },
  {
    title: '七、条款变更与生效',
    paragraphs: [
      '条款更新会在本页公示并更新生效日期，继续使用视为接受更新后的条款。',
      '本条款自 2026-12-01 起生效。联系方式：terms@tonglu.example（占位邮箱，正式上线前替换）。',
    ],
  },
];

export function LegalPage({ doc, onBack }: { doc: 'privacy' | 'terms'; onBack: () => void }) {
  const isPrivacy = doc === 'privacy';
  const sections = isPrivacy ? PRIVACY_SECTIONS : TERMS_SECTIONS;

  return (
    <section className="trust-page page-shell">
      <div className="trust-topbar">
        <button className="back-link" onClick={onBack}>
          <ArrowLeft size={17} />
          返回信任与合规
        </button>
        <span className="trust-topbar-note">生效日期 2026-12-01</span>
      </div>

      <article className="legal-sheet">
        <header className="legal-head">
          <div className="eyebrow">
            <span />
            {isPrivacy ? 'PRIVACY POLICY' : 'TERMS OF SERVICE'}
          </div>
          <h1>{isPrivacy ? '同路隐私政策' : '同路服务条款'}</h1>
          <p>
            {isPrivacy
              ? '这份政策说明同路原型会处理哪些数据、把它们放在哪里、什么时候删除，以及你可以怎样拿回控制权。'
              : '这份条款说明同路提供什么、不提供什么，以及发布与参与同路时需要遵守的规则。'}
          </p>
        </header>

        {sections.map((section) => (
          <section key={section.title} className="legal-section">
            <h2>{section.title}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {section.bullets && (
              <ul>
                {section.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            )}
          </section>
        ))}

        <footer className="legal-note">
          <Info size={15} />
          <span>本页为原型阶段的真实文案，正式上线前仍需法务复核并替换占位联系方式。</span>
        </footer>
      </article>
    </section>
  );
}
