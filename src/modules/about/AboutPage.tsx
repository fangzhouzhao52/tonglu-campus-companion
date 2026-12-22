import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  Database,
  Info,
  MapPin,
  MessagesSquare,
  Server,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import './about.css';

const BOUNDARIES = [
  {
    title: '云端数据不是永久存储',
    text: '平台每次发版都会重建产物目录，服务端保存的任务、线程、举报与推送订阅可能被清零。应用会在下次同步时用本机副本自动回传，也提供「导出云端备份 / 从备份恢复」作为兜底，但这只是补救手段，不等于不会丢；要长期保存，需要把服务端的 DATA_DIR 指向持久磁盘。',
  },
  {
    title: '学校实名认证没有接入',
    text: '「信任与合规」里的同校认证是人造演示邀请码，只在当前浏览器本地比对，不请求任何学校教务系统或统一身份认证接口。它能标记「你愿意被看作哪片校园的人」，但不能证明你是谁，也不构成学校背书。',
  },
  {
    title: '举报送达了，但没有人审',
    text: '举报会通过接口写入自建服务器的数据里，不会随页面关闭而消失；但项目没有运营团队、审核后台与处置流程，不会有「24 小时内人工处理」这回事。遇到紧急人身安全风险，请直接联系校园保卫部门或拨打 110。',
  },
  {
    title: '账号是自建的，不是统一身份',
    text: '云端账号只是用户名加口令，用同一个用户名可以在换设备后取回云端数据，但它既没有实名，也没有与学号绑定。退出登录后仍可离线使用本机数据。',
  },
  {
    title: '推送依赖服务器与系统调度',
    text: '关页提醒由服务器定时扫描后经 VAPID 推送，订阅被清零、服务器不可用或系统省电策略都会让提醒失效或延迟。通知内容在锁屏上可见，只包含标题与时间。',
  },
];

const STACK = [
  { name: 'React', version: '19', usage: '界面、状态与交互' },
  { name: 'Vite', version: '7', usage: '开发服务器与生产构建' },
  { name: 'TypeScript', version: '5', usage: '类型检查（tsc --noEmit）' },
  { name: '高德地图 JS API', version: '2.0', usage: '地图选点、驾车 / 步行真实算路' },
  { name: 'Node', version: '20', usage: '零外部依赖自建后端运行时' },
  { name: 'Service Worker', version: '浏览器标准', usage: '静态资源缓存、离线兜底与更新提示' },
  { name: 'Web Push / VAPID', version: '浏览器标准', usage: '关页提醒的订阅与服务器推送' },
];

const DEMO_STEPS = [
  {
    title: '注册一个云端账号',
    text: '在「我的任务 → 云端同步」里用任意用户名与口令注册。账号数据写入自建服务器，不是第三方登录；换成无痕窗口就能模拟第二位同学。',
  },
  {
    title: '发布一个任务并选点',
    text: '写标题、选截止时间，用高德搜索或在地图上点出碰头地点后发布。确认任务卡上出现的是真实路线时长与距离，而不是一行固定文案。',
  },
  {
    title: '换个账号接取并对话',
    text: '在广场打开同一个任务接取并留言，再回到第一个账号在任务页的线程里回复。双方各发一条，刷新页面确认历史仍在。',
  },
  {
    title: '开启关页提醒',
    text: '回到「我的任务」打开关页提醒，把任务时间设在 30 分钟以内，然后完全关闭页面，等系统通知栏把这一条推回来。',
  },
];

export function AboutPage({ onHome, onPublish }: { onHome: () => void; onPublish: () => void }) {
  return (
    <section className="about-page page-shell">
      <div className="about-topbar">
        <button className="about-back" onClick={onHome}>
          <ArrowLeft size={17} />
          回到首页
        </button>
        <span className="about-topbar-note">项目说明 · 2026 TRAE AI 创造力大赛 · 校园生活赛道</span>
      </div>

      <header className="about-hero">
        <div className="eyebrow">
          <span />
          ABOUT TONGLU · 项目说明
        </div>
        <h1>
          把「顺路的朋友」，
          <br />
          变成「可执行的同行」。
        </h1>
        <p>
          同路面向校园里那些「想去做、但一个人不太想开始」的小事：补办校园卡、去图书馆自习、夜跑三公里、逛一次招聘会。它不做好友匹配，只回答一个问题——谁和我走同一个方向，并且现在就能出发。下面只列已经实现、能当场复现的能力，也如实写明还没做到的部分。
        </p>
        <div className="about-hero-tags">
          <span>
            <MapPin size={14} />
            真实路线时长
          </span>
          <span>
            <MessagesSquare size={14} />
            服务端线程
          </span>
          <span>
            <BellRing size={14} />
            关页也能提醒
          </span>
        </div>
      </header>

      <section className="about-section" aria-labelledby="about-capabilities-title">
        <div className="about-section-head">
          <span className="about-section-index">01</span>
          <div>
            <h2 id="about-capabilities-title">三个核心能力，以及怎么验证</h2>
            <p>每一条都对应仓库里的一段真实实现，评委可以按「怎么验证」当场复现，而不是只看文案。</p>
          </div>
        </div>

        <div className="about-capabilities">
          <article className="about-capability">
            <div className="about-capability-top">
              <MapPin size={18} />
              <span>真实算路</span>
            </div>
            <h3>地图选点，按真实时长判断顺不顺路</h3>
            <p>
              发布时用高德 JS API 2.0 搜索或在地图上点出碰头地点，卡片保存经纬度与地址；算路以设备定位或手动选定的行动为起点，
              调用 AMap.Driving / AMap.Walking 拿真实时长与距离，成功结果标记为 route，只有接口不可用时才退回本地估算并明确标成 estimate。
            </p>
            <p>
              顺路判定写在 src/modules/discovery/bearing.ts：比较「你到行动点」与「你到目的地」两个方位角的夹角，
              不超过 60° 记为同向（SAME_DIRECTION_DEGREES = 60），再结合绕行代价排序。
            </p>
            <div className="about-verify">
              <strong>怎么验证</strong>
              <p>
                用同一对起终点，把卡片上的分钟数与公里数和高德地图 App 的驾车 / 步行方案对比；再在「附近顺路」里用
                「我接下来要去」指定一个目的地，看列表是否把同向的地点排在前面，并标出与目的地的夹角。
              </p>
            </div>
          </article>

          <article className="about-capability">
            <div className="about-capability-top">
              <MessagesSquare size={18} />
              <span>站内消息</span>
            </div>
            <h3>接取任务后，在服务端线程里对话</h3>
            <p>
              接取不是本地开关：它走 POST /api/actions/:id/join；对话走 /api/threads/:actionId，消息写入自建服务器
              store 的 threads，刷新页面、换标签页、换设备重新登录都会拉回同一份历史。
            </p>
            <p>消息只对这个任务的发布人与接取者可见，不进通知内容，也不经过任何第三方即时通讯服务。</p>
            <div className="about-verify">
              <strong>怎么验证</strong>
              <p>
                两个浏览器（或一个普通窗口加一个无痕窗口）注册两个账号：A 发布任务，B 接取并留言，A 打开同一个任务在线程里回复；
                B 刷新后仍能看到。清空本机存储再登录，消息还在，因为它不在 localStorage 里。
              </p>
            </div>
          </article>

          <article className="about-capability">
            <div className="about-capability-top">
              <BellRing size={18} />
              <span>关页提醒</span>
            </div>
            <h3>页面关掉，服务器在开始前 30 分钟叫你</h3>
            <p>
              开启关页提醒后，前端把任务时间与 PushSubscription 上报到服务器；server/push.js 定时扫描，
              在开始前 30 分钟（REMINDER_LEAD_MS）用 VAPID 发送通知。它不依赖页面常驻，也不需要保持标签页在前台。
            </p>
            <p>推送里只有任务标题与提醒时间，不含聊天内容、地址与用户名，锁屏上可见的也只有这些。</p>
            <div className="about-verify">
              <strong>怎么验证</strong>
              <p>
                把一张卡的时间设在 30 分钟以内，开启提醒后完全关闭页面（不是切到后台），到点由系统通知栏弹出。
                到达时间由系统调度决定，可能有几分钟延迟。
              </p>
            </div>
          </article>
        </div>
      </section>

      <section className="about-section" aria-labelledby="about-architecture-title">
        <div className="about-section-head">
          <span className="about-section-index">02</span>
          <div>
            <h2 id="about-architecture-title">架构：一个前端、一套自建后端、一份本地副本</h2>
            <p>没有 BaaS，没有第三方数据库，能跑起来的部分都在这一个仓库里。</p>
          </div>
        </div>

        <div className="about-architecture">
          <article className="about-layer">
            <div className="about-layer-top">
              <Smartphone size={18} />
              <span>前端</span>
            </div>
            <h3>React 19 + Vite 7 + PWA</h3>
            <p>
              Service Worker 缓存静态资源，断网时给出离线兜底；检测到新版本会在底部提示「立即更新」，
              由用户确认后再让等待中的 worker 接管并刷新，不会悄悄换掉正在用的页面。
            </p>
          </article>

          <article className="about-layer">
            <div className="about-layer-top">
              <Server size={18} />
              <span>后端</span>
            </div>
            <h3>零外部依赖的 Node 20 服务</h3>
            <p>
              server/ 目录只用 node: 内置模块，提供用户名口令注册与令牌鉴权、任务读写、接取与线程、举报接收、
              VAPID Web Push，以及带 x-export-key 的整库导出 / 恢复接口。
            </p>
          </article>

          <article className="about-layer">
            <div className="about-layer-top">
              <Database size={18} />
              <span>数据</span>
            </div>
            <h3>本地优先，再与云端同步</h3>
            <p>
              所有改动先写入本机 localStorage（tonglu- 前缀），再按 60 秒间隔与云端对账；断网可以继续用，
              联网后自动把本机副本回传。退出登录也不会丢掉本机数据。
            </p>
          </article>
        </div>
      </section>

      <section className="about-section" aria-labelledby="about-boundary-title">
        <div className="about-section-head">
          <span className="about-section-index">03</span>
          <div>
            <h2 id="about-boundary-title">真实边界</h2>
            <p>原型阶段的限制不藏起来。下面每一条都会在某个时刻影响你的使用。</p>
          </div>
        </div>

        <div className="about-boundaries">
          {BOUNDARIES.map((item) => (
            <article key={item.title} className="about-boundary">
              <Info size={17} />
              <div>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="about-section" aria-labelledby="about-privacy-title">
        <div className="about-section-head">
          <span className="about-section-index">04</span>
          <div>
            <h2 id="about-privacy-title">隐私与合规摘要</h2>
            <p>先把数据怎么走说清楚，再请你决定要不要用。</p>
          </div>
        </div>

        <div className="about-privacy">
          <ul>
            <li>
              <strong>本地优先</strong>
              不登录也能浏览、发布与算路，数据先落在本机；只有注册后才同步到自建服务器。
            </li>
            <li>
              <strong>可导出、可删除</strong>
              「我的数据」能把本机记录导出成 JSON，也能一键清空；云端另有整库备份导出与恢复。
            </li>
            <li>
              <strong>第三方只有地图</strong>
              选点与算路会向高德请求地图与路线资源，其余接口都发往项目自建服务器，没有统计或广告 SDK。
            </li>
            <li>
              <strong>完整正文在站内</strong>
              隐私政策与服务条款的全文在「我的任务 → 信任与合规」里，包含数据范围、保留期、第三方 SDK 与用户权利。
              本页只做摘要，请到那里查看原文。
            </li>
          </ul>
          <p className="about-privacy-note">
            <ShieldCheck size={16} />
            未成年人应在监护人知情的前提下使用；线下见面请选白天与公共区域。
          </p>
        </div>
      </section>

      <section className="about-section" aria-labelledby="about-demo-title">
        <div className="about-section-head">
          <span className="about-section-index">05</span>
          <div>
            <h2 id="about-demo-title">评委演示：四步走完一条完整链路</h2>
            <p>全程约五分钟，需要两个浏览器会话和一个允许通知的浏览器。</p>
          </div>
        </div>

        <ol className="about-steps">
          {DEMO_STEPS.map((step, index) => (
            <li key={step.title}>
              <span className="about-step-index">{String(index + 1).padStart(2, '0')}</span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="about-section" aria-labelledby="about-stack-title">
        <div className="about-section-head">
          <span className="about-section-index">06</span>
          <div>
            <h2 id="about-stack-title">技术栈与版本</h2>
            <p>只写主版本，避免把依赖清单当成承诺。</p>
          </div>
        </div>

        <div className="about-stack">
          {STACK.map((item) => (
            <div key={item.name} className="about-stack-row">
              <strong>
                {item.name}
                <span>{item.version}</span>
              </strong>
              <p>{item.usage}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="about-actions">
        <button className="button button-ghost" onClick={onHome}>
          <ArrowLeft size={17} />
          回到首页
        </button>
        <button className="button button-primary" onClick={onPublish}>
          发布一个任务
          <ArrowRight size={17} />
        </button>
      </div>

      <p className="about-footnote">
        <Info size={14} />
        本页描述对应仓库中的当前实现；能力、边界与演示步骤都会随代码一起维护。
      </p>
    </section>
  );
}
