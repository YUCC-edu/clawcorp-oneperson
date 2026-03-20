#!/usr/bin/env node

/**
 * ClawCorp CLI
 * 一人公司分布式工作流引擎
 */

const { ProjectManager } = require('./lib/project');
const { TaskPlanner } = require('./lib/planner');
const { TaskExecutor } = require('./lib/executor');

const COMMANDS = {
  init: '创建新项目',
  plan: '生成执行计划',
  run: '启动项目执行',
  status: '查看项目状态',
  list: '列出所有项目',
  help: '显示帮助信息'
};

function showHelp() {
  console.log(`
╔══════════════════════════════════════════════════════════╗
║                    ClawCorp 一人公司                      ║
║              7×24小时分布式AI工作流引擎                   ║
╚══════════════════════════════════════════════════════════╝

用法: clawcorp <command> [options]

命令:
  init <requirement>     创建新项目
  plan <project-id>      生成执行计划
  run <project-id>       启动项目执行
  status <project-id>    查看项目状态
  list                   列出所有项目
  help                   显示帮助

示例:
  clawcorp init "创建一个天气查询技能"
  clawcorp plan abc123
  clawcorp run abc123
  clawcorp status abc123
`);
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
          console.error('错误: 请提供项目需求');
          console.log('示例: clawcorp init "创建一个天气查询技能"');
          process.exit(1);
        }

        console.log('🚀 创建新项目...');
        console.log(`需求: ${requirement}`);
        
        const project = pm.createProject(requirement, {
          name: `project-${Date.now()}`,
          max_parallel: 5
        });

        console.log(`
✅ 项目创建成功!

项目ID: ${project.projectId}
目录: ${project.projectDir}

下一步:
  clawcorp plan ${project.projectId}
`);
        break;
      }

      case 'plan': {
        const projectId = args[1];
        if (!projectId) {
          console.error('错误: 请提供项目ID');
          process.exit(1);
        }

        console.log(`📋 为项目 ${projectId} 生成执行计划...`);
        
        const planner = new TaskPlanner(pm);
        const status = pm.loadStatus(projectId);
        
        const plan = await planner.createPlan(
          projectId,
          status.config?.requirement || '未指定需求',
          { max_parallel: 5 }
        );

        console.log(`
✅ 执行计划生成完成!

任务总数: ${plan.tasks.length}
阶段分布:
${plan.phases.map(p => `  - ${p.name}: ${p.tasks.length} 个任务`).join('\n')}

下一步:
  clawcorp run ${projectId}
`);
        break;
      }

      case 'run': {
        const projectId = args[1];
        if (!projectId) {
          console.error('错误: 请提供项目ID');
          process.exit(1);
        }

        console.log(`▶️ 启动项目 ${projectId}...`);
        
        const executor = new TaskExecutor(pm);
        const finalStatus = await executor.start(projectId);

        console.log(`
🏁 项目执行结束

状态: ${finalStatus.overall_status}
进度: ${finalStatus.progress.completed}/${finalStatus.progress.total}
  - 已完成: ${finalStatus.progress.completed}
  - 运行中: ${finalStatus.progress.running}
  - 待执行: ${finalStatus.progress.pending}
  - 失败: ${finalStatus.progress.failed}

查看详情:
  clawcorp status ${projectId}
`);
        break;
      }

      case 'status': {
        const projectId = args[1];
        if (!projectId) {
          console.error('错误: 请提供项目ID');
          process.exit(1);
        }

        const status = pm.loadStatus(projectId);
        const plan = pm.loadPlan(projectId);

        console.log(`
📊 项目状态: ${projectId}
═══════════════════════════════════════════════════

整体状态: ${status.overall_status.toUpperCase()}
创建时间: ${status.created_at}
更新时间: ${status.updated_at}

进度:
  总计: ${status.progress.total} 个任务
  ████████████████████░░░░░░░░░░ ${Math.round((status.progress.completed / status.progress.total) * 100)}%
  
  ✅ 已完成: ${status.progress.completed}
  🔄 运行中: ${status.progress.running}
  ⏳ 待执行: ${status.progress.pending}
  ❌ 失败: ${status.progress.failed}

任务列表:
`);

        if (plan) {
          plan.phases.forEach(phase => {
            console.log(`\n[${phase.name.toUpperCase()}]`);
            phase.tasks.forEach(taskId => {
              const task = plan.tasks.find(t => t.id === taskId);
              const icon = task.status === 'completed' ? '✅' :
                          task.status === 'running' ? '🔄' :
                          task.status === 'failed' ? '❌' : '⏳';
              console.log(`  ${icon} ${task.id} - ${task.name} (${task.role})`);
            });
          });
        }

        console.log(`
═══════════════════════════════════════════════════
`);
        break;
      }

      case 'list': {
        const projects = pm.listProjects();
        
        if (projects.length === 0) {
          console.log('暂无项目');
          return;
        }

        console.log(`
📁 项目列表
═══════════════════════════════════════════════════
`);

        projects.forEach(p => {
          const icon = p.status === 'completed' ? '✅' :
                      p.status === 'running' ? '🔄' :
                      p.status === 'failed' ? '❌' : '⏳';
          console.log(`${icon} ${p.id} - ${p.name}`);
          console.log(`   状态: ${p.status} | 进度: ${p.progress?.completed || 0}/${p.progress?.total || 0}`);
          console.log(`   更新: ${p.updated_at}`);
          console.log();
        });

        console.log(`═══════════════════════════════════════════════════`);
        break;
      }

      default:
        console.error(`未知命令: ${command}`);
        showHelp();
        process.exit(1);
    }
  } catch (err) {
    console.error('错误:', err.message);
    process.exit(1);
  }
}

main();
