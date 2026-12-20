# 同路 · 校园同行

把「顺路的朋友」变成「可执行的同行」：从一件今天就想完成的小事开始，找到刚好同路、同时间的人。

- 在线演示：<https://8.133.178.43.sslip.io>（自建 ECS）
- 分享镜像：<https://37qxcvuubqqxca0gbi7.traesite.cn>（静态托管，同一后端 API）
- 赛道：2026 TRAE AI 创造力大赛 · 校园生活

## 核心能力与验证方式

| 能力 | 实现 | 怎么验证 |
|---|---|---|
| 顺路判定 | 高德 JS API 2.0 选点，`AMap.Driving` / `AMap.Walking` 取真实路程与时长；按 ±60° 方位差判定「顺路」 | 打开首页「附近顺路」，选一个目的地，看条目上的「同向 32°／偏离 118°」与「实时算路」来源标签 |
| 真实对话 | 自建 Node 服务的线程接口，发布者与参与者共读一份消息；新回复有未读数、会话预览和已读标记 | 注册两个账号，A 发卡，B 从详情页申请并回复，A 看到未读，展开线程后未读清零 |
| 跑腿互助 | 第六分类：发布时填写取货点与送达点（高德选点）与报酬说明（≤20 字，仅文字展示，平台不经手资金，建议 5–10 元当面结）；一句话成卡可识别「帮我取快递」类语句并提取送达点与报酬；详情页为美团/UU 风格行动路线图：一张图上「取」「送」两点 + 高德真实步行路线与距离时长，算路失败降级虚线直线并标注直线距离 | 首页输入「明晚七点帮我取快递，从菜鸟驿站送到桂六楼下」→ 发布页自动选中跑腿互助并出现送达地点与报酬字段；发布后详情页展示取/送两行与行动路线图 |
| 关页提醒 | 服务端 VAPID + RFC 8291 加密的 Web Push，开始前 30 分钟推送 | 「我的同路 → 关掉页面也能收到行动提醒」，授权后等提醒（iOS 需先添加到主屏幕） |

> 高德已上线：2026-12-20 线上实测 `AMap.Driving` 返回完整真实路线（武汉两点 1.9 公里 / 约 10 分钟），详情页地图 canvas 正常渲染。Key 与安全密钥配置在构建环境（`VITE_AMAP_KEY` / `VITE_AMAP_SECURITY_CODE`，已 gitignore），不在仓库中。

## 技术架构

- 前端：React 19 + Vite + TypeScript，PWA（Service Worker 缓存、版本更新提示、离线壳）
- 后端：零依赖 Node 20+（`node:http`），scrypt 口令、Bearer 令牌、原子写盘、`db.snapshot.json` 兜底
- 地图：高德 JS API 2.0（Key 域名白名单受控）
- 部署：阿里云 ECS + systemd（`tonglu-api`）+ nginx（静态托管 + `/api` 反代）+ Let's Encrypt 证书（TLS-ALPN 签发，自动续期）
- 数据：`DATA_DIR` 可配置，默认 `./data`；线上为 `/var/lib/tonglu`，每日 04:15 自动备份保留 7 天

## 本地运行

```bash
npm install
cp .env.example .env.local   # 填 VITE_AMAP_KEY / VITE_AMAP_SECURITY_CODE
npm run dev                  # 前端
npm run server               # 自建后端（默认 :8000）
npm run test                 # 前端单测（vitest）
npm run server:test          # 后端单测（node --test）
```

## 服务端部署

```bash
# 1. 后端
install -d /opt/tonglu && cp -r server /opt/tonglu/
cat > /etc/tonglu.env <<EOF
DATA_DIR=/var/lib/tonglu
PORT=8000
HOST=127.0.0.1
EXPORT_KEY=<你自己生成的管理密钥>
EOF
systemctl enable --now tonglu-api

# 2. 前端
VITE_API_BASE=https://你的域名 npm run build
# 把 dist/ 放到 nginx root，并把 /api/ 反代到 127.0.0.1:8000
```

## 数据与隐私边界（如实说明）

- 本地优先：未登录时所有内容只写浏览器 `localStorage`，可导出/删除
- 登录后写自建服务器；账号是自建账号，**不是学校统一身份**
- 手机号验证码为服务端签发的演示码，**不发送真实短信**；第三方授权为演示，不校验平台凭证，每个浏览器使用独立演示账号，数据互不共享
- 学校实名认证未接入，邀请码为本地摘要校验，仅作展示
- 举报会提交到服务端，但**目前没有人工审核流程**
- 第三方仅高德地图 SDK；隐私政策与服务条款在「我的同路 → 信任与合规」
- 若部署在无持久卷的平台，请务必配置 `DATA_DIR` 指向挂载磁盘；否则请用 `GET /api/export` + `POST /api/restore` 做迁移

## 目录结构

```
src/
  App.tsx              页面与路由（hash 路由）
  Amap.tsx             高德地图选点与路线
  modules/
    discovery/         附近顺路：算路、方位判定、排序
    threads/           详情页消息线程
    push/              Web Push 订阅面板
    sync/              云端同步面板（含导出/恢复）
    trust/             邀请码、敏感词、举报、隐私与条款
    fulfillment/       收件箱、改期/取消、信用分
    demo/              评委演示数据（可一键清理）
    about/             项目说明页
  lib/                 类型、校验、存储迁移、远端 API 与同步
server/                零依赖 Node 服务（鉴权/行动/线程/举报/推送/导出）
public/                PWA 清单、Service Worker、图标
```

## 截图

见 `screenshots/`：桌面首页、广场、详情、项目说明、我的同路；移动端 390 宽首页、广场、详情。
