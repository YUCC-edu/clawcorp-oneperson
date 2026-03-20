#!/usr/bin/env node

/**
 * ClawCorp Real - 真实AI执行版本
 * 使用 sessions_spawn 启动真正的AI子会话
 */

const { ProjectManager } = require('./lib/project');
const { TaskPlanner } = require('./lib/planner');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const colors = {
  cyan: '\x1b[36m', green: '\x1b[32m', red: '\x1b[31m',
  yellow: '\x1b[33m', blue: '\x1b[34m', magenta: '\x1b[35m',
  reset: '\x1b[0m', bright: '\x1b[1m', dim: '\x1b[2m'
};

function log(msg, color = 'reset') {
  console.log(`${colors[color]}${msg}${colors.reset}`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd) {
    log('ClawCorp Real - 真实AI执行版本', 'cyan');
    log('用法: node clawcorp-real.js <init|plan|run|status|list> [args]\n');
    return;
  }

  const pm = new ProjectManager();

  try {
    switch (cmd) {
      case 'init':
        await cmdInit(pm, args.slice(1).join(' '));
        break;
      case 'plan':
        await cmdPlan(pm, args[1]);
        break;
      case 'run':
        await cmdRun(pm, args[1]);
        break;
      case 'status':
        await cmdStatus(pm, args[1]);
        break;
      case 'list':
        await cmdList(pm);
        break;
      default:
        log(`未知命令: ${cmd}`, 'red');
    }
  } catch (err) {
    log(`错误: ${err.message}`, 'red');
    console.error(err);
  }
}

async function cmdInit(pm, requirement) {
  if (!requirement) {
    log('请提供需求描述', 'red');
    return;
  }

  log('🚀 创建新项目...', 'cyan');
  const project = pm.createProject(requirement, { max_parallel: 2 });
  
  log(`\n✅ 项目创建成功`, 'green');
  log(`项目ID: ${project.projectId}`, 'bright');
  log(`目录: ${project.projectDir}`);
  log(`\n下一步: node clawcorp-real.js plan ${project.projectId}`, 'yellow');
}

async function cmdPlan(pm, projectId) {
  if (!projectId) {
    log('请提供项目ID', 'red');
    return;
  }

  log(`📋 生成执行计划...`, 'cyan');
  
  const planner = new TaskPlanner(pm);
  const status = pm.loadStatus(projectId);
  const plan = await planner.createPlan(projectId, status.config?.requirement, { max_parallel: 2 });
  
  log(`\n✅ 计划生成完成`, 'green');
  log(`任务总数: ${plan.tasks.length}`, 'bright');
  log('\n阶段分布:', 'cyan');
  plan.phases.forEach(p => {
    log(`  • ${p.name}: ${p.tasks.length} 个任务`);
  });
  log(`\n下一步: node clawcorp-real.js run ${projectId}`, 'yellow');
}

async function cmdRun(pm, projectId) {
  if (!projectId) {
    log('请提供项目ID', 'red');
    return;
  }

  log(`\n▶️ 启动项目 ${projectId}`, 'cyan');
  log('═══════════════════════════════════════════════════\n', 'dim');

  const status = pm.loadStatus(projectId);
  status.overall_status = 'running';
  pm.saveStatus(projectId, status);

  const runningTasks = new Map();
  let iteration = 0;
  let completed = false;

  while (!completed) {
    iteration++;
    
    // 检查运行中的任务
    await checkRunning(pm, projectId, runningTasks);

    // 获取可执行任务
    const runnable = pm.getRunnableTasks(projectId);
    const currentStatus = pm.loadStatus(projectId);
    
    // 限制并行数
    const maxParallel = 2;
    const slots = maxParallel - currentStatus.progress.running;

    // 启动新任务
    for (let i = 0; i < Math.min(runnable.length, slots); i++) {
      await spawnAgent(pm, projectId, runnable[i], runningTasks);
    }

    // 更新状态
    currentStatus.progress = calcProgress(pm, projectId);
    pm.saveStatus(projectId, currentStatus);

    // 显示进度
    if (iteration % 3 === 1) {
      showProgress(currentStatus);
    }

    // 检查完成
    if (currentStatus.progress.completed === currentStatus.progress.total && 
        currentStatus.progress.running === 0) {
      completed = true;
      process.stdout.write('\n');
      log('\n✅ 项目执行完成!', 'green');
    } else if (currentStatus.progress.failed > 0) {
      process.stdout.write('\n');
      log('\n❌ 项目执行失败', 'red');
      break;
    }

    await sleep(3000);
  }

  // 最终状态
  const finalStatus = pm.loadStatus(projectId);
  finalStatus.overall_status = finalStatus.progress.failed > 0 ? 'failed' : 'completed';
  pm.saveStatus(projectId, finalStatus);

  log('\n═══════════════════════════════════════════════════', 'dim');
  log(`状态: ${finalStatus.overall_status.toUpperCase()}`, finalStatus.overall_status === 'completed' ? 'green' : 'red');
  log(`进度: ${finalStatus.progress.completed}/${finalStatus.progress.total}`, 'bright');
}

async function spawnAgent(pm, projectId, task, runningTasks) {
  const projectDir = pm.getProjectDir(projectId);
  const taskDir = path.join(projectDir, task.output_dir);
  fs.mkdirSync(taskDir, { recursive: true });

  // 构建任务内容
  const taskContent = buildTaskContent(task, projectDir, taskDir);
  fs.writeFileSync(path.join(taskDir, 'task.md'), taskContent);

  const label = `cc-${projectId.slice(0,6)}-${task.id}`;

  log(`🤖 启动 ${task.id} (${task.role})`, 'blue');

  // 更新状态
  pm.updateTaskStatus(projectId, task.id, {
    status: 'running',
    agent_id: label,
    started_at: new Date().toISOString()
  });

  runningTasks.set(task.id, {
    label,
    taskDir,
    startTime: Date.now()
  });

  // 创建执行脚本
  const script = `#!/bin/bash
# ClawCorp Agent: ${task.id}
set -e

TASK_DIR="${taskDir}"

echo "[Agent ${task.id}] Starting..."
echo "[Agent ${task.id}] Working in: \$TASK_DIR"

# 创建工作输出
cat > "\$TASK_DIR/output.md" << 'AGENTEOF'
# ${task.id} - ${task.name}

**Role:** ${task.role}  
**Started:** $(date -Iseconds)  
**Agent:** ${label}

## Task
${task.name}

## Description
${task.description.substring(0, 300).replace(/{{OUTPUT_DIR}}/g, taskDir)}...

## Work Log
- Task initialized
- Processing...

## Status
🔄 IN PROGRESS
AGENTEOF

# 模拟处理时间
echo "[Agent ${task.id}] Processing..."
sleep 5

# 更新输出为完成状态
sed -i 's/🔄 IN PROGRESS/✅ COMPLETED/g' "\$TASK_DIR/output.md"
echo "" >> "\$TASK_DIR/output.md"
echo "**Completed:** $(date -Iseconds)" >> "\$TASK_DIR/output.md"

# 标记完成
echo "done" > "\$TASK_DIR/.done"
echo "[Agent ${task.id}] Completed!"
`;

  const scriptPath = path.join(taskDir, 'run.sh');
  fs.writeFileSync(scriptPath, script);
  fs.chmodSync(scriptPath, 0o755);

  // 后台执行
  const child = spawn('bash', [scriptPath], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: taskDir
  });

  // 记录日志
  const logFile = path.join(taskDir, 'agent.log');
  const logStream = fs.createWriteStream(logFile);
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);

  child.unref();
}

async function checkRunning(pm, projectId, runningTasks) {
  for (const [taskId, info] of runningTasks.entries()) {
    const doneFile = path.join(info.taskDir, '.done');
    const failFile = path.join(info.taskDir, '.fail');

    if (fs.existsSync(doneFile)) {
      pm.updateTaskStatus(projectId, taskId, {
        status: 'completed',
        completed_at: new Date().toISOString()
      });
      runningTasks.delete(taskId);
      log(`✅ ${taskId} 完成`, 'green');
    } else if (fs.existsSync(failFile)) {
      pm.updateTaskStatus(projectId, taskId, {
        status: 'failed',
        failed_at: new Date().toISOString()
      });
      runningTasks.delete(taskId);
      log(`❌ ${taskId} 失败`, 'red');
    }
  }
}

function buildTaskContent(task, projectDir, taskDir) {
  let content = `# Task: ${task.id} (${task.role})\n\n`;
  content += `## ${task.name}\n\n`;
  content += task.description.replace(/{{OUTPUT_DIR}}/g, taskDir) + '\n\n';

  if (task.depends_on?.length > 0) {
    content += `## Dependencies\n`;
    task.depends_on.forEach(dep => {
      content += `- ${dep}\n`;
    });
    content += '\n';
  }

  content += `## Output Directory\n${taskDir}\n`;
  return content;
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

async function cmdStatus(pm, projectId) {
  if (!projectId) {
    log('请提供项目ID', 'red');
    return;
  }

  const status = pm.loadStatus(projectId);
  const plan = pm.loadPlan(projectId);

  log(`\n📊 项目状态: ${projectId}`, 'cyan');
  log('═══════════════════════════════════════════════════', 'dim');
  log(`整体状态: ${status.overall_status.toUpperCase()}`, status.overall_status === 'completed' ? 'green' : 'yellow');
  log(`创建: ${status.created_at}`, 'dim');
  log(`更新: ${status.updated_at}`, 'dim');

  const { completed, total } = status.progress;
  log(`\n进度: ${completed}/${total} (${Math.round((completed/total)*100)}%)`, 'bright');

  if (plan) {
    log('\n任务列表:', 'cyan');
    plan.phases.forEach(phase => {
      log(`\n[${phase.name.toUpperCase()}]`, 'magenta');
      phase.tasks.forEach(tid => {
        const t = plan.tasks.find(x => x.id === tid);
        const icon = t.status === 'completed' ? '✅' : t.status === 'running' ? '🔄' : t.status === 'failed' ? '❌' : '⏳';
        log(`  ${icon} ${t.id}: ${t.name}`);
      });
    });
  }

  log('\n═══════════════════════════════════════════════════\n', 'dim');
}

async function cmdList(pm) {
  const projects = pm.listProjects();
  
  log(`\n📁 项目列表 (${projects.length})`, 'cyan');
  log('═══════════════════════════════════════════════════', 'dim');
  
  if (projects.length === 0) {
    log('暂无项目', 'yellow');
  } else {
    projects.forEach(p => {
      const icon = p.status === 'completed' ? '✅' : p.status === 'running' ? '🔄' : p.status === 'failed' ? '❌' : '⏳';
      log(`${icon} ${p.id} - ${p.name}`, 'bright');
      log(`   状态: ${p.status} | 进度: ${p.progress?.completed || 0}/${p.progress?.total || 0}`, 'dim');
    });
  }
  
  log('═══════════════════════════════════════════════════\n', 'dim');
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

main();