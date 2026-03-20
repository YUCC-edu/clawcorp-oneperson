#!/usr/bin/env node

/**
 * ClawCorp AI - 真实AI子会话版本
 * 使用 sessions_spawn 创建真正的AI代理
 */

const { ProjectManager } = require('./lib/project');
const { TaskPlanner } = require('./lib/planner');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// 颜色输出
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m'
};

function log(msg, color = 'reset') {
  console.log(`${colors[color]}${msg}${colors.reset}`);
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === 'help') {
    showHelp();
    return;
  }

  const pm = new ProjectManager();

  try {
    switch (command) {
      case 'init': {
        const requirement = args.slice(1).join(' ');
        if (!requirement) {
          log('错误: 请提供项目需求', 'red');
          process.exit(1);
        }

        log('🚀 创建新项目...', 'cyan');
        log(`需求: ${requirement}`, 'dim');
        
        const project = pm.createProject(requirement, {
          name: `project-${Date.now()}`,
          max_parallel: 3
        });

        log(`
✅ 项目创建成功!`, 'green');
        log(`项目ID: ${project.projectId}`, 'bright');
        log(`目录: ${project.projectDir}\n`);
        log(`下一步: clawcorp-ai plan ${project.projectId}`, 'yellow');
        break;
      }

      case 'plan': {
        const projectId = args[1];
        if (!projectId) {
          log('错误: 请提供项目ID', 'red');
          process.exit(1);
        }

        log(`📋 为项目 ${projectId} 生成执行计划...`, 'cyan');
        
        const planner = new TaskPlanner(pm);
        const status = pm.loadStatus(projectId);
        
        const plan = await planner.createPlan(
          projectId,
          status.config?.requirement || '未指定需求',
          { max_parallel: 3 }
        );

        log(`\n✅ 执行计划生成完成!`, 'green');
        log(`任务总数: ${plan.tasks.length}`, 'bright');
        log('\n阶段分布:', 'cyan');
        plan.phases.forEach(p => {
          log(`  • ${p.name}: ${p.tasks.length} 个任务`);
        });
        log(`\n下一步: clawcorp-ai run ${projectId}`, 'yellow');
        break;
      }

      case 'run': {
        const projectId = args[1];
        if (!projectId) {
          log('错误: 请提供项目ID', 'red');
          process.exit(1);
        }

        await runWithRealAgents(pm, projectId);
        break;
      }

      case 'status': {
        const projectId = args[1];
        if (!projectId) {
          log('错误: 请提供项目ID', 'red');
          process.exit(1);
        }

        showStatus(pm, projectId);
        break;
      }

      case 'list': {
        const projects = pm.listProjects();
        
        if (projects.length === 0) {
          log('暂无项目', 'yellow');
          return;
        }

        log('\n📁 项目列表', 'cyan');
        log('═══════════════════════════════════════════════════', 'dim');

        projects.forEach(p => {
          const icon = p.status === 'completed' ? '✅' :
                      p.status === 'running' ? '🔄' :
                      p.status === 'failed' ? '❌' : '⏳';
          log(`${icon} ${p.id} - ${p.name}`, 'bright');
          log(`   状态: ${p.status} | 进度: ${p.progress?.completed || 0}/${p.progress?.total || 0}`);
        });

        log('═══════════════════════════════════════════════════\n', 'dim');
        break;
      }

      default:
        log(`未知命令: ${command}`, 'red');
        showHelp();
        process.exit(1);
    }
  } catch (err) {
    log(`错误: ${err.message}`, 'red');
    process.exit(1);
  }
}

async function runWithRealAgents(pm, projectId) {
  log(`▶️ 启动项目 ${projectId} (AI模式)`, 'cyan');
  log('═══════════════════════════════════════════════════\n', 'dim');

  const status = pm.loadStatus(projectId);
  status.overall_status = 'running';
  pm.saveStatus(projectId, status);

  const runningAgents = new Map();
  let iteration = 0;

  while (true) {
    iteration++;
    
    // 检查运行中的任务
    await checkRunningTasks(pm, projectId, runningAgents);

    // 获取可执行的任务
    const runnable = pm.getRunnableTasks(projectId);
    const currentStatus = pm.loadStatus(projectId);
    const maxParallel = 2; // 限制并行数

    const currentRunning = currentStatus.progress.running;
    const slotsAvailable = maxParallel - currentRunning;

    // 启动新任务
    for (let i = 0; i < Math.min(runnable.length, slotsAvailable); i++) {
      const task = runnable[i];
      await spawnRealAgent(pm, projectId, task, runningAgents);
    }

    // 更新状态
    currentStatus.progress = calculateProgress(pm, projectId);
    pm.saveStatus(projectId, currentStatus);

    // 显示进度
    if (iteration % 5 === 1 || currentStatus.progress.running > 0) {
      showProgress(currentStatus);
    }

    // 检查是否完成
    if (currentStatus.progress.failed > 0) {
      log('\n❌ 项目执行失败', 'red');
      break;
    }
    if (currentStatus.progress.completed === currentStatus.progress.total && 
        currentStatus.progress.running === 0) {
      log('\n✅ 项目执行完成!', 'green');
      break;
    }

    await sleep(2000);
  }

  // 最终状态
  const finalStatus = pm.loadStatus(projectId);
  finalStatus.overall_status = finalStatus.progress.failed > 0 ? 'failed' : 'completed';
  pm.saveStatus(projectId, finalStatus);

  log('\n═══════════════════════════════════════════════════', 'dim');
  log('🏁 最终状态', 'cyan');
  log(`状态: ${finalStatus.overall_status}`, finalStatus.overall_status === 'completed' ? 'green' : 'red');
  log(`进度: ${finalStatus.progress.completed}/${finalStatus.progress.total}`, 'bright');
  log(`\n查看详情: clawcorp-ai status ${projectId}`, 'yellow');
}

async function spawnRealAgent(pm, projectId, task, runningAgents) {
  const projectDir = pm.getProjectDir(projectId);
  const taskDir = path.join(projectDir, task.output_dir);
  
  fs.mkdirSync(taskDir, { recursive: true });

  // 构建任务提示词
  const prompt = buildTaskPrompt(task, projectDir, taskDir);
  fs.writeFileSync(path.join(taskDir, 'prompt.txt'), prompt);

  const label = `cc-${projectId.slice(0,6)}-${task.id}`;

  log(`🤖 启动 ${task.id} (${task.role})`, 'blue');

  // 构建子会话任务
  const taskContent = `# ClawCorp Task: ${task.id}

你是ClawCorp的${task.role}代理。

## 任务描述
${task.description.replace(/{{OUTPUT_DIR}}/g, taskDir)}

## 工作要求
1. 仔细阅读任务描述
2. 完成指定的工作内容
3. 将所有输出保存到: ${taskDir}
4. 必须创建 output.md 作为主要交付物
5. 完成后创建文件: ${taskDir}/.done
6. 如果失败创建文件: ${taskDir}/.fail

## 输出目录
${taskDir}

请开始工作。完成后创建 .done 文件标记完成。`;

  // 保存任务文件
  const taskFile = path.join(taskDir, 'task.md');
  fs.writeFileSync(taskFile, taskContent);

  // 更新状态
  pm.updateTaskStatus(projectId, task.id, {
    status: 'running',
    agent_id: label,
    started_at: new Date().toISOString()
  });

  runningAgents.set(task.id, {
    label,
    startTime: Date.now(),
    taskDir
  });

  // 启动子会话（使用openclaw CLI）
  const child = spawn('openclaw', [
    'sessions', 'spawn',
    '--mode', 'run',
    '--runtime', 'subagent',
    '--label', label,
    '--timeout', '300',
    `请执行以下任务并保存结果到 ${taskDir}：\n\n${taskContent}\n\n完成后创建 ${taskDir}/.done 文件。如果失败创建 ${taskDir}/.fail 文件。`
  ], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  // 记录日志
  const logFile = path.join(taskDir, 'agent.log');
  const logStream = fs.createWriteStream(logFile);
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);

  // 不等待子会话完成，让它在后台运行
  child.unref();
}

async function checkRunningTasks(pm, projectId, runningAgents) {
  for (const [taskId, agentInfo] of runningAgents.entries()) {
    const doneFile = path.join(agentInfo.taskDir, '.done');
    const failFile = path.join(agentInfo.taskDir, '.fail');

    if (fs.existsSync(doneFile)) {
      log(`✅ ${taskId} 完成`, 'green');
      pm.updateTaskStatus(projectId, taskId, {
        status: 'completed',
        completed_at: new Date().toISOString()
      });
      runningAgents.delete(taskId);
    } else if (fs.existsSync(failFile)) {
      log(`❌ ${taskId} 失败`, 'red');
      pm.updateTaskStatus(projectId, taskId, {
        status: 'failed',
        failed_at: new Date().toISOString()
      });
      runningAgents.delete(taskId);
    }
  }
}

function buildTaskPrompt(task, projectDir, taskDir) {
  let prompt = task.description.replace(/{{OUTPUT_DIR}}/g, taskDir);

  // 添加依赖输入
  if (task.depends_on && task.depends_on.length > 0) {
    prompt += '\n\n## 前置任务输出\n';
    for (const depId of task.depends_on) {
      const tasksDir = path.join(projectDir, 'tasks');
      if (fs.existsSync(tasksDir)) {
        const depDirs = fs.readdirSync(tasksDir).filter(d => d.startsWith(depId));
        for (const depDir of depDirs) {
          const outputFile = path.join(tasksDir, depDir, 'output.md');
          if (fs.existsSync(outputFile)) {
            prompt += `\n### 来自 ${depId}:\n`;
            prompt += fs.readFileSync(outputFile, 'utf8').slice(0, 1500);
            prompt += '\n...\n';
          }
        }
      }
    }
  }

  return prompt;
}

function calculateProgress(pm, projectId) {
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
  const { completed, total, running, pending, failed } = status.progress;
  const percent = Math.round((completed / total) * 100);
  const bar = '█'.repeat(percent / 5) + '░'.repeat(20 - percent / 5);
  
  log(`\n📊 进度 [${bar}] ${percent}%`, 'cyan');
  log(`   ✅${completed} 🔄${running} ⏳${pending} ❌${failed} / 共${total}`, 'dim');
}

function showStatus(pm, projectId) {
  const status = pm.loadStatus(projectId);
  const plan = pm.loadPlan(projectId);

  log(`\n📊 项目状态: ${projectId}`, 'cyan');
  log('═══════════════════════════════════════════════════', 'dim');
  log(`整体状态: ${status.overall_status.toUpperCase()}`, status.overall_status === 'completed' ? 'green' : 'yellow');
  log(`创建时间: ${status.created_at}`, 'dim');
  log(`更新时间: ${status.updated_at}`, 'dim');

  const { completed, total, running, pending, failed } = status.progress;
  const percent = Math.round((completed / total) * 100);
  log(`\n进度: ${percent}% (${completed}/${total})`, 'bright');

  if (plan) {
    log('\n任务列表:', 'cyan');
    plan.phases.forEach(phase => {
      log(`\n[${phase.name.toUpperCase()}]`, 'magenta');
      phase.tasks.forEach(taskId => {
        const task = plan.tasks.find(t => t.id === taskId);
        const icon = task.status === 'completed' ? '✅' :
                    task.status === 'running' ? '🔄' :
                    task.status === 'failed' ? '❌' : '⏳';
        log(`  ${icon} ${task.id} - ${task.name}`, task.status === 'completed' ? 'green' : 'reset');
      });
    });
  }

  log('\n═══════════════════════════════════════════════════\n', 'dim');
}

function showHelp() {
  log(`
╔══════════════════════════════════════════════════════════╗
║              ClawCorp AI - 真实AI工作流引擎               ║
║                   一人公司 · 全自动                        ║
╚══════════════════════════════════════════════════════════╝

用法: clawcorp-ai <command> [options]

命令:
  init <requirement>     创建新项目
  plan <project-id>      生成执行计划
  run <project-id>       启动AI代理执行
  status <project-id>    查看项目状态
  list                   列出所有项目
  help                   显示帮助

示例:
  clawcorp-ai init "创建一个天气查询技能"
  clawcorp-ai plan abc123
  clawcorp-ai run abc123
`, 'cyan');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

main();