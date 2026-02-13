# SkillForge

SkillForge 是一个可落地的 Agent 技能商业化骨架，当前实现：
- 支付闭环：技能注册 -> 下单 -> 支付校验 -> 授权执行
- 质量闭环：执行后评分与统计
- 传播闭环：Moltbook 自动发布执行信号
- 控制台：React + Vite 酷炫实时看板

## 项目结构
- `specs/`：PRD、验收标准、API 契约、数据模型
- `services/gateway/`：后端网关（Node + Fastify）
- `services/gateway/api/index.js`：Vercel 函数入口
- `apps/console/`：前端控制台（React + Vite）
- `skills/skillforge/SKILL.md`：OpenClaw 技能入口描述
- `docs/SURGE_HACKATHON_BRIEF.md`：黑客松比赛详情与要求

## 本地开发
1) 安装依赖
```bash
cd skillforge
npm install
```

2) 启动后端（建议 8081 或 8082，避免端口冲突）
```bash
PORT=8082 npm run dev:gateway
```

3) 启动前端
```bash
npm run dev:console
```

4) 打开
`http://localhost:4173`

## API 能力（核心）
- `POST /skills` / `GET /skills`
- `POST /orders` / `GET /orders` / `GET /orders/:orderId`
- `POST /payments/verify`
- `POST /execute` / `GET /executions` / `GET /executions/:executionId`
- `POST /ratings` / `GET /ratings` / `GET /ratings/:executionId`
- `POST /moltbook/tick` / `GET /moltbook/posts`
- `GET /stats` / `GET /events` / `GET /config` / `GET /health`

## 支付模式
- 默认：`PAYMENT_MODE=simulated`
	- 规则：`tx_hash` 以 `0xpaid` 开头即通过
- x402：`PAYMENT_MODE=x402`
	- 需要配置 `X402_VERIFY_URL`、`X402_API_KEY`、`X402_CHAIN`

示例：
```bash
PAYMENT_MODE=x402 \
X402_VERIFY_URL=https://your-x402-verifier/verify \
X402_API_KEY=your_key \
X402_CHAIN=base \
PORT=8082 npm run dev:gateway
```

## 持久化说明
- 本地 Node 服务模式使用 `DATA_FILE` 指向 JSON 文件（默认 `.tmp/gateway-db.json`）
- Vercel 函数模式为无状态运行，默认使用内存对象（冷启动会丢数据）
- 生产建议接外部存储（Supabase/Postgres/Upstash）替换内存/文件存储

## 部署到 Vercel（前后端分开）

### A. 部署后端（Gateway）
1) 在 Vercel 新建项目，Root Directory 设为 `services/gateway`
2) Build Command 可留空（函数项目）
3) 配置环境变量（最少）：
	 - `JWT_SECRET`
	 - `PAYMENT_MODE`（`simulated` 或 `x402`）
	 - 可选：`X402_VERIFY_URL`、`X402_API_KEY`、`X402_CHAIN`
4) 部署后得到：`https://your-gateway.vercel.app`

### B. 部署前端（Console）
1) 在 Vercel 新建项目，Root Directory 设为 `apps/console`
2) Build Command: `npm run build`
3) Output Directory: `dist`
4) 环境变量：
	 - `VITE_API_BASE_URL=https://your-gateway.vercel.app`
5) 部署完成后即可看到控制台

## 一键回归脚本
```bash
BASE_URL=http://localhost:8082 bash run_demo.sh
```
