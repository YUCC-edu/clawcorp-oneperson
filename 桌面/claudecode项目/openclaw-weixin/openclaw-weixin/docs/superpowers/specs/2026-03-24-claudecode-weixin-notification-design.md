# Claude Code 微信通知接入设计方案

## 概述

本项目旨在实现：当 Claude Code 执行完任何命令后，自动通过微信推送详细的任务完成摘要通知给用户。

**核心技术方案：独立通知 Agent**

创建一个独立运行的 Node.js 服务，拦截 Claude Code 的命令输出，通过调用已有的 openclaw-weixin API 发送微信消息通知。

---

## 整体架构

```
Claude Code 执行命令
       ↓
Claude Code Hook 拦截输出
       ↓
通知 Agent（本地 HTTP 服务）接收
       ↓
调用 openclaw-weixin API
       ↓
微信推送消息给你
```

---

## 组件设计

### 1. Hook 脚本 (hook.js)

**职责**：拦截 Claude Code 的命令输出，提取任务信息并转发给通知 Agent

**实现方式**：
- 使用 Claude Code 的 `/notifications` 钩子或自定义 Shell hook
- 在每个命令执行完成后自动触发
- 将 stdout/stderr 输出截取并发送到本地 Agent

**接口**：
```
POST http://localhost:3001/notify
Content-Type: application/json

{
  "command": "npm run build",
  "exitCode": 0,
  "stdout": "...",
  "stderr": "",
  "duration": 12500,
  "timestamp": 1742832000000,
  "cwd": "/path/to/project"
}
```

### 2. 通知 Agent (notification-agent/)

**职责**：接收 Hook 请求，组装消息，调用 openclaw-weixin API

**技术栈**：
- Node.js (TypeScript)
- 轻量 HTTP 服务器 (原生 http 或 fastify)
- 调用 openclaw-weixin 的 sendMessage API

**目录结构**：
```
notification-agent/
├── src/
│   ├── index.ts          # 入口，启动 HTTP 服务
│   ├── handler.ts         # 处理 /notify 请求
│   ├── weixin.ts         # 调用 openclaw-weixin API
│   └── types.ts           # 类型定义
├── package.json
└── tsconfig.json
```

**API 端点**：
- `POST /notify` — 接收任务完成事件
- `GET /health` — 健康检查

**消息格式**（发送到微信）：
```
✅ 任务完成
命令: npm run build
目录: /path/to/project
耗时: 12.5 秒
状态: 成功
摘要: [输出前3行作为预览]
时间: 2026-03-24 12:00:00
```

> 摘要显示前 3 行作为预览，完整输出（最多 `MAX_DISPLAY_LINES` 行）可通过本地日志查看。

### 3. openclaw-weixin API 集成

**利用现有 API**：`sendMessage` 接口

**调用方式**：
- Agent 调用本机运行的 openclaw-weixin 网关 API
- 网关地址通过 `WEIXIN_API_URL` 环境变量配置，默认 `http://localhost:3000`

**认证**：
- 使用已有的登录 token（通过 `WEIXIN_TOKEN` 环境变量配置）
- 通过 Authorization header 传递 Bearer token

---

## 部署流程

### 前提条件

1. 已安装并运行 openclaw-weixin（已完成扫码登录）
2. ngrok 可用（微信需要公网可达的回调地址）

### 步骤

**1. 安装通知 Agent**
```bash
cd notification-agent
npm install
```

**2. 配置 Agent**
```bash
cp .env.example .env
# 编辑 .env，设置 weixinApiUrl 和 token
```

**3. 启动 Agent**
```bash
npm run dev
# 或
npm start
```

**4. 配置 Claude Code Hook**
通过环境变量配置 hook：
```bash
export CLAUDE_CODE_HOOKS="/path/to/hook.js"
```

**5. 配置 ngrok**（如需公网访问）
```bash
ngrok http 3001
```
将 ngrok 提供的 URL 配置到相关回调（如需要）

---

## 错误处理

| 场景 | 处理方式 |
|------|----------|
| Agent 宕机 | 消息暂存本地文件，重启后重发 |
| ngrok 断连 | 自动重连（ngrok 内置） |
| 微信 API 失败 | 重试 3 次，间隔 2s/4s/8s，之后记录日志 |
| 命令输出过大 | 截取前 `MAX_STORAGE_LINES` 行，完整内容存入本地日志文件 |

---

## 配置项

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `AGENT_PORT` | 3001 | 通知 Agent HTTP 端口 |
| `WEIXIN_API_URL` | http://localhost:3000 | openclaw-weixin 网关地址 |
| `WEIXIN_TOKEN` | - | 登录认证 token |
| `MAX_DISPLAY_LINES` | 3 | 微信消息中摘要显示的行数 |
| `MAX_STORAGE_LINES` | 500 | 完整输出截断行数（超出的存入本地日志） |
| `MAX_RETRY` | 3 | 失败重试次数 |

---

## 不在此版本范围内

以下功能作为后续迭代考虑：
- 多个微信号支持
- 按事件类型分流通知
- Web 管理界面配置
- 通知历史查看
