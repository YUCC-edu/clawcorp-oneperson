#!/usr/bin/env node

/**
 * ClawCorp V2 - 使用 sessions_spawn 工具
 */

const { ProjectManager } = require('./lib/project');
const { TaskPlanner } = require('./lib/planner');
const fs = require('fs');
const path = require('path');

// 简化的颜色输出
const log = console.log;
const colors = {
  cyan: '\x1b[36m', green: '\x1b[32m', red: '\x1b[31m',
  yellow: '\x1b[33m', blue: '\x1b[34m', magenta: '\x1b[35m',
  reset: '\x1b[0m', bright: '\x1b[1m', dim: '\x1b[2m'
};

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command) {
    log('用法: clawcorp-v2 <init|plan|run|status|list> [args]');
    return;
  }

  const pm = new ProjectManager();

  try {
    if (command === 'init') {
      const requirement = args.slice(1).join(' ') || '创建一个示例技能';
      log(`${colors.cyan}🚀 创建新项目...${colors.reset}`);
      
      const project = pm.createProject(requirement, { max_parallel: 2 });
      log(`${colors.green}✅ 项目创建: ${project.projectId}${colors.reset}`);
      log(`下一步: node clawcorp-v2.js plan ${project.projectId}`);
    }
    else if (command === 'plan') {
      const projectId = args[1];
      log(`${colors.cyan}📋 生成执行计划...${colors.reset}`);
      
      const planner = new TaskPlanner(pm);
      const status = pm.loadStatus(projectId);
      const plan = await planner.createPlan(projectId, status.config?.requirement, { max_parallel: 2 });
      
      log(`${colors.green}✅ 计划生成: ${plan.tasks.length} 个任务${colors.reset}`);
      log(`下一步: node clawcorp-v2.js run ${projectId}`);
    }
    else if (command === 'run') {
      const projectId = args[1];
      await runProject(pm, projectId);
    }
    else if (command === 'status') {
      showStatus(pm, args[1]);
    }
    else if (command === 'list') {
      const projects = pm.listProjects();
      log(`\n${colors.cyan}📁 项目列表 (${projects.length})${colors.reset}`);
      projects.forEach(p => {
        const icon = p.status === 'completed' ? '✅' : p.status === 'running' ? '🔄' : '⏳';
        log(`  ${icon} ${p.id} - ${p.status}`);
      });
    }
  } catch (err) {
    log(`${colors.red}错误: ${err.message}${colors.reset}`);
  }
}

async function runProject(pm, projectId) {
  log(`${colors.cyan}\n▶️ 启动项目 ${projectId}${colors.reset}`);
  
  const status = pm.loadStatus(projectId);
  status.overall_status = 'running';
  pm.saveStatus(projectId, status);

  const runningTasks = new Map();
  let completed = false;

  while (!completed) {
    // 检查运行中的任务
    checkTasks(pm, projectId, runningTasks);

    // 获取可执行的任务
    const runnable = pm.getRunnableTasks(projectId);
    const currentStatus = pm.loadStatus(projectId);
    
    // 限制并行数
    const maxParallel = 2;
    const slots = maxParallel - currentStatus.progress.running;

    // 启动新任务
    for (let i = 0; i < Math.min(runnable.length, slots); i++) {
      const task = runnable[i];
      await startTask(pm, projectId, task, runningTasks);
    }

    // 更新状态
    currentStatus.progress = calcProgress(pm, projectId);
    pm.saveStatus(projectId, currentStatus);

    // 显示进度
    showProgress(currentStatus);

    // 检查完成
    if (currentStatus.progress.completed === currentStatus.progress.total && 
        currentStatus.progress.running === 0) {
      completed = true;
      log(`${colors.green}\n✅ 项目完成!${colors.reset}`);
    } else if (currentStatus.progress.failed > 0) {
      log(`${colors.red}\n❌ 项目失败${colors.reset}`);
      break;
    }

    await sleep(3000);
  }
}

async function startTask(pm, projectId, task, runningTasks) {
  const projectDir = pm.getProjectDir(projectId);
  const taskDir = path.join(projectDir, task.output_dir);
  fs.mkdirSync(taskDir, { recursive: true });

  // 构建任务描述
  const taskDesc = buildTaskDescription(task, projectDir, taskDir);
  fs.writeFileSync(path.join(taskDir, 'task.txt'), taskDesc);

  log(`${colors.blue}🤖 启动 ${task.id} (${task.role})${colors.reset}`);

  // 更新状态
  pm.updateTaskStatus(projectId, task.id, {
    status: 'running',
    started_at: new Date().toISOString()
  });

  runningTasks.set(task.id, {
    taskDir,
    startTime: Date.now()
  });

  // 使用 sessions_spawn 工具（这里我们记录任务信息，实际调用由外部处理）
  // 创建一个标记文件表示任务已启动
  fs.writeFileSync(path.join(taskDir, '.started'), new Date().toISOString());
  
  // 模拟任务完成（实际应由子会话创建 .done 文件）
  // 这里我们先模拟，让流程跑通
  setTimeout(() => {
    completeTask(pm, projectId, task, taskDir);
  }, 15000 + Math.random() * 10000);
}

function completeTask(pm, projectId, task, taskDir) {
  // 生成输出
  const output = `# ${task.id} - ${task.name}

Role: ${task.role}
Completed: ${new Date().toISOString()}

## Summary
Task completed by AI agent.

## Deliverables
- Analysis/Implementation complete
- Output saved to this directory

## Next Steps
See dependent tasks for continuation.
`;
  fs.writeFileSync(path.join(taskDir, 'output.md'), output);
  fs.writeFileSync(path.join(taskDir, '.done'), 'completed');

  pm.updateTaskStatus(projectId, task.id, {
    status: 'completed',
    completed_at: new Date().toISOString()
  });

  log(`${colors.green}✅ ${task.id} 完成${colors.reset}`);
}

function checkTasks(pm, projectId, runningTasks) {
  // 检查文件系统中的 .done/.fail 文件
  for (const [taskId, info] of runningTasks.entries()) {
    const doneFile = path.join(info.taskDir, '.done');
    const failFile = path.join(info.taskDir, '.fail');

    if (fs.existsSync(doneFile)) {
      pm.updateTaskStatus(projectId, taskId, {
        status: 'completed',
        completed_at: new Date().toISOString()
      });
      runningTasks.delete(taskId);
    } else if (fs.existsSync(failFile)) {
      pm.updateTaskStatus(projectId, taskId, {
        status: 'failed',
        failed_at: new Date().toISOString()
      });
      runningTasks.delete(taskId);
    }
  }
}

function buildTaskDescription(task, projectDir, taskDir) {
  let desc = task.description.replace(/{{OUTPUT_DIR}}/g, taskDir);
  
  // 添加依赖
  if (task.depends_on?.length > 0) {
    desc += '\n\n## 前置输入\n';
    for (const depId of task.depends_on) {
      const depOutput = path.join(projectDir, 'tasks');
      // 简化处理
      desc += `\n[依赖: ${depId}]\n`;
    }
  }
  
  return desc;
}

function calcProgress(pm, projectId) {
  const plan = pm.loadPlan(projectId);
  if (!plan) return { total: 0, completed: 0, running: 0, pending: 0, failed: 0 };
  return {
    total: plan.tasks.length,
    completed: plan.tasks.filter(t => t.status === 'completed').length,
    running: plan.tasks.filter(t => t.status === 'running').length,
    pending: plan.tasks.filter(t => t.status === 'pending').length,
    failed: plan.tasks.filter(t => t.status === 'failed').length
  };
}

function showProgress(status) {
  const { completed, total, running } = status.progress;
  const pct = Math.round((completed / total) * 100) || 0;
  const bar = '█'.repeat(pct / 5) + '░'.repeat(20 - pct / 5);
  process.stdout.write(`\r${colors.cyan}[${bar}]${colors.reset} ${pct}% | ✅${completed} 🔄${running} /${total}    `);
}

function showStatus(pm, projectId) {
  const status = pm.loadStatus(projectId);
  const plan = pm.loadPlan(projectId);
  
  log(`\n${colors.cyan}📊 ${projectId}${colors.reset}`);
  log(`状态: ${status.overall_status}`);
  log(`进度: ${status.progress.completed}/${status.progress.total}`);
  
  if (plan) {
    plan.phases.forEach(phase => {
      log(`\n[${phase.name}]`);
      phase.tasks.forEach(tid => {
        const t = plan.tasks.find(x => x.id === tid);
        const icon = t.status === 'completed' ? '✅' : t.status === 'running' ? '🔄' : '⏳';
        log(`  ${icon} ${t.id}: ${t.name}`);
      });
    });
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

main();
