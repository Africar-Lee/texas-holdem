# ♠ 好友德州扑克 · Texas Hold'em Web

轻量级、低内存占用的 **2–9 人联机无限注德州扑克（No-Limit Texas Hold'em）** 网页应用。专为朋友私下开黑与 **2C2G / 低带宽云服务器** 设计，无需注册账号、无需安装 App，打开浏览器即可开局。

---

## ✨ 核心特性

- **服务端权威防作弊**：洗牌（`node:crypto` `randomInt`）、发牌、下注校验与视角裁剪全部在服务端完成；未到多人摊牌阶段，对手底牌绝对不会下发到客户端。
- **完整无限注规则与边界保障**：
  - 庄家位（Button）顺时针轮转，自动识别 **2 人局（Heads-Up）** 特殊规则（庄家即小盲，翻前先行动、翻后后行动）。
  - 多人不同筹码 All-in 自动拆分**主池 / 多级边池**，自动退还未被跟注的超额筹码（Uncalled Bet）。
  - **平分底池（Split Pot）** 整数结算，余数筹码按标准规则从庄位左侧起顺时针分配。
  - 精确处理 **短筹码 All-in（Short All-in）**：未达到最小加注增量时不重开已行动玩家的加注权。
- **好友私房与便捷体验**：
  - 免注册入座：输入昵称即可建房或凭 6 位房号加入（支持可选密码与 `?room=XXXXXX` 一键邀请链接）。
  - 房主可配置座位数（2–9 人，默认优化 5–6 人椭圆牌桌）、初始筹码、大小盲注、按手数自动升盲、是否允许中途补码（Rebuy）、操作倒计时。
  - **断线重连**：基于 `localStorage` 保存临时 `sessionToken`，刷新网页或手机切后台断线后无缝回到原座位。
  - **交互与音效**：`1/4 池`、`1/3 池`、`1/2 池`、`3/4 池`、`满池`、`2 倍`/`3 倍`（面对下注时，加注到当前注的 N 倍）、`All-in` 快捷下注；滑块与 −/+ 按“场上最小筹码面额”取整（盲注 5/10 时步长 5，25/50 起为 25，100/200 起为 100；最小加注与 All-in 保持精确值），输入框仍可填任意整数；牌局操作日志；Web Audio 实时合成音效（发牌、筹码、过牌、弃牌、All-in、派奖、轮到你、倒计时等，可调音量 / 静音）。
  - **提醒与快捷键**：轮到自己时提示音 + 手机振动，页面在后台时标题闪烁提醒；入座后保持屏幕常亮；电脑上 `F` 弃牌、`C` 过牌/跟注、`R` 下注/加注、`1`–`8` 快捷金额、`↑`/`↓` 增减一个筹码面额；从翻牌起在自己的名牌上提示当前牌型与听牌（只发给本人）。
  - **稳定的牌桌画面**：操作区尺寸固定（竖屏在底部，宽屏和横屏在右侧），座位和公共牌位也固定大小，一手牌打下来牌桌不会跳动。
- **极简战绩流水**：通过原子写入 JSON 文件（`data/ledger-<roomCode>.json`）持久化每间房的带入、补码与每局筹码盈亏明细，无原生 C++ 依赖，低配服务器零编译风险。
- **极致轻量化**：扑克牌面与牌桌质感全部由纯 CSS/SVG 实现，生产环境前端首屏资源 Gzip 后仅约 **80 KB**，服务端运行内存约 **24–75 MB**。

---

## 🧱 技术栈与项目结构

| 模块 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **共享类型** (`shared/`) | TypeScript | 前后端共享状态视图、Socket 事件与载荷类型 |
| **服务端** (`server/`) | Node.js 22 + Express + Socket.IO + `@pokertools/evaluator` | 状态机、房间与倒计时管理、防作弊视图分发、JSON 流水 |
| **前端** (`client/`) | React 18 + TypeScript + Vite + Tailwind CSS + `lucide-react` | 响应式椭圆牌桌（PC / 手机浏览器适配）、SVG 扑克牌、Web Audio 音效 |
| **测试** (`server/`) | Vitest + `socket.io-client` | 牌桌规则单元测试 + Socket.IO 端到端集成测试 |

```text
texas-holdem/
├── shared/                     # @holdem/shared 共享类型定义
│   └── src/types.ts
├── server/                     # @holdem/server 后端与核心引擎
│   └── src/
│       ├── engine/
│       │   ├── deck.ts         # Fisher-Yates 安全洗牌
│       │   ├── evaluator.ts    # @pokertools/evaluator 7张牌评估封装
│       │   ├── pots.ts         # 主池/边池拆解与余数筹码分配
│       │   ├── PokerTable.ts   # 无限注德州状态机与视角裁剪
│       │   └── __tests__/      # 引擎边界单元测试
│       ├── rooms/
│       │   ├── RoomManager.ts  # 房间、倒计时、重连、All-in分步亮牌
│       │   └── __tests__/      # Socket.IO 集成测试
│       ├── storage/ledger.ts   # 极简战绩流水持久化
│       └── index.ts            # Express + Socket.IO 入口与静态资源托管
├── client/                     # @holdem/client React 前端
│   └── src/
│       ├── components/         # Lobby、PokerTableView、SeatBadge、PlayingCard、弹窗等
│       └── utils/sound.ts      # Web Audio API 合成音效
├── deploy/                     # 生产部署配置
│   ├── Dockerfile.prod         # 基于本地预构建 dist 的极轻量化镜像
│   ├── docker-compose.prod.yml # 生产 Compose（限制 256MB 内存）
│   └── nginx.conf.example      # Nginx WebSocket + Gzip 反向代理配置
├── ecosystem.config.cjs        # PM2 单实例配置（低内存首选）
├── Dockerfile                  # 完整源码多阶段构建 Dockerfile
└── docker-compose.yml          # 标准源码构建 Compose
```

---

## 🚀 本地开发与测试

### 环境要求
- Node.js >= 20（推荐 Node.js 22+）
- npm >= 10

### 常用命令

```bash
# 1. 安装依赖
npm install

# 2. 构建共享包、前端与后端
npm run build

# 3. 运行单元测试与 Socket.IO 集成测试
npm test

# 4. 启动本地开发模式（后端 :3000，前端 Vite 热更新 :5173）
npm run dev

# 5. 模拟跨洋网络（约 400ms 往返 + 100ms 抖动）进行开发调试
npm run dev:lag
```

> `dev:lag` 在服务端对每个收发包注入延迟（仅非生产环境生效），用于在本机复现澳洲 ↔ 美国这类高延迟链路下的手感。也可以自定义：`npm run dev -w server -- --sim-rtt=600 --sim-jitter=150`。

打开 `http://localhost:5173` 创建房间后，可另开一个无痕窗口或手机浏览器访问邀请链接测试多人联机。

---

## ☁️ 服务器部署指南

### 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP 与 WebSocket 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址（若配合本机 Nginx 反代可设为 `127.0.0.1`） |
| `NODE_ENV` | `development` | 生产环境请设为 `production` |
| `DATA_DIR` | `./data` | 房间战绩流水 JSON 文件存储目录 |

健康检查接口：`GET /api/health`（返回房间数、运行时间与内存占用）。

---

### 方案一：Docker 部署（推荐宿主机已有 Docker 的低配服务器）

若服务器内存较小（如 2C2G），建议**在本地执行 `npm run build`** 后，仅将 `package.json`、`*/package.json`、`*/dist` 与 `deploy/` 上传到服务器，使用 `deploy/Dockerfile.prod` 启动，避免在服务器上运行 Vite 打包：

```bash
# 在本地构建并打包部署文件
npm run build
tar -czf holdem-deploy.tar.gz \
  package.json shared/package.json shared/dist \
  server/package.json server/dist \
  client/package.json client/dist \
  deploy/Dockerfile.prod deploy/docker-compose.prod.yml

# 在服务器解压并启动
mkdir -p /opt/texas-holdem/data
tar -xzf holdem-deploy.tar.gz -C /opt/texas-holdem
cd /opt/texas-holdem
docker compose -f deploy/docker-compose.prod.yml up -d --build
```

若服务器性能充足，也可直接完整源码构建：

```bash
docker compose up -d --build
```

> **阿里云轻量应用服务器提示**：记得在控制台 **服务器详情 → 防火墙 → 添加规则** 中放行 TCP `3000` 端口（或通过下方的 Nginx 反代暴露 `80/443`）。

---

### 方案二：宿主机 Node.js + PM2 + Nginx（极致省内存）

若宿主机未装 Docker，直接用 PM2 托管单进程 Node.js 可节省约 100–150 MB 容器守护进程开销：

```bash
npm install -g pm2
npm install --no-audit --no-fund
npm run build

pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

> ⚠️ **注意**：由于房间实时状态保存在单进程内存中，`ecosystem.config.cjs` 必须保持 `instances: 1`。

---

## 🔄 GitHub Actions 自动部署（Push 即同步）

仓库已内置 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)。每次向 `main` 分支推送代码后，GitHub Actions 会自动：
1. 安装依赖并运行 `npm test` 与 `npm run build`（测试与前端打包全部在 GitHub Runner 完成，不消耗低配服务器资源）。
2. 将构建产物打包并上传至服务器 `/opt/texas-holdem`。
3. 自动执行 `docker compose -f deploy/docker-compose.prod.yml up -d --build` 重启容器并校验 `/api/health`。

需在 GitHub 仓库 `Settings → Secrets and variables → Actions` 配置以下 3 个 Secret：
- `DEPLOY_HOST`：服务器公网 IP
- `DEPLOY_USER`：SSH 用户名（如 `root`）
- `DEPLOY_SSH_KEY`：用于免密登录服务器的 SSH 私钥

---

#### Nginx 反向代理（含 WebSocket 与 Gzip）

参考 [`deploy/nginx.conf.example`](deploy/nginx.conf.example) 将配置放入 `/etc/nginx/conf.d/holdem.conf` 并重载 Nginx：

```bash
nginx -t && systemctl reload nginx
```

---

## 🔌 Socket.IO 通信事件一览

- **客户端发送（带 Ack 回调）**：
  - `room:create`：创建房间并入座，返回 `roomCode`、`playerId`、`sessionToken`
  - `room:join`：凭房间号（及可选密码）加入牌桌
  - `room:reconnect`：携带 `roomCode` + `sessionToken` 断线重连
  - `room:leave`：主动离开房间
  - `room:update_config`：房主在局间修改规则或密码
  - `room:kick`：房主在局间移除离线/指定玩家
  - `room:ledger`：获取本房间玩家盈亏榜与近期流水明细
  - `game:start`：房主开始牌局 / 立即下一局（携带 `afterHand`，迟到的重复点击会被当作无操作）
  - `game:toggle_pause`：房主暂停或恢复自动开局（携带目标状态 `paused`，重复点击幂等）
  - `game:action`：执行玩家操作（`fold` / `check` / `call` / `bet` / `raise`），携带 `turnSeq`；牌桌已变化时返回 `code: "STALE"` 并忽略，避免延迟或连点落到下一轮
  - `game:preaction`：预选操作（过牌/弃牌、过牌、跟注 X、跟任何注），轮到该玩家时由服务端立即执行，省去一次网络往返
  - `game:rebuy`：玩家在允许条件下进行补码
  - `net:ping`：心跳与时钟同步（返回服务器时间，客户端据此校准倒计时；连续两次无响应会主动重连）
- **服务端推送**：
  - `room:state`：按玩家视角脱敏后的牌桌全量状态
  - `room:kicked` / `room:replaced`：被房主移出或在其他标签页重连通知

### 高延迟与断线处理

- 倒计时以服务器时钟为准（客户端用 `net:ping` 估算时钟偏差），服务端在显示的截止时间之后再留 1.5 秒宽限，最后一秒点出的操作即使还在路上也会被接受。
- 短暂断线由 Socket.IO 连接状态恢复无缝接回，客户端每次连上也会再发一次 `room:reconnect` 作为兜底。
- 牌局中途离开：本手内先自动弃牌并保留其已下注筹码在底池（All-in 玩家的牌仍然有效），本手结束后再离座。

---

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源。
