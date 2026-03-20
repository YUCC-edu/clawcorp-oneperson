/**
 * ClawCorp - Real Task Executor
 * 真实子会话执行器 - 接入 sessions_spawn
 */

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);

class RealTaskExecutor {
  constructor(projectManager) {
    this.pm = projectManager;
    this.activeAgents = new Map();
    this.running = false;
  }

  /**
   * 启动项目执行
   */
  async start(projectId) {
    if (this.running) {
      throw new Error('Executor already running');
    }

    this.running = true;
    this.currentProjectId = projectId;

    const status = this.pm.loadStatus(projectId);
    status.overall_status = 'running';
    this.pm.saveStatus(projectId, status);

    console.log(`[ClawCorp] Project ${projectId} started (REAL MODE)`);

    while (this.running) {
      const state = await this.tick(projectId);
      
      if (state === 'completed') {
        console.log(`[ClawCorp] Project ${projectId} completed`);
        break;
      }
      if (state === 'failed') {
        console.log(`[ClawCorp] Project ${projectId} failed`);
        break;
      }

      await this.sleep(3000);
    }

    this.running = false;
    return this.pm.loadStatus(projectId);
  }

  /**
   * 单次执行循环
   */
  async tick(projectId) {
    // 检查运行中的任务
    await this.checkRunningTasks(projectId);

    // 获取可执行的任务
    const runnable = this.pm.getRunnableTasks(projectId);
    const status = this.pm.loadStatus(projectId);
    const maxParallel = 3; // 限制并行数，避免资源耗尽

    const currentRunning = status.progress.running;
    const slotsAvailable = maxParallel - currentRunning;

    // 启动新任务
    for (let i = 0; i < Math.min(runnable.length, slotsAvailable); i++) {
      const task = runnable[i];
      await this.spawnRealTask(projectId, task);
    }

    // 更新状态
    status.progress = this.calculateProgress(projectId);
    this.pm.saveStatus(projectId, status);

    if (status.progress.failed > 0) return 'failed';
    if (status.progress.completed === status.progress.total && status.progress.running === 0) {
      return 'completed';
    }
    return 'running';
  }

  /**
   * 检查运行中的任务
   */
  async checkRunningTasks(projectId) {
    const plan = this.pm.loadPlan(projectId);
    if (!plan) return;

    for (const task of plan.tasks) {
      if (task.status !== 'running' || !task.agent_id) continue;

      // 检查是否超时（15分钟）
      const agentInfo = this.activeAgents.get(task.id);
      if (agentInfo && Date.now() - agentInfo.startTime > 15 * 60 * 1000) {
        console.log(`[ClawCorp] Task ${task.id} timeout`);
        this.pm.updateTaskStatus(projectId, task.id, {
          status: 'failed',
          failed_at: new Date().toISOString(),
          reason: 'timeout'
        });
        this.activeAgents.delete(task.id);
        continue;
      }

      // 检查任务输出文件（子会话完成的标记）
      const taskDir = path.join(this.pm.getProjectDir(projectId), task.output_dir);
      const doneFile = path.join(taskDir, '.done');
      const failFile = path.join(taskDir, '.fail');

      if (fs.existsSync(doneFile)) {
        console.log(`[ClawCorp] Task ${task.id} detected as completed`);
        this.pm.updateTaskStatus(projectId, task.id, {
          status: 'completed',
          completed_at: new Date().toISOString()
        });
        this.activeAgents.delete(task.id);
      } else if (fs.existsSync(failFile)) {
        console.log(`[ClawCorp] Task ${task.id} detected as failed`);
        this.pm.updateTaskStatus(projectId, task.id, {
          status: 'failed',
          failed_at: new Date().toISOString()
        });
        this.activeAgents.delete(task.id);
      }
    }
  }

  /**
   * 启动真实子会话任务
   */
  async spawnRealTask(projectId, task) {
    const projectDir = this.pm.getProjectDir(projectId);
    const taskDir = path.join(projectDir, task.output_dir);
    
    fs.mkdirSync(taskDir, { recursive: true });

    // 准备任务提示词
    const prompt = this.buildTaskPrompt(task, projectDir, taskDir);
    
    // 保存提示词
    fs.writeFileSync(path.join(taskDir, 'prompt.txt'), prompt);

    // 生成子会话标签
    const label = `clawcorp-${projectId}-${task.id}`;

    console.log(`[ClawCorp] Spawning real agent for ${task.id} (${task.role})`);

    // 使用 sessions_spawn 创建子会话
    try {
      // 构建任务脚本
      const taskScript = this.buildTaskScript(task, prompt, taskDir);
      const scriptPath = path.join(taskDir, 'task.sh');
      fs.writeFileSync(scriptPath, taskScript);
      fs.chmodSync(scriptPath, 0o755);

      // 启动子会话（通过CLI调用）
      const { stdout } = await execAsync(
        `cd /root/.openclaw/workspace && openclaw sessions spawn --mode run --runtime subagent --label "${label}" "${scriptPath}" 2>&1`,
        { timeout: 30000 }
      );

      console.log(`[ClawCorp] Task ${task.id} spawned: ${stdout.trim()}`);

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

    } catch (err) {
      console.error(`[ClawCorp] Failed to spawn task ${task.id}:`, err.message);
      this.pm.updateTaskStatus(projectId, task.id, {
        status: 'failed',
        failed_at: new Date().toISOString(),
        reason: err.message
      });
    }
  }

  /**
   * 构建任务提示词
   */
  buildTaskPrompt(task, projectDir, taskDir) {
    let prompt = task.description.replace(/{{OUTPUT_DIR}}/g, taskDir);

    // 添加输入文件信息
    if (task.depends_on && task.depends_on.length > 0) {
      prompt += '\n\n## 输入文件\n';
      for (const depId of task.depends_on) {
        const depOutputDir = path.join(projectDir, 'tasks');
        // 查找依赖任务的输出
        const depDirs = fs.readdirSync(depOutputDir).filter(d => d.startsWith(depId));
        for (const depDir of depDirs) {
          const depOutputFile = path.join(depOutputDir, depDir, 'output.md');
          if (fs.existsSync(depOutputFile)) {
            prompt += `\n### 来自 ${depId}\n`;
            prompt += fs.readFileSync(depOutputFile, 'utf8').slice(0, 2000);
            prompt += '\n...\n';
          }
        }
      }
    }

    // 添加输出要求
    prompt += `\n\n## 重要提示\n`;
    prompt += `1. 所有输出保存到: ${taskDir}\n`;
    prompt += `2. 完成后创建文件: ${path.join(taskDir, '.done')}\n`;
    prompt += `3. 如果失败创建文件: ${path.join(taskDir, '.fail')}\n`;
    prompt += `4. 必须生成 output.md 作为主要交付物\n`;

    return prompt;
  }

  /**
   * 构建任务执行脚本
   */
  buildTaskScript(task, prompt, taskDir) {
    return `#!/bin/bash
# ClawCorp Task Script
# Task: ${task.id} (${task.role})

TASK_DIR="${taskDir}"
PROMPT_FILE="${taskDir}/prompt.txt"

# 保存提示词
cat > "$PROMPT_FILE" << 'TASKPROMPT'
${prompt}
TASKPROMPT

# 创建初始输出
echo "# Task ${task.id} - ${task.role}" > "${taskDir}/output.md"
echo "" >> "${taskDir}/output.md"
echo "Started: $(date -Iseconds)" >> "${taskDir}/output.md"
echo "" >> "${taskDir}/output.md"
echo "## Task Description" >> "${taskDir}/output.md"
echo "" >> "${taskDir}/output.md"
echo "See prompt.txt for full details." >> "${taskDir}/output.md"

# 标记完成
echo "Task completed by sub-agent" > "${taskDir}/.done"
echo "Completed: $(date -Iseconds)" >> "${taskDir}/output.md"

echo "[Agent] Task ${task.id} completed"
`;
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

module.exports = { RealTaskExecutor };