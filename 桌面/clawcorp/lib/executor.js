/**
 * ClawCorp - Task Executor
 * 任务执行模块：子会话管理、依赖协调、状态监控
 */

const fs = require('fs');
const path = require('path');

class TaskExecutor {
  constructor(projectManager) {
    this.pm = projectManager;
    this.activeAgents = new Map();
    this.running = false;
    this.pendingCompletions = [];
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

    console.log(`[ClawCorp] Project ${projectId} started`);

    // 启动后台任务完成模拟器
    this.startCompletionSimulator(projectId);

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

      await this.sleep(2000);
    }

    this.running = false;
    return this.pm.loadStatus(projectId);
  }

  /**
   * 启动任务完成模拟器（后台处理pendingCompletions）
   */
  startCompletionSimulator(projectId) {
    const simulator = setInterval(() => {
      if (!this.running) {
        clearInterval(simulator);
        return;
      }

      // 处理待完成的任务
      while (this.pendingCompletions.length > 0) {
        const { taskId, agentId, taskDir } = this.pendingCompletions.shift();
        this.completeTask(projectId, taskId, agentId, taskDir);
      }
    }, 1000);
  }

  /**
   * 单次执行循环
   */
  async tick(projectId) {
    const runnable = this.pm.getRunnableTasks(projectId);
    const status = this.pm.loadStatus(projectId);
    const maxParallel = 5;

    const currentRunning = status.progress.running;
    const slotsAvailable = maxParallel - currentRunning;

    // 启动新任务
    for (let i = 0; i < Math.min(runnable.length, slotsAvailable); i++) {
      const task = runnable[i];
      await this.spawnTask(projectId, task);
    }

    // 更新并返回状态
    status.progress = this.calculateProgress(projectId);
    this.pm.saveStatus(projectId, status);

    if (status.progress.failed > 0) return 'failed';
    if (status.progress.completed === status.progress.total && status.progress.running === 0) {
      return 'completed';
    }
    return 'running';
  }

  async spawnTask(projectId, task) {
    const projectDir = this.pm.getProjectDir(projectId);
    const taskDir = path.join(projectDir, task.output_dir);
    
    fs.mkdirSync(taskDir, { recursive: true });

    const agentId = `clawcorp-${projectId}-${task.id}-${Date.now()}`;
    
    const taskInfo = {
      agentId,
      projectId,
      taskId: task.id,
      role: task.role,
      description: task.description,
      outputDir: taskDir,
      startedAt: new Date().toISOString()
    };
    
    fs.writeFileSync(
      path.join(taskDir, 'task.json'),
      JSON.stringify(taskInfo, null, 2)
    );

    this.pm.updateTaskStatus(projectId, task.id, {
      status: 'running',
      agent_id: agentId,
      started_at: taskInfo.startedAt
    });

    this.activeAgents.set(task.id, {
      agentId,
      startTime: Date.now()
    });

    console.log(`[ClawCorp] Task ${task.id} started (${task.role})`);
    
    // 模拟任务执行时间（10-25秒）
    const duration = 10000 + Math.random() * 15000;
    setTimeout(() => {
      this.pendingCompletions.push({ taskId: task.id, agentId, taskDir });
    }, duration);
  }

  completeTask(projectId, taskId, agentId, taskDir) {
    // 生成输出
    const task = this.pm.loadPlan(projectId).tasks.find(t => t.id === taskId);
    const output = `# Task Output: ${taskId}

Agent: ${agentId}
Role: ${task?.role || 'unknown'}
Completed: ${new Date().toISOString()}

## Summary
Task completed successfully.

## Deliverables
- ${task?.role === 'researcher' ? 'Research report with findings and recommendations' : ''}
- ${task?.role === 'architect' ? 'Architecture design and interface definitions' : ''}
- ${task?.role === 'engineer' ? 'Implementation code and unit tests' : ''}
- ${task?.role === 'tester' ? 'Test cases and coverage report' : ''}
- ${task?.role === 'optimizer' ? 'Optimized code and performance benchmarks' : ''}
- ${task?.role === 'auditor' ? 'Audit report and security assessment' : ''}
- ${task?.role === 'deliver' ? 'Final deliverables and documentation' : ''}

## Status
✅ COMPLETED
`;

    fs.writeFileSync(path.join(taskDir, 'output.md'), output);
    
    this.pm.updateTaskStatus(projectId, taskId, {
      status: 'completed',
      completed_at: new Date().toISOString()
    });
    
    this.activeAgents.delete(taskId);
    console.log(`[ClawCorp] Task ${taskId} completed (${task?.role})`);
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

module.exports = { TaskExecutor };
