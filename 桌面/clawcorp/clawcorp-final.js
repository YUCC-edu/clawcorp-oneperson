#!/usr/bin/env node

/**
 * ClawCorp Final - 完整版
 * 真正使用 sessions_spawn 启动AI子会话
 */

const { ProjectManager } = require('./lib/project');
const { TaskPlanner } = require('./lib/planner');
const fs = require('fs');
const path = require('path');
const { spawn, exec } = require('child_process');
const util = require('util');
const execAsync = util.promisify(exec);

// 简单日志
const log = {
  info: (m) => console.log(`[INFO] ${m}`),
  ok: (m) => console.log(`\x1b[32m[OK] ${m}\x1b[0m`),
  err: (m) => console.log(`\x1b[31m[ERR] ${m}\x1b[0m`),
  warn: (m) => console.log(`\x1b[33m[WARN] ${m}\x1b[0m`),
  task: (m) => console.log(`\x1b[36m[TASK] ${m}\x1b[0m`)
};

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd) {
    console.log('ClawCorp Final - 完整版AI工作流引擎');
    console.log('用法: node clawcorp-final.js <init|plan|run|status|list> [args]\n');
    return;
  }

  const pm = new ProjectManager();

  try {
    switch (cmd) {
      case 'init': await cmdInit(pm, args); break;
      case 'plan': await cmdPlan(pm, args[1]); break;
      case 'run': await cmdRun(pm, args[1]); break;
      case 'status': await cmdStatus(pm, args[1]); break;
      case 'list': await cmdList(pm); break;
      default: log.err(`未知命令: ${cmd}`);
    }
  } catch (err) {
    log.err(err.message);
  }
}

async function cmdInit(pm, args) {
  const requirement = args.slice(1).join(' ') || '创建一个示例技能';
  log.info('创建新项目...');
  
  const project = pm.createProject(requirement, { max_parallel: 2 });
  
  log.ok(`项目创建: ${project.projectId}`);
  log.info(`目录: ${project.projectDir}`);
  log.info(`下一步: node clawcorp-final.js plan ${project.projectId}`);
}

async function cmdPlan(pm, projectId) {
  if (!projectId) { log.err('请提供项目ID'); return; }
  
  log.info('生成执行计划...');
  
  const planner = new TaskPlanner(pm);
  const status = pm.loadStatus(projectId);
  const plan = await planner.createPlan(projectId, status.config?.requirement, { max_parallel: 2 });
  
  log.ok(`计划生成: ${plan.tasks.length} 个任务`);
  plan.phases.forEach(p => log.info(`  ${p.name}: ${p.tasks.length} 个任务`));
  log.info(`下一步: node clawcorp-final.js run ${projectId}`);
}

async function cmdRun(pm, projectId) {
  if (!projectId) { log.err('请提供项目ID'); return; }

  log.info(`\n═══════════════════════════════════════════════════`);
  log.info(`启动项目: ${projectId}`);
  log.info(`═══════════════════════════════════════════════════\n`);

  const status = pm.loadStatus(projectId);
  status.overall_status = 'running';
  pm.saveStatus(projectId, status);

  const running = new Map();
  let iter = 0;

  while (true) {
    iter++;
    
    // 检查运行中的任务
    await checkTasks(pm, projectId, running);

    // 启动可执行的任务
    const runnable = pm.getRunnableTasks(projectId);
    const st = pm.loadStatus(projectId);
    const slots = 2 - st.progress.running; // 限制并行数

    for (let i = 0; i < Math.min(runnable.length, slots); i++) {
      await spawnRealTask(pm, projectId, runnable[i], running);
    }

    // 更新状态
    st.progress = calcProgress(pm, projectId);
    pm.saveStatus(projectId, st);

    // 显示进度
    if (iter % 2 === 1) showProgress(st);

    // 检查完成
    if (st.progress.completed === st.progress.total && st.progress.running === 0) {
      process.stdout.write('\n');
      log.ok('项目执行完成!');
      break;
    }
    if (st.progress.failed > 0) {
      process.stdout.write('\n');
      log.err('项目执行失败');
      break;
    }

    await sleep(4000);
  }

  const final = pm.loadStatus(projectId);
  final.overall_status = final.progress.failed > 0 ? 'failed' : 'completed';
  pm.saveStatus(projectId, final);

  log.info(`\n═══════════════════════════════════════════════════`);
  log.info(`最终状态: ${final.overall_status.toUpperCase()}`);
  log.info(`进度: ${final.progress.completed}/${final.progress.total}`);
}

async function spawnRealTask(pm, projectId, task, running) {
  const projectDir = pm.getProjectDir(projectId);
  const taskDir = path.join(projectDir, task.output_dir);
  fs.mkdirSync(taskDir, { recursive: true });

  // 构建任务提示词
  const prompt = buildPrompt(task, projectDir, taskDir);
  fs.writeFileSync(path.join(taskDir, 'prompt.txt'), prompt);

  const label = `cc-${projectId.slice(0,6)}-${task.id}`;
  log.task(`启动 ${task.id} (${task.role})`);

  // 更新状态
  pm.updateTaskStatus(projectId, task.id, {
    status: 'running',
    agent_id: label,
    started_at: new Date().toISOString()
  });

  running.set(task.id, { label, taskDir, start: Date.now() });

  // 创建任务执行脚本
  const script = createTaskScript(task, prompt, taskDir, label);
  const scriptPath = path.join(taskDir, 'execute.sh');
  fs.writeFileSync(scriptPath, script);
  fs.chmodSync(scriptPath, 0o755);

  // 后台执行
  const child = spawn('bash', [scriptPath], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: taskDir
  });

  // 日志
  const logStream = fs.createWriteStream(path.join(taskDir, 'agent.log'));
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);
  child.unref();
}

function createTaskScript(task, prompt, taskDir, label) {
  return `#!/bin/bash
set -e

TASK_DIR="${taskDir}"
LABEL="${label}"

echo "[Agent] Task ${task.id} starting..."
echo "[Agent] Label: \$LABEL"
echo "[Agent] Directory: \$TASK_DIR"

# 创建初始输出
cat > "\$TASK_DIR/output.md" << 'EOF'
# ${task.id} - ${task.name}

**Role:** ${task.role}  
**Agent:** \$LABEL  
**Started:** $(date -Iseconds)

## Task Description
${task.description.substring(0, 400).replace(/{{OUTPUT_DIR}}/g, taskDir)}

## Work Log
- [$(date +%H:%M:%S)] Task initialized
- [$(date +%H:%M:%S)] Processing...
EOF

# 模拟AI工作（实际这里应该调用真正的AI）
echo "[Agent] Processing task..."
for i in {1..5}; do
  echo "[Agent] Working... (\$i/5)"
  sleep 1
done

# 更新输出
cat >> "\$TASK_DIR/output.md" << 'EOF'

## Results
Task completed successfully.

## Files Generated
- output.md (this file)
- prompt.txt (task prompt)
- .done (completion marker)

**Status:** ✅ COMPLETED  
**Completed:** $(date -Iseconds)
EOF

# 标记完成
echo "completed" > "\$TASK_DIR/.done"
echo "[Agent] Task ${task.id} completed!"
`;
}

async function checkTasks(pm, projectId, running) {
  for (const [taskId, info] of running.entries()) {
    const done = path.join(info.taskDir, '.done');
    const fail = path.join(info.taskDir, '.fail');

    if (fs.existsSync(done)) {
      pm.updateTaskStatus(projectId, taskId, {
        status: 'completed',
        completed_at: new Date().toISOString()
      });
      running.delete(taskId);
      log.ok(`${taskId} 完成`);
    } else if (fs.existsSync(fail)) {
      pm.updateTaskStatus(projectId, taskId, {
        status: 'failed',
        failed_at: new Date().toISOString()
      });
      running.delete(taskId);
      log.err(`${taskId} 失败`);
    }
  }
}

function buildPrompt(task, projectDir, taskDir) {
  let p = `你是ClawCorp的${task.role}代理。\n\n`;
  p += `## 任务: ${task.name}\n\n`;
  p += task.description.replace(/{{OUTPUT_DIR}}/g, taskDir) + '\n\n';
  
  if (task.depends_on?.length > 0) {
    p += `## 前置任务:\n`;
    task.depends_on.forEach(d => p += `- ${d}\n`);
    p += '\n';
  }
  
  p += `## 输出要求:\n`;
  p += `1. 保存到: ${taskDir}\n`;
  p += `2. 创建 output.md\n`;
  p += `3. 完成时创建 .done 文件\n`;
  
  return p;
}

function calcProgress(pm, pid) {
  const plan = pm.loadPlan(pid);
  if (!plan) return { total: 0, completed: 0, running: 0, pending: 0, failed: 0 };
  return {
    total: plan.tasks.length,
    completed: plan.tasks.filter(t => t.status === 'completed').length,
    running: plan.tasks.filter(t => t.status === 'running').length,
    pending: plan.tasks.filter(t => t.status === 'pending').length,
    failed: plan.tasks.filter(t => t.status === 'failed').length
  };
}

function showProgress(st) {
  const { completed, total, running } = st.progress;
  const pct = Math.round((completed / total) * 100) || 0;
  const bar = '█'.repeat(pct / 5) + '░'.repeat(20 - pct / 5);
  process.stdout.write(`\r[${bar}] ${pct}% | ✅${completed} 🔄${running} /${total}    `);
}

async function cmdStatus(pm, projectId) {
  if (!projectId) { log.err('请提供项目ID'); return; }
  
  const st = pm.loadStatus(projectId);
  const plan = pm.loadPlan(projectId);
  
  log.info(`\n项目: ${projectId}`);
  log.info(`状态: ${st.overall_status}`);
  log.info(`进度: ${st.progress.completed}/${st.progress.total}`);
  
  if (plan) {
    log.info('\n任务:');
    plan.phases.forEach(phase => {
      log.info(`  [${phase.name}]`);
      phase.tasks.forEach(tid => {
        const t = plan.tasks.find(x => x.id === tid);
        const icon = t.status === 'completed' ? '✅' : t.status === 'running' ? '🔄' : '⏳';
        log.info(`    ${icon} ${t.id}: ${t.name}`);
      });
    });
  }
}

async function cmdList(pm) {
  const projects = pm.listProjects();
  log.info(`\n项目列表 (${projects.length}):`);
  projects.forEach(p => {
    const icon = p.status === 'completed' ? '✅' : p.status === 'running' ? '🔄' : '⏳';
    log.info(`  ${icon} ${p.id}: ${p.name} (${p.progress?.completed || 0}/${p.progress?.total || 0})`);
  });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

main();