/**
 * ClawCorp - Project Manager
 * 项目管理核心模块
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function uuidv4() {
  return crypto.randomUUID();
}

const CLAWCORP_DIR = path.join(process.env.HOME || '/root', '.clawcorp');
const PROJECTS_DIR = path.join(CLAWCORP_DIR, 'projects');

class ProjectManager {
  constructor() {
    this.ensureDirs();
  }

  ensureDirs() {
    if (!fs.existsSync(CLAWCORP_DIR)) {
      fs.mkdirSync(CLAWCORP_DIR, { recursive: true });
    }
    if (!fs.existsSync(PROJECTS_DIR)) {
      fs.mkdirSync(PROJECTS_DIR, { recursive: true });
    }
  }

  /**
   * 创建新项目
   */
  createProject(requirement, config = {}) {
    const projectId = uuidv4().slice(0, 8);
    const projectDir = path.join(PROJECTS_DIR, projectId);
    
    // 创建目录结构
    fs.mkdirSync(projectDir, { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'tasks'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'artifacts'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'logs'), { recursive: true });

    // 项目配置
    const projectConfig = {
      project_id: projectId,
      name: config.name || `project-${projectId}`,
      requirement: requirement,
      created_at: new Date().toISOString(),
      max_parallel: config.max_parallel || 5,
      timeout_per_task: config.timeout_per_task || 600,
      max_iterations: config.max_iterations || 3,
      roles: config.roles || {},
      quality: config.quality || {
        test_coverage: 80,
        max_response_time: 2000,
        security_scan: true
      }
    };

    // 保存配置
    fs.writeFileSync(
      path.join(projectDir, 'config.yaml'),
      this.toYaml(projectConfig)
    );

    // 初始化状态
    const status = {
      project_id: projectId,
      created_at: projectConfig.created_at,
      updated_at: projectConfig.created_at,
      overall_status: 'initialized',
      progress: {
        total: 0,
        completed: 0,
        running: 0,
        pending: 0,
        failed: 0
      },
      agents: [],
      iterations: 0
    };

    fs.writeFileSync(
      path.join(projectDir, 'status.json'),
      JSON.stringify(status, null, 2)
    );

    return {
      projectId,
      projectDir,
      config: projectConfig,
      status
    };
  }

  /**
   * 获取项目路径
   */
  getProjectDir(projectId) {
    return path.join(PROJECTS_DIR, projectId);
  }

  /**
   * 加载项目状态
   */
  loadStatus(projectId) {
    const statusPath = path.join(this.getProjectDir(projectId), 'status.json');
    if (!fs.existsSync(statusPath)) {
      throw new Error(`Project ${projectId} not found`);
    }
    return JSON.parse(fs.readFileSync(statusPath, 'utf8'));
  }

  /**
   * 保存项目状态
   */
  saveStatus(projectId, status) {
    status.updated_at = new Date().toISOString();
    const statusPath = path.join(this.getProjectDir(projectId), 'status.json');
    fs.writeFileSync(statusPath, JSON.stringify(status, null, 2));
  }

  /**
   * 加载执行计划
   */
  loadPlan(projectId) {
    const planPath = path.join(this.getProjectDir(projectId), 'plan.json');
    if (!fs.existsSync(planPath)) {
      return null;
    }
    return JSON.parse(fs.readFileSync(planPath, 'utf8'));
  }

  /**
   * 保存执行计划
   */
  savePlan(projectId, plan) {
    const planPath = path.join(this.getProjectDir(projectId), 'plan.json');
    fs.writeFileSync(planPath, JSON.stringify(plan, null, 2));
  }

  /**
   * 更新任务状态
   */
  updateTaskStatus(projectId, taskId, updates) {
    const plan = this.loadPlan(projectId);
    if (!plan) return false;

    const task = plan.tasks.find(t => t.id === taskId);
    if (!task) return false;

    Object.assign(task, updates);
    this.savePlan(projectId, plan);

    // 更新整体进度
    this.updateProgress(projectId);
    return true;
  }

  /**
   * 更新整体进度
   */
  updateProgress(projectId) {
    const plan = this.loadPlan(projectId);
    const status = this.loadStatus(projectId);

    if (!plan) return;

    const tasks = plan.tasks;
    status.progress = {
      total: tasks.length,
      completed: tasks.filter(t => t.status === 'completed').length,
      running: tasks.filter(t => t.status === 'running').length,
      pending: tasks.filter(t => t.status === 'pending').length,
      failed: tasks.filter(t => t.status === 'failed').length
    };

    // 更新整体状态
    if (status.progress.failed > 0) {
      status.overall_status = 'failed';
    } else if (status.progress.completed === status.progress.total) {
      status.overall_status = 'completed';
    } else if (status.progress.running > 0) {
      status.overall_status = 'running';
    } else {
      status.overall_status = 'planning';
    }

    this.saveStatus(projectId, status);
  }

  /**
   * 获取可执行任务（依赖已满足）
   */
  getRunnableTasks(projectId) {
    const plan = this.loadPlan(projectId);
    if (!plan) return [];

    return plan.tasks.filter(task => {
      if (task.status !== 'pending') return false;
      
      // 检查依赖是否完成
      if (task.depends_on && task.depends_on.length > 0) {
        return task.depends_on.every(depId => {
          const depTask = plan.tasks.find(t => t.id === depId);
          return depTask && depTask.status === 'completed';
        });
      }
      return true;
    });
  }

  /**
   * 列出所有项目
   */
  listProjects() {
    if (!fs.existsSync(PROJECTS_DIR)) return [];
    
    return fs.readdirSync(PROJECTS_DIR)
      .filter(id => {
        const statusPath = path.join(PROJECTS_DIR, id, 'status.json');
        return fs.existsSync(statusPath);
      })
      .map(id => {
        try {
          const status = this.loadStatus(id);
          const configPath = path.join(PROJECTS_DIR, id, 'config.yaml');
          let name = id;
          if (fs.existsSync(configPath)) {
            const config = this.parseYaml(fs.readFileSync(configPath, 'utf8'));
            name = config.name || id;
          }
          return {
            id,
            name,
            status: status.overall_status,
            progress: status.progress,
            updated_at: status.updated_at
          };
        } catch (e) {
          return { id, name: id, status: 'unknown', error: e.message };
        }
      });
  }

  /**
   * 简单的YAML序列化
   */
  toYaml(obj, indent = 0) {
    const spaces = '  '.repeat(indent);
    let yaml = '';
    
    for (const [key, value] of Object.entries(obj)) {
      if (value === null || value === undefined) {
        yaml += `${spaces}${key}: null\n`;
      } else if (typeof value === 'object' && !Array.isArray(value)) {
        yaml += `${spaces}${key}:\n`;
        yaml += this.toYaml(value, indent + 1);
      } else if (Array.isArray(value)) {
        yaml += `${spaces}${key}:\n`;
        for (const item of value) {
          if (typeof item === 'object') {
            yaml += `${spaces}  -\n`;
            yaml += this.toYaml(item, indent + 2).replace(/^\s+/, '');
          } else {
            yaml += `${spaces}  - ${item}\n`;
          }
        }
      } else if (typeof value === 'string' && value.includes('\n')) {
        yaml += `${spaces}${key}: |\n`;
        yaml += value.split('\n').map(line => `${spaces}  ${line}`).join('\n') + '\n';
      } else {
        yaml += `${spaces}${key}: ${value}\n`;
      }
    }
    
    return yaml;
  }

  /**
   * 简单的YAML解析
   */
  parseYaml(yaml) {
    // 简化实现
    const lines = yaml.split('\n');
    const result = {};
    
    for (const line of lines) {
      if (!line.trim() || line.trim().startsWith('#')) continue;
      
      const match = line.match(/^\s*(\w+):\s*(.*)$/);
      if (match) {
        const [, key, value] = match;
        if (value) {
          result[key] = value;
        } else {
          result[key] = {};
        }
      }
    }
    
    return result;
  }
}

module.exports = { ProjectManager };