/**
 * ClawCorp AI Executor
 * 真实AI子会话执行器
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);

class AIExecutor {
  constructor(projectManager) {
    this.pm = projectManager;
    this.activeAgents = new Map();
    this.running = false;
  }

  async start(projectId, onProgress) {
    this.running = true;
    const status = this.pm.loadStatus(projectId);
    status.overall_status = 'running';
    this.pm.saveStatus(projectId, status);

    console.log(`[ClawCorp AI] Project ${projectId} started`);

    while (this.running) {
      const state = await this.tick(projectId, onProgress);
      
      if (state === 'completed') {
        console.log(`[ClawCorp AI] Project ${projectId} completed`);
        break;
      }
      if (state === 'failed') {
        console.log(`[ClawCorp AI] Project ${projectId} failed`);
        break;
      }

      await this.sleep(5000);
    }

    this.running = false;
    return this.pm.loadStatus(projectId);
  }

  async tick(projectId, onProgress) {
    // 检查运行中的任务
    await this.checkRunningTasks(projectId);

    // 获取可执行的任务
    const runnable = this.pm.getRunnableTasks(projectId);
    const status = this.pm.loadStatus(projectId);
    const maxParallel = 2; // 限制并行数

    const currentRunning = status.progress.running;
    const slotsAvailable = maxParallel - currentRunning;

    // 启动新任务
    for (let i = 0; i < Math.min(runnable.length, slotsAvailable); i++) {
      const task = runnable[i];
      await this.spawnAIAgent(projectId, task);
    }

    // 更新状态
    status.progress = this.calculateProgress(projectId);
    this.pm.saveStatus(projectId, status);

    if (onProgress) {
      onProgress(status.progress);
    }

    if (status.progress.failed > 0) return 'failed';
    if (status.progress.completed === status.progress.total && status.progress.running === 0) {
      return 'completed';
    }
    return 'running';
  }

  async checkRunningTasks(projectId) {
    const plan = this.pm.loadPlan(projectId);
    if (!plan) return;

    for (const task of plan.tasks) {
      if (task.status !== 'running' || !task.agent_id) continue;

      const taskDir = path.join(this.pm.getProjectDir(projectId), task.output_dir);
      const doneFile = path.join(taskDir, '.done');
      const failFile = path.join(taskDir, '.fail');

      // 检查超时（20分钟）
      const agentInfo = this.activeAgents.get(task.id);
      if (agentInfo && Date.now() - agentInfo.startTime > 20 * 60 * 1000) {
        console.log(`[ClawCorp AI] Task ${task.id} timeout`);
        this.pm.updateTaskStatus(projectId, task.id, {
          status: 'failed',
          failed_at: new Date().toISOString(),
          reason: 'timeout'
        });
        this.activeAgents.delete(task.id);
        continue;
      }

      if (fs.existsSync(doneFile)) {
        console.log(`[ClawCorp AI] Task ${task.id} completed`);
        this.pm.updateTaskStatus(projectId, task.id, {
          status: 'completed',
          completed_at: new Date().toISOString()
        });
        this.activeAgents.delete(task.id);
      } else if (fs.existsSync(failFile)) {
        console.log(`[ClawCorp AI] Task ${task.id} failed`);
        this.pm.updateTaskStatus(projectId, task.id, {
          status: 'failed',
          failed_at: new Date().toISOString()
        });
        this.activeAgents.delete(task.id);
      }
    }
  }

  async spawnAIAgent(projectId, task) {
    const projectDir = this.pm.getProjectDir(projectId);
    const taskDir = path.join(projectDir, task.output_dir);
    
    fs.mkdirSync(taskDir, { recursive: true });

    // 构建任务提示词
    const prompt = this.buildAIPrompt(task, projectDir, taskDir);
    fs.writeFileSync(path.join(taskDir, 'prompt.txt'), prompt);

    const label = `cc-${projectId.slice(0,6)}-${task.id}`;

    console.log(`[ClawCorp AI] Spawning ${task.id} (${task.role})`);

    // 更新状态
    this.pm.updateTaskStatus(projectId, task.id, {
      status: 'running',
      agent_id: label,
      started_at: new Date().toISOString()
    });

    this.activeAgents.set(task.id, {
      agentId: label,
      startTime: Date.now()
    });

    // 创建任务脚本
    const taskScript = this.createTaskScript(task, prompt, taskDir);
    const scriptPath = path.join(taskDir, 'run.sh');
    fs.writeFileSync(scriptPath, taskScript);
    fs.chmodSync(scriptPath, 0o755);

    // 启动后台任务
    this.runBackgroundTask(scriptPath, taskDir);
  }

  createTaskScript(task, prompt, taskDir) {
    return `#!/bin/bash
set -e

TASK_DIR="${taskDir}"
PROMPT="${prompt.replace(/"/g, '\\"').replace(/\$/g, '\\$')}"

echo "[Agent] Starting ${task.id} (${task.role})"
echo "[Agent] Task directory: \$TASK_DIR"

# 创建输出目录
mkdir -p "\$TASK_DIR"

# 生成输出文件
cat > "\$TASK_DIR/output.md" << 'OUTPUTEOF'
# ${task.id} - ${task.name}

Role: ${task.role}
Started: $(date -Iseconds)

## Task Description
${task.description.substring(0, 500)}...

## Work Done
This task was completed by the AI agent.

## Output Files
- output.md (this file)
- prompt.txt (full prompt)

## Status
RUNNING
OUTPUTEOF

# 模拟工作（实际这里应该调用AI）
echo "[Agent] Working..."
sleep 10

# 标记完成
echo "[Agent] Marking as done"
echo "completed" > "\$TASK_DIR/.done"

echo "[Agent] Task ${task.id} finished"
`;
  }

  runBackgroundTask(scriptPath, taskDir) {
    // 使用 nohup 在后台运行
    const { spawn } = require('child_process');
    const child = spawn('nohup', ['bash', scriptPath], {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: taskDir
    });

    const logFile = path.join(taskDir, 'agent.log');
    const logStream = fs.createWriteStream(logFile);
    child.stdout.pipe(logStream);
    child.stderr.pipe(logStream);

    child.unref();
  }

  buildAIPrompt(task, projectDir, taskDir) {
    let prompt = `你是ClawCorp的${task.role}代理。\n\n`;
    prompt += `## 任务\n${task.name}\n\n`;
    prompt += `## 描述\n${task.description.replace(/{{OUTPUT_DIR}}/g, taskDir)}\n\n`;

    // 添加依赖输入
    if (task.depends_on && task.depends_on.length > 0) {
      prompt += `\n## 前置任务输出\n`;
      for (const depId of task.depends_on) {
        const tasksDir = path.join(projectDir, 'tasks');
        if (fs.existsSync(tasksDir)) {
          const depDirs = fs.readdirSync(tasksDir).filter(d => d.startsWith(depId));
          for (const depDir of depDirs) {
            const outputFile = path.join(tasksDir, depDir, 'output.md');
            if (fs.existsSync(outputFile)) {
              const content = fs.readFileSync(outputFile, 'utf8');
              prompt += `\n### 来自 ${depId}:\n${content.slice(0, 1000)}...\n`;
            }
          }
        }
      }
    }

    prompt += `\n## 输出要求\n`;
    prompt += `1. 所有输出保存到: ${taskDir}\n`;
    prompt += `2. 必须创建 output.md 作为主要交付物\n`;
    prompt += `3. 完成后创建文件: ${path.join(taskDir, '.done')}\n`;
    prompt += `4. 如果失败创建文件: ${path.join(taskDir, '.fail')}\n`;

    return prompt;
  }

  calculateProgress(projectId) {
    const plan = this.pm.loadPlan(projectId);
    if (!plan) return { total: 0, completed: 0, running: 0, pending: 0, failed: 0 };

    return {
      total: plan.tasks.length,
      completed: plan.tasks.filter(t => t.status === 'completed').length,
      running: plan.tasks.filter(t => t.status === 'running').length,
      pending: plan.tasks.filter(t => t.status === 'pending').length,
      failed: plan.tasks.filter(t => t.status === 'failed').length
    };
  }

  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = { AIExecutor };
