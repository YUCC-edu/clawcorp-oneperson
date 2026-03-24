# Claude Code 微信接入设计方案

## 概述

本项目实现：通过 openclaw-weixin 通道接入微信，用户在微信发送消息，Claude Code 处理后通过微信返回结果。类似 ChatGPT 微信版。

**核心技术方案：Claude Code Bridge 中间层**

Bridge 服务监听 openclaw-weixin 的消息通道，触发 Claude Code CLI 执行，将结果通过 openclaw-weixin 回发到微信。

---

## 整体架构

```
微信用户  ←→  openclaw-weixin  ←→  Claude Code Bridge  ←→  Claude Code CLI
              (微信通道)           (中间层服务)            (实际执行者)
```

**数据流：**
1. openclaw-weixin 通过长轮询 `getUpdates` 接收微信消息
2. Bridge 获取新消息，解析内容和发送者
3. Bridge 启动 `claude` 子进程，传入用户消息
4. Claude Code 执行中 → Bridge 发送 "📝 Claude Code 处理中..." 到微信
5. Claude Code 完成 → Bridge 将完整结果通过 `sendMessage` 发回微信

---

## 组件设计

### 1. Bridge 服务 (claude-weixin-bridge/)

**职责**：连接 openclaw-weixin 和 Claude Code，处理消息转发和响应回传

**技术栈**：
- Node.js (TypeScript)
- HTTP 客户端调用 openclaw-weixin API
- 子进程管理调用 Claude Code CLI

**目录结构**：
```
claude-weixin-bridge/
├── src/
│   ├── index.ts           # 入口，启动轮询
│   ├── poller.ts          # 轮询 openclaw-weixin 新消息
│   ├── claude.ts          # 调用 Claude Code CLI
│   ├── sender.ts          # 通过 openclaw-weixin 发送消息
│   └── types.ts           # 类型定义
├── .env.example
├── package.json
└── tsconfig.json
```

### 2. 消息处理流程

**接收消息（轮询 openclaw-weixin）：**
```
POST /getupdates
→ body: { "get_updates_buf": "<上次游标>" }
→ 返回新消息列表
→ 过滤出需要处理的微信消息
→ 提取: message_id, from_user_id, text, context_token
```

**发送消息：**
```
POST /sendmessage
→ 构造消息体（文本/图片/文件）
→ 通过 openclaw-weixin 发送
```

**Claude Code 调用：**
```typescript
// 伪代码
const result = await execClaude(['--prompt', userMessage]);
// 读取 stdout 作为回复内容
```

### 3. 消息状态机

| 阶段 | 微信显示 | 说明 |
|------|----------|------|
| 收到消息 | - | 内部处理，不打扰用户 |
| 开始执行 | "📝 Claude Code 处理中..." | 发送提示 |
| 执行完成 | Claude Code 的输出内容 | 通过 sendMessage 推送 |

### 4. openclaw-weixin API 集成

**API 基础地址**：`http://localhost:3000`（通过 `WEIXIN_API_URL` 配置）

**认证**：
- Bearer Token（通过 `WEIXIN_TOKEN` 配置）

**接口调用**：
| 操作 | API | 用途 |
|------|-----|------|
| 获取新消息 | `POST getupdates` | 轮询接收微信消息 |
| 发送消息 | `POST sendmessage` | 推送响应给用户 |
| 获取上传地址 | `POST getuploadurl` | 用户发送文件时获取 CDN 上传地址 |

### 5. 微信消息解析

从 `WeixinMessage` 中提取：
- `message_id` — 用于日志记录和去重
- `from_user_id` — 发送者 ID，响应时需回传
- `item_list[].text_item.text` — 用户发送的文本内容
- `context_token` — openclaw-weixin 内部路由令牌，响应时回传

> **注意**：`context_token` 由 openclaw-weixin 管理，用于消息路由。Bridge 维护自己的对话历史（见下文），不依赖 `context_token` 获取历史记录。

### 6. Claude Code 调用策略

**单次调用模式**：
- 每次微信消息触发一个独立的 `claude` 子进程
- 通过 `--prompt` 或 stdin 传入用户消息
- 捕获 stdout 作为回复内容

**Claude Code CLI 调用示例**：
```typescript
// 非交互模式，禁止终端输入
const result = await execClaude([
  '--no-input',
  '--prompt', userMessage
]);
```

**上下文传递**：
- Bridge 维护对话历史（内存或文件）
- 新消息时，将历史作为上下文一并传入 Claude Code
- 通过 `MAX_HISTORY_MESSAGES` 配置历史消息条数
- `context_token` 仅用于消息路由，Bridge 不依赖它获取历史

---

## 部署流程

### 前提条件

1. 已安装 Claude Code CLI 并完成登录
2. 已安装并运行 openclaw-weixin（已完成扫码登录）
3. ngrok 可用（微信需要公网可达的回调地址）

### 步骤

**1. 创建 Bridge 服务**
```bash
mkdir claude-weixin-bridge && cd claude-weixin-bridge
npm init -y
npm install typescript ts-node axios dotenv
```

**2. 配置**
```bash
cp .env.example .env
# 编辑 .env
```

**3. 启动**
```bash
npm run dev
# 或
ts-node src/index.ts
```

**4. 配置 ngrok**（如需公网访问）
```bash
ngrok http 3000
```
注：ngrok 暴露的是 openclaw-weixin 的端口，Bridge 通过 localhost 访问即可

---

## 配置项

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `BRIDGE_PORT` | 3001 | Bridge HTTP 服务端口 |
| `WEIXIN_API_URL` | http://localhost:3000 | openclaw-weixin 网关地址 |
| `WEIXIN_TOKEN` | - | 登录认证 token |
| `POLL_INTERVAL_MS` | 1000 | 轮询间隔（毫秒） |
| `MAX_HISTORY_MESSAGES` | 10 | 传递给 Claude 的历史消息条数 |
| `CLAUDE_COMMAND` | claude | Claude Code CLI 命令 |
| `CLAUDE_ARGS` | --no-input | Claude Code 固定参数（非交互模式） |

---

## 错误处理

| 场景 | 处理方式 |
|------|----------|
| openclaw-weixin 不可用 | 记录日志，等待恢复后继续轮询 |
| Claude Code 执行失败 | 推送错误信息到微信："执行失败: <原因>" |
| Claude Code 超时 | 推送超时提示，终止子进程 |
| 消息发送失败 | 重试 3 次，间隔 2s/4s/8s |

---

## 微信消息格式

**用户发送（接收）：**
```json
{
  "message_id": 12345,
  "from_user_id": "wx_id_xxx",
  "item_list": [{ "type": 1, "text_item": { "text": "帮我写一个 Hello World" } }],
  "context_token": "ctx_xxx"
}
```

**推送回复：**
```json
{
  "to_user_id": "wx_id_xxx",
  "context_token": "ctx_xxx",
  "item_list": [
    { "type": 1, "text_item": { "text": "📝 Claude Code 处理中..." } }
  ]
}
```

---

## 不在此版本范围内

以下功能作为后续迭代考虑：
- 流式输出（边执行边推送进度）
- 多用户支持
- 文件上传处理
- 语音消息支持
- Web 管理界面
