# 好友德州扑克（Texas Hold'em Web）

轻量、低资源占用的 2-9 人联机无限注德州扑克网页版（重点优化 5-6 人牌桌与手机/PC 响应式体验），适合部署在 2C2G 低带宽阿里云轻量服务器。

## 核心特性
- **服务端权威防作弊**：洗牌、发牌、下注校验、底牌隔离全部在服务端完成，对手未摊牌底牌绝不下发到客户端。
- **完整无限注规则**：庄家位轮转、大小盲自动下注（含 2 人 Heads-Up 特殊盲注与行动顺序）、多级边池拆分、平分底池与奇数筹码顺时针分配、短筹码 All-in 不重开加注判定。
- **好友开黑体验**：免注册，输入昵称即可创建/加入私人房间（支持可选密码与一键复制邀请链接）、自定义初始筹码与盲注、自动升盲、中途补码（Rebuy）、行动倒计时、1/2/3/4/满池/All-in 快捷加注、Web Audio 合成音效、牌局日志与极简战绩流水持久化。
- **断线重连**：基于 `localStorage` 保存临时 `sessionToken`，刷新页面或手机切后台后自动回到原座位。
- **超低带宽占用**：扑克牌与音效均通过前端 SVG/CSS/Web Audio 实现，首屏生产包 Gzip 后仅约 **80 KB**。

---

## 本地开发与测试

```bash
# 1. 安装依赖
npm install

# 2. 运行单元测试与 Socket.IO 集成测试
npm test

# 3. 启动前后端开发服务器（后端 :3000，前端 :5173）
npm run dev
```

---

## 部署方案一：PM2 + Nginx（最省内存，强烈推荐 2C2G 服务器使用）

> 相比 Docker，直接在宿主机运行 Node.js + PM2 可省去 Docker Daemon 约 100-150 MB 内存开销，整套应用常驻内存约 70–100 MB。

1. **在服务器安装 Node.js 22+、PM2 和 Nginx**：
   ```bash
   npm install -g pm2
   ```

2. **上传代码并构建**：
   ```bash
   npm install --no-audit --no-fund
   npm run build
   ```

3. **使用 PM2 启动服务**：
   ```bash
   pm2 start ecosystem.config.cjs
   pm2 save
   pm2 startup
   ```

4. **配置 Nginx 反向代理（含 WebSocket 与 Gzip）**：
   - 参考 [`deploy/nginx.conf.example`](deploy/nginx.conf.example) 写入 `/etc/nginx/conf.d/holdem.conf`
   - 执行 `nginx -t && systemctl reload nginx`
   - 记得在阿里云安全组放行 `80` / `443` 端口（若使用 HTTPS，推荐配合 Certbot 免费配置证书）。

---

## 部署方案二：Docker Compose（可选）

```bash
docker compose up -d --build
```
然后同样配合 [`deploy/nginx.conf.example`](deploy/nginx.conf.example) 对 `127.0.0.1:3000` 进行反代。
