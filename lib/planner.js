/**
 * ClawCorp - Task Planner
 * 任务规划模块：需求分析、任务分解、依赖图构建
 */

const fs = require('fs');
const path = require('path');

class TaskPlanner {
  constructor(projectManager) {
    this.pm = projectManager;
  }

  /**
   * 分析需求并生成执行计划
   */
  async createPlan(projectId, requirement, config = {}) {
    const projectDir = this.pm.getProjectDir(projectId);
    
    // 任务序列定义
    const tasks = [];
    let taskIndex = 0;

    // ===== Phase 1: 调研阶段 =====
    // 可以并行的调研任务
    const researchCount = config.roles?.researcher?.count || 2;
    const researchTasks = [];
    
    for (let i = 0; i < researchCount; i++) {
      const taskId = `R${String(++taskIndex).padStart(3, '0')}`;
      researchTasks.push(taskId);
      
      tasks.push({
        id: taskId,
        role: 'researcher',
        name: `技术调研-${i + 1}`,
        description: this.getResearchPrompt(requirement, i, researchCount),
        depends_on: [],
        blocking: [],
        status: 'pending',
        agent_id: null,
        output_dir: `tasks/${taskId}-research`,
        created_at: new Date().toISOString()
      });
    }

    // ===== Phase 2: 架构设计 =====
    const archTaskId = `A${String(++taskIndex).padStart(3, '0')}`;
    tasks.push({
      id: archTaskId,
      role: 'architect',
      name: '架构设计',
      description: this.getArchitectPrompt(requirement),
      depends_on: researchTasks,
      blocking: [],
      status: 'pending',
      agent_id: null,
      output_dir: `tasks/${archTaskId}-design`,
      created_at: new Date().toISOString()
    });

    // 更新research任务的blocking
    researchTasks.forEach(rid => {
      const task = tasks.find(t => t.id === rid);
      if (task) task.blocking.push(archTaskId);
    });

    // ===== Phase 3: 工程实现 =====
    const engineerCount = config.roles?.engineer?.count || 2;
    const engineerTasks = [];
    
    for (let i = 0; i < engineerCount; i++) {
      const taskId = `E${String(++taskIndex).padStart(3, '0')}`;
      engineerTasks.push(taskId);
      
      tasks.push({
        id: taskId,
        role: 'engineer',
        name: `模块开发-${i + 1}`,
        description: this.getEngineerPrompt(requirement, i, engineerCount),
        depends_on: [archTaskId],
        blocking: [],
        status: 'pending',
        agent_id: null,
        output_dir: `tasks/${taskId}-implement`,
        created_at: new Date().toISOString()
      });
    }

    // 更新arch任务的blocking
    const archTask = tasks.find(t => t.id === archTaskId);
    if (archTask) archTask.blocking = [...engineerTasks];

    // ===== Phase 4: 测试验证 =====
    const testTaskId = `T${String(++taskIndex).padStart(3, '0')}`;
    tasks.push({
      id: testTaskId,
      role: 'tester',
      name: '测试验证',
      description: this.getTesterPrompt(requirement, config.quality),
      depends_on: engineerTasks,
      blocking: [],
      status: 'pending',
      agent_id: null,
      output_dir: `tasks/${testTaskId}-test`,
      created_at: new Date().toISOString()
    });

    // 更新engineer任务的blocking
    engineerTasks.forEach(eid => {
      const task = tasks.find(t => t.id === eid);
      if (task) task.blocking.push(testTaskId);
    });

    // ===== Phase 5: 优化迭代 =====
    const optTaskId = `O${String(++taskIndex).padStart(3, '0')}`;
    tasks.push({
      id: optTaskId,
      role: 'optimizer',
      name: '性能优化',
      description: this.getOptimizerPrompt(requirement),
      depends_on: [testTaskId],
      blocking: [],
      status: 'pending',
      agent_id: null,
      output_dir: `tasks/${optTaskId}-optimize`,
      created_at: new Date().toISOString()
    });

    const testTask = tasks.find(t => t.id === testTaskId);
    if (testTask) testTask.blocking.push(optTaskId);

    // ===== Phase 6: 审计检查 =====
    const auditTaskId = `U${String(++taskIndex).padStart(3, '0')}`;
    tasks.push({
      id: auditTaskId,
      role: 'auditor',
      name: '代码审计',
      description: this.getAuditorPrompt(requirement),
      depends_on: engineerTasks, // 审计可与优化并行
      blocking: [],
      status: 'pending',
      agent_id: null,
      output_dir: `tasks/${auditTaskId}-audit`,
      created_at: new Date().toISOString()
    });

    // 更新engineer任务的blocking
    engineerTasks.forEach(eid => {
      const task = tasks.find(t => t.id === eid);
      if (task && !task.blocking.includes(auditTaskId)) {
        task.blocking.push(auditTaskId);
      }
    });

    // ===== Phase 7: 最终交付 =====
    const deliverTaskId = `D${String(++taskIndex).padStart(3, '0')}`;
    tasks.push({
      id: deliverTaskId,
      role: 'deliver',
      name: '成果交付',
      description: this.getDeliverPrompt(requirement),
      depends_on: [optTaskId, auditTaskId],
      blocking: [],
      status: 'pending',
      agent_id: null,
      output_dir: `tasks/${deliverTaskId}-deliver`,
      created_at: new Date().toISOString()
    });

    // 更新blocking
    const optTask = tasks.find(t => t.id === optTaskId);
    if (optTask) optTask.blocking.push(deliverTaskId);
    
    const auditTask = tasks.find(t => t.id === auditTaskId);
    if (auditTask) auditTask.blocking.push(deliverTaskId);

    // 保存计划
    const plan = {
      project_id: projectId,
      version: '1.0.0',
      requirement: requirement,
      created_at: new Date().toISOString(),
      tasks: tasks,
      phases: [
        { name: 'research', tasks: researchTasks },
        { name: 'design', tasks: [archTaskId] },
        { name: 'implement', tasks: engineerTasks },
        { name: 'test', tasks: [testTaskId] },
        { name: 'optimize', tasks: [optTaskId] },
        { name: 'audit', tasks: [auditTaskId] },
        { name: 'deliver', tasks: [deliverTaskId] }
      ]
    };

    this.pm.savePlan(projectId, plan);
    
    // 更新状态
    const status = this.pm.loadStatus(projectId);
    status.overall_status = 'planned';
    status.progress.total = tasks.length;
    status.progress.pending = tasks.length;
    this.pm.saveStatus(projectId, status);

    return plan;
  }

  // ===== Prompt 模板 =====

  getResearchPrompt(requirement, index, total) {
    const angles = [
      '调研现有解决方案和技术栈',
      '分析用户需求和竞品功能',
      '调研最佳实践和设计模式'
    ];
    
    return `你是ClawCorp的研究员，负责技术调研。

## 原始需求
${requirement}

## 你的任务（${index + 1}/${total}）
${angles[index % angles.length]}

## 输出要求
1. 调研报告保存到 output.md
2. 包含：技术选型对比、优缺点分析、推荐方案
3. 如有代码示例，保存到 examples/ 目录

## 工作目录
{{OUTPUT_DIR}}

请开始你的工作。`;
  }

  getArchitectPrompt(requirement) {
    return `你是ClawCorp的架构师，负责系统设计。

## 原始需求
${requirement}

## 你的任务
1. 阅读所有研究员的输出（../R*-research/output.md）
2. 设计系统架构
3. 定义模块接口和数据流
4. 制定开发规范

## 输出要求
1. 架构文档保存到 architecture.md
2. 接口定义保存到 interfaces.md
3. 开发规范保存到 guidelines.md
4. 模块划分图（如有）保存到 diagram.svg

## 工作目录
{{OUTPUT_DIR}}

请开始你的工作。`;
  }

  getEngineerPrompt(requirement, index, total) {
    return `你是ClawCorp的工程师，负责代码实现。

## 原始需求
${requirement}

## 你的任务（${index + 1}/${total}）
负责实现分配的模块功能。

## 输入
1. 架构设计：../A*-design/
2. 其他工程师的输出（如有依赖）：../E*-implement/

## 输出要求
1. 代码文件放在 src/ 目录
2. 测试文件放在 tests/ 目录
3. 模块说明保存到 README.md
4. 确保代码符合 ../A*-design/guidelines.md

## 工作目录
{{OUTPUT_DIR}}

请开始你的工作。`;
  }

  getTesterPrompt(requirement, quality) {
    const coverage = quality?.test_coverage || 80;
    
    return `你是ClawCorp的测试员，负责测试验证。

## 原始需求
${requirement}

## 质量要求
- 测试覆盖率 >= ${coverage}%
- 所有功能正常通过
- 边界条件处理正确

## 输入
1. 所有工程师的输出：../E*-implement/
2. 架构设计：../A*-design/

## 你的任务
1. 编写单元测试
2. 执行集成测试
3. 进行边界测试
4. 生成测试报告

## 输出要求
1. 测试用例保存到 test-cases.md
2. 测试代码放在 tests/ 目录
3. 测试报告保存到 report.md（包含覆盖率统计）
4. 问题列表保存到 issues.md（如有）

## 工作目录
{{OUTPUT_DIR}}

请开始你的工作。`;
  }

  getOptimizerPrompt(requirement) {
    return `你是ClawCorp的优化师，负责性能优化。

## 原始需求
${requirement}

## 输入
1. 测试报告：../T*-test/report.md
2. 问题列表：../T*-test/issues.md
3. 所有代码：../E*-implement/

## 你的任务
1. 修复测试发现的问题
2. 优化代码性能
3. 重构复杂逻辑
4. 完善代码注释

## 输出要求
1. 优化后的代码
2. 优化说明保存到 optimizations.md
3. 性能对比保存到 benchmark.md

## 工作目录
{{OUTPUT_DIR}}

请开始你的工作。`;
  }

  getAuditorPrompt(requirement) {
    return `你是ClawCorp的审计员，负责代码审计。

## 原始需求
${requirement}

## 输入
1. 所有代码：../E*-implement/
2. 架构设计：../A*-design/

## 你的任务
1. 代码规范检查
2. 安全检查
3. 代码质量评估

## 输出要求
1. 审计报告保存到 audit-report.md
2. 问题清单保存到 findings.md

## 工作目录
{{OUTPUT_DIR}}

请开始你的工作。`;
  }

  getDeliverPrompt(requirement) {
    return `你是ClawCorp的交付专员，负责成果整合。

## 原始需求
${requirement}

## 输入
1. 所有任务输出：../
2. 优化结果：../O*-optimize/
3. 审计报告：../U*-audit/

## 你的任务
1. 整合所有代码和文档
2. 生成最终交付物
3. 编写使用说明

## 输出要求
1. 最终代码放在 final/ 目录
2. 完整文档保存到 README.md
3. 交付清单保存到 manifest.json

## 工作目录
{{OUTPUT_DIR}}

请开始你的工作。`;
  }
}

module.exports = { TaskPlanner };