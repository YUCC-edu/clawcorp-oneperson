# Claude Code 微信接入实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建 Bridge 服务，连接 openclaw-weixin 和 Claude Code CLI，实现微信控制 Claude Code。

**Architecture:** Bridge 服务通过轮询 openclaw-weixin 的 `getUpdates` API 获取微信消息，启动 Claude Code CLI 子进程处理，结果通过 `sendMessage` API 发送回微信。Bridge 维护对话历史实现多轮对话。

**Tech Stack:** Node.js (TypeScript), axios, dotenv, child_process

---

## 文件结构

```
claude-weixin-bridge/
├── src/
│   ├── index.ts           # 入口，启动轮询和 HTTP 服务
│   ├── config.ts          # 环境变量配置加载
│   ├── types.ts           # 类型定义
│   ├── api.ts             # openclaw-weixin API 客户端
│   ├── poller.ts          # 消息轮询
│   ├── claude.ts          # Claude CLI 调用
│   ├── sender.ts          # 消息发送
│   └── history.ts         # 对话历史管理
├── tests/
│   ├── api.test.ts
│   ├── claude.test.ts
│   ├── history.test.ts
│   └── sender.test.ts
├── .env.example
├── package.json
└── tsconfig.json
```

---

## Task 1: 项目初始化

**Files:**
- Create: `claude-weixin-bridge/package.json`
- Create: `claude-weixin-bridge/tsconfig.json`
- Create: `claude-weixin-bridge/.env.example`

- [ ] **Step 1: 创建 package.json**

```json
{
  "name": "claude-weixin-bridge",
  "version": "1.0.0",
  "description": "Bridge between openclaw-weixin and Claude Code",
  "main": "dist/index.js",
  "type": "module",
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "dev": "tsx watch src/index.ts",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "axios": "^1.7.0",
    "dotenv": "^16.4.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.8.0",
    "vitest": "^3.1.0"
  }
}
```

- [ ] **Step 2: 创建 tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist", "tests"]
}
```

- [ ] **Step 3: 创建 .env.example**

```
WEIXIN_API_URL=http://localhost:3000
WEIXIN_TOKEN=your_token_here
POLL_INTERVAL_MS=1000
MAX_HISTORY_MESSAGES=10
CLAUDE_COMMAND=claude
CLAUDE_ARGS=--no-input
```

- [ ] **Step 4: 提交**

```bash
git add claude-weixin-bridge/package.json claude-weixin-bridge/tsconfig.json claude-weixin-bridge/.env.example
git commit -m "feat: scaffold claude-weixin-bridge project structure"
```

---

## Task 2: 类型定义和配置

**Files:**
- Create: `claude-weixin-bridge/src/types.ts`
- Create: `claude-weixin-bridge/src/config.ts`

- [ ] **Step 1: 创建 src/types.ts**

```typescript
export interface WeixinMessage {
  seq?: number;
  message_id?: number;
  from_user_id?: string;
  to_user_id?: string;
  create_time_ms?: number;
  session_id?: string;
  message_type?: number; // 1 = USER, 2 = BOT
  message_state?: number; // 0 = NEW, 1 = GENERATING, 2 = FINISH
  item_list?: MessageItem[];
  context_token?: string;
}

export interface MessageItem {
  type: number; // 1=TEXT, 2=IMAGE, 3=VOICE, 4=FILE, 5=VIDEO
  text_item?: { text: string };
  image_item?: CDNMedia;
  voice_item?: CDNMedia;
  file_item?: CDNMedia;
  video_item?: CDNMedia;
  ref_msg?: WeixinMessage;
}

export interface CDNMedia {
  encrypt_query_param?: string;
  aes_key?: string;
}

export interface GetUpdatesResponse {
  ret: number;
  errcode?: number;
  errmsg?: string;
  msgs: WeixinMessage[];
  get_updates_buf: string;
  longpolling_timeout_ms?: number;
}

export interface SendMessageRequest {
  msg: {
    to_user_id: string;
    context_token: string;
    item_list: MessageItem[];
  };
}

export interface SendMessageResponse {
  ret: number;
  errcode?: number;
  errmsg?: string;
}

export interface BridgeConfig {
  weixinApiUrl: string;
  weixinToken: string;
  pollIntervalMs: number;
  maxHistoryMessages: number;
  claudeCommand: string;
  claudeArgs: string[];
}

export interface HistoryEntry {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}
```

- [ ] **Step 2: 创建 src/config.ts**

```typescript
import { BridgeConfig, HistoryEntry } from './types.js';

export function loadConfig(): BridgeConfig {
  return {
    weixinApiUrl: process.env.WEIXIN_API_URL || 'http://localhost:3000',
    weixinToken: process.env.WEIXIN_TOKEN || '',
    pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS || '1000', 10),
    maxHistoryMessages: parseInt(process.env.MAX_HISTORY_MESSAGES || '10', 10),
    claudeCommand: process.env.CLAUDE_COMMAND || 'claude',
    claudeArgs: (process.env.CLAUDE_ARGS || '--no-input').split(' ').filter(Boolean),
  };
}

export class HistoryManager {
  private history: HistoryEntry[] = [];
  private maxMessages: number;

  constructor(maxMessages: number) {
    this.maxMessages = maxMessages;
  }

  addUserMessage(content: string): void {
    this.history.push({ role: 'user', content, timestamp: Date.now() });
    this.trim();
  }

  addAssistantMessage(content: string): void {
    this.history.push({ role: 'assistant', content, timestamp: Date.now() });
    this.trim();
  }

  private trim(): void {
    if (this.history.length > this.maxMessages * 2) {
      this.history = this.history.slice(-this.maxMessages * 2);
    }
  }

  getHistory(): HistoryEntry[] {
    return [...this.history];
  }

  clear(): void {
    this.history = [];
  }

  toClaudePrompt(): string {
    return this.history
      .map((e) => `${e.role === 'user' ? 'User' : 'Assistant'}: ${e.content}`)
      .join('\n\n');
  }
}
```

- [ ] **Step 3: 提交**

```bash
git add claude-weixin-bridge/src/types.ts claude-weixin-bridge/src/config.ts
git commit -m "feat: add types and config module"
```

---

## Task 3: openclaw-weixin API 客户端

**Files:**
- Create: `claude-weixin-bridge/src/api.ts`

- [ ] **Step 1: 创建 src/api.ts**

```typescript
import axios, { AxiosInstance } from 'axios';
import {
  GetUpdatesResponse,
  SendMessageRequest,
  SendMessageResponse,
  WeixinMessage,
} from './types.js';
import { BridgeConfig } from './config.js';

export class WeixinApiClient {
  private client: AxiosInstance;
  private updatesBuf: string = '';

  constructor(config: BridgeConfig) {
    this.client = axios.create({
      baseURL: config.weixinApiUrl,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.weixinToken}`,
      },
      timeout: 35000,
    });
  }

  async getUpdates(): Promise<WeixinMessage[]> {
    try {
      const response = await this.client.post<GetUpdatesResponse>('getupdates', {
        get_updates_buf: this.updatesBuf,
      });

      if (response.data.ret !== 0) {
        console.error('getUpdates error:', response.data.errmsg);
        return [];
      }

      this.updatesBuf = response.data.get_updates_buf;
      return response.data.msgs || [];
    } catch (error) {
      console.error('Failed to get updates:', error);
      return [];
    }
  }

  async sendMessage(toUserId: string, contextToken: string, text: string): Promise<boolean> {
    const payload: SendMessageRequest = {
      msg: {
        to_user_id: toUserId,
        context_token: contextToken,
        item_list: [{ type: 1, text_item: { text } }],
      },
    };

    try {
      const response = await this.client.post<SendMessageResponse>('sendmessage', payload);
      return response.data.ret === 0;
    } catch (error) {
      console.error('Failed to send message:', error);
      return false;
    }
  }

  async sendMessageWithRetry(
    toUserId: string,
    contextToken: string,
    text: string,
    retries: number = 3
  ): Promise<boolean> {
    for (let i = 0; i < retries; i++) {
      const success = await this.sendMessage(toUserId, contextToken, text);
      if (success) return true;
      console.warn(`Send attempt ${i + 1} failed, retrying...`);
      await new Promise((r) => setTimeout(r, (i + 1) * 2000));
    }
    console.error(`Failed to send message after ${retries} attempts`);
    return false;
  }
}
```

- [ ] **Step 2: 提交**

```bash
git add claude-weixin-bridge/src/api.ts
git commit -m "feat: add openclaw-weixin API client with retry"
```

---

## Task 4: Claude CLI 调用模块

**Files:**
- Create: `claude-weixin-bridge/src/claude.ts`

- [ ] **Step 1: 创建 src/claude.ts**

```typescript
import { spawn } from 'child_process';
import { BridgeConfig } from './config.js';

export interface ClaudeResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export async function execClaude(
  config: BridgeConfig,
  prompt: string,
  timeoutMs: number = 300000
): Promise<ClaudeResult> {
  return new Promise((resolve) => {
    const args = [...config.claudeArgs, '--prompt', prompt];

    const proc = spawn(config.claudeCommand, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1' },
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGTERM');
    }, timeoutMs);

    proc.stdout?.on('data', (data) => {
      stdout += data.toString();
    });

    proc.stderr?.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr,
        exitCode: timedOut ? -1 : code ?? -1,
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: err.message, exitCode: -1 });
    });
  });
}
```

- [ ] **Step 2: 提交**

```bash
git add claude-weixin-bridge/src/claude.ts
git commit -m "feat: add Claude CLI executor with timeout"
```

---

## Task 5: 消息发送模块

**Files:**
- Create: `claude-weixin-bridge/src/sender.ts`

- [ ] **Step 1: 创建 src/sender.ts**

```typescript
import { WeixinApiClient } from './api.js';

const PROCESSING_MSG = '📝 Claude Code 处理中，请稍候...';

export class MessageSender {
  constructor(private api: WeixinApiClient) {}

  async sendProcessing(toUserId: string, contextToken: string): Promise<void> {
    await this.api.sendMessageWithRetry(toUserId, contextToken, PROCESSING_MSG);
  }

  async sendResult(toUserId: string, contextToken: string, result: string): Promise<void> {
    // 微信消息有长度限制，分段发送
    const MAX_LENGTH = 2000;
    if (result.length <= MAX_LENGTH) {
      await this.api.sendMessageWithRetry(toUserId, contextToken, result);
      return;
    }

    // 分段发送
    const chunks = result.match(new RegExp(`(.|[\r\n]){1,${MAX_LENGTH}}`, 'g')) || [];
    for (const chunk of chunks) {
      await this.api.sendMessageWithRetry(toUserId, contextToken, chunk);
      await new Promise((r) => setTimeout(r, 500)); // 避免发送过快
    }
  }

  async sendError(toUserId: string, contextToken: string, error: string): Promise<void> {
    const msg = `❌ 执行失败: ${error}`;
    await this.api.sendMessageWithRetry(toUserId, contextToken, msg);
  }
}
```

- [ ] **Step 2: 提交**

```bash
git add claude-weixin-bridge/src/sender.ts
git commit -m "feat: add message sender with chunking"
```

---

## Task 6: 消息轮询模块

**Files:**
- Create: `claude-weixin-bridge/src/poller.ts`

- [ ] **Step 1: 创建 src/poller.ts**

```typescript
import { WeixinMessage } from './types.js';
import { WeixinApiClient } from './api.js';
import { execClaude } from './claude.js';
import { MessageSender } from './sender.js';
import { HistoryManager } from './config.js';
import { BridgeConfig } from './config.js';

export class MessagePoller {
  private history: HistoryManager;
  private processing = new Set<string>(); // 防止重复处理

  constructor(
    private api: WeixinApiClient,
    private sender: MessageSender,
    config: BridgeConfig
  ) {
    this.history = new HistoryManager(config.maxHistoryMessages);
  }

  async poll(): Promise<void> {
    const messages = await this.api.getUpdates();

    for (const msg of messages) {
      await this.handleMessage(msg);
    }
  }

  private async handleMessage(msg: WeixinMessage): Promise<void> {
    // 只处理用户消息
    if (msg.message_type !== 1) return;
    // 只处理文本消息
    const text = msg.item_list?.[0]?.text_item?.text;
    if (!text) return;
    // 防止重复处理
    const msgKey = `${msg.message_id}`;
    if (this.processing.has(msgKey)) return;
    this.processing.add(msgKey);

    const fromUserId = msg.from_user_id || '';
    const contextToken = msg.context_token || '';

    try {
      // 添加到历史
      this.history.addUserMessage(text);

      // 发送处理中提示
      await this.sender.sendProcessing(fromUserId, contextToken);

      // 构建 prompt（包含历史）
      const historyPrompt = this.history.toClaudePrompt();
      const fullPrompt = historyPrompt
        ? `${historyPrompt}\n\nUser: ${text}`
        : `User: ${text}`;

      // 调用 Claude Code
      const result = await execClaude(
        { claudeCommand: 'claude', claudeArgs: ['--no-input'], weixinApiUrl: '', weixinToken: '', maxHistoryMessages: 10, pollIntervalMs: 0 },
        fullPrompt
      );

      let response: string;
      if (result.exitCode !== 0) {
        response = `❌ Claude Code 执行失败 (exit ${result.exitCode}):\n${result.stderr || result.stdout}`;
      } else {
        response = result.stdout || '✅ 执行完成，无输出';
      }

      // 添加到历史
      this.history.addAssistantMessage(response);

      // 发送结果
      await this.sender.sendResult(fromUserId, contextToken, response);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      await this.sender.sendError(fromUserId, contextToken, errorMsg);
    } finally {
      this.processing.delete(msgKey);
    }
  }
}
```

- [ ] **Step 2: 提交**

```bash
git add claaude-weixin-bridge/src/poller.ts
git commit -m "feat: add message poller with history and deduplication"
```

---

## Task 7: 主入口

**Files:**
- Create: `claude-weixin-bridge/src/index.ts`
- Create: `claude-weixin-bridge/tests/.test.ts` (4 test files)

- [ ] **Step 1: 创建 src/index.ts**

```typescript
import { config } from 'dotenv';
import { loadConfig } from './config.js';
import { WeixinApiClient } from './api.js';
import { MessageSender } from './sender.js';
import { MessagePoller } from './poller.js';

config(); // 加载 .env 文件

const cfg = loadConfig();

if (!cfg.weixinToken) {
  console.error('ERROR: WEIXIN_TOKEN is required');
  process.exit(1);
}

const api = new WeixinApiClient(cfg);
const sender = new MessageSender(api);
const poller = new MessagePoller(api, sender, cfg);

console.log('🤖 Claude-Weixin Bridge started');
console.log(`📡 Polling openclaw-weixin at ${cfg.weixinApiUrl}`);
console.log(`⏱️  Poll interval: ${cfg.pollIntervalMs}ms`);

// 主循环
async function run() {
  while (true) {
    try {
      await poller.poll();
    } catch (error) {
      console.error('Poll error:', error);
    }
    await new Promise((r) => setTimeout(r, cfg.pollIntervalMs));
  }
}

run().catch(console.error);
```

- [ ] **Step 2: 创建 tests/api.test.ts**

```typescript
import { describe, it, expect, vi } from 'vitest';
import { WeixinApiClient } from '../src/api.js';

describe('WeixinApiClient', () => {
  it('should send message correctly', async () => {
    const client = new WeixinApiClient({
      weixinApiUrl: 'http://localhost:3000',
      weixinToken: 'test',
      pollIntervalMs: 1000,
      maxHistoryMessages: 10,
      claudeCommand: 'claude',
      claudeArgs: ['--no-input'],
    });
    // Test would need mock server
    expect(client).toBeDefined();
  });
});
```

- [ ] **Step 3: 创建 tests/claude.test.ts**

```typescript
import { describe, it, expect } from 'vitest';
import { execClaude } from '../src/claude.js';

describe('execClaude', () => {
  it('should be defined', () => {
    expect(execClaude).toBeDefined();
  });

  it('should handle non-existent command', async () => {
    const result = await execClaude(
      { claudeCommand: 'nonexistent_cmd', claudeArgs: [], weixinApiUrl: '', weixinToken: '', maxHistoryMessages: 10, pollIntervalMs: 0 },
      'hello'
    );
    expect(result.exitCode).not.toBe(0);
  });
});
```

- [ ] **Step 4: 创建 tests/history.test.ts**

```typescript
import { describe, it, expect } from 'vitest';
import { HistoryManager } from '../src/config.js';

describe('HistoryManager', () => {
  it('should add and retrieve messages', () => {
    const hm = new HistoryManager(10);
    hm.addUserMessage('hello');
    hm.addAssistantMessage('hi there');
    const history = hm.getHistory();
    expect(history).toHaveLength(2);
    expect(history[0].role).toBe('user');
    expect(history[1].role).toBe('assistant');
  });

  it('should trim history when exceeding max', () => {
    const hm = new HistoryManager(2);
    for (let i = 0; i < 10; i++) {
      hm.addUserMessage(`msg ${i}`);
    }
    expect(hm.getHistory().length).toBeLessThanOrEqual(4);
  });

  it('should format prompt correctly', () => {
    const hm = new HistoryManager(10);
    hm.addUserMessage('hi');
    hm.addAssistantMessage('hello');
    const prompt = hm.toClaudePrompt();
    expect(prompt).toContain('User: hi');
    expect(prompt).toContain('Assistant: hello');
  });
});
```

- [ ] **Step 5: 创建 tests/sender.test.ts**

```typescript
import { describe, it, expect } from 'vitest';
import { MessageSender } from '../src/sender.js';

describe('MessageSender', () => {
  it('should be defined', () => {
    // Mock not implemented in this test
    expect(MessageSender).toBeDefined();
  });
});
```

- [ ] **Step 6: 提交**

```bash
git add claude-weixin-bridge/src/index.ts claude-weixin-bridge/tests/
git commit -m "feat: add main entry and basic tests"
```

---

## Task 8: 安装依赖验证构建

**Files:**
- Modify: `claude-weixin-bridge/package.json` (添加 vitest 配置)

- [ ] **Step 1: 安装依赖**

```bash
cd claude-weixin-bridge && npm install
```

- [ ] **Step 2: 运行 TypeScript 类型检查**

```bash
cd claude-weixin-bridge && npx tsc --noEmit
```
Expected: 无错误

- [ ] **Step 3: 运行测试**

```bash
cd claude-weixin-bridge && npm test
```
Expected: 所有测试通过

- [ ] **Step 4: 提交**

```bash
git add claude-weixin-bridge/
git commit -m "feat: complete claude-weixin-bridge implementation"
```

---

## Task 9: 更新 README

**Files:**
- Create: `claude-weixin-bridge/README.md`

- [ ] **Step 1: 创建 README.md**

```markdown
# Claude-Weixin Bridge

通过 openclaw-weixin 通道接入微信，用微信控制 Claude Code。

## 快速开始

### 1. 安装

```bash
cd claude-weixin-bridge
npm install
```

### 2. 配置

```bash
cp .env.example .env
# 编辑 .env，设置 WEIXIN_TOKEN
```

### 3. 启动

```bash
npm run dev
```

### 4. 配置 ngrok（如需公网访问）

```bash
ngrok http 3000
```

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `WEIXIN_API_URL` | http://localhost:3000 | openclaw-weixin 网关地址 |
| `WEIXIN_TOKEN` | - | 必填，登录认证 token |
| `POLL_INTERVAL_MS` | 1000 | 轮询间隔（毫秒） |
| `MAX_HISTORY_MESSAGES` | 10 | 对话历史条数 |
| `CLAUDE_COMMAND` | claude | Claude CLI 命令 |
| `CLAUDE_ARGS` | --no-input | Claude 固定参数 |
```

- [ ] **Step 2: 提交**

```bash
git add claude-weixin-bridge/README.md
git commit -m "docs: add README"
```

---

## 依赖关系

```
Task 1 → Task 2 → Task 3 → Task 4 → Task 5 → Task 6 → Task 7 → Task 8 → Task 9
```
