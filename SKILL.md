# ClawCorp - 一人公司分布式工作流引擎

基于子会话的7×24小时AI工作流自动化系统。

## 核心架构

```
┌─────────────────────────────────────────────────────────┐
│                    主控中心 (CEO)                         │
│              任务分解 · 资源调度 · 质量把控                  │
└─────────────────────────────────────────────────────────┘
                            │
        ┌───────────────────┼───────────────────┐
        ▼                   ▼                   ▼
   ┌─────────┐        ┌─────────┐        ┌─────────┐
   │ 子会话A │◄──────►│ 子会话B │◄──────►│ 子会话C │
   │ (研究员) │        │ (工程师) │        │ (测试员) │
   └─────────┘        └─────────┘        └─────────┘
```

## 角色体系

| 角色 | 职责 | 代号 |
|------|------|------|
| Researcher | 需求分析、技术调研 | R |
| Architect | 系统设计、接口定义 | A |
| Engineer | 代码实现、功能开发 | E |
| Tester | 单元/集成/边界测试 | T |
| Optimizer | 性能优化、代码重构 | O |
| Auditor | 代码审查、安全检查 | U |

## 使用方式

### 启动一个项目

```bash
# 方式1: 直接描述需求
clawcorp "创建一个天气查询技能，支持多城市和多天预报"

# 方式2: 从需求文件启动
clawcorp --from requirements.md

# 方式3: 带配置启动
clawcorp "需求描述" --config project.yaml
```

### 项目配置

```yaml
# clawcorp.yaml
project:
  name: "weather-skill"
  max_parallel: 5          # 最大并行子会话数
  timeout_per_task: 600    # 单任务超时(秒)
  max_iterations: 3        # 最大优化迭代次数
  
roles:
  researcher:
    count: 2               # 并行研究员数量
    model: "default"
  engineer:
    count: 3
    model: "default"
  
quality:
  test_coverage: 80        # 测试覆盖率要求
  max_response_time: 2000  # 最大响应时间(ms)
  security_scan: true      # 启用安全扫描
```

## 工作流程

1. **Init** - 项目初始化，创建目录结构
2. **Plan** - 需求分析，任务分解，依赖图构建
3. **Spawn** - 创建子会话，分配任务
4. **Sync** - 协调依赖，等待/触发任务
5. **Review** - 质量检查，收集反馈
6. **Iterate** - 问题修复，优化迭代
7. **Deliver** - 成果整合，最终交付

## 项目结构

```
~/.clawcorp/projects/{project_id}/
├── config.yaml           # 项目配置
├── plan.json             # 执行计划
├── status.json           # 实时状态
├── tasks/                # 任务输出
│   ├── R001-research/    # 研究员输出
│   ├── A001-design/      # 架构师输出
│   ├── E001-implement/   # 工程师输出
│   └── ...
├── artifacts/            # 最终交付物
└── logs/                 # 执行日志
```

## 状态文件格式

### plan.json
```json
{
  "project_id": "uuid",
  "version": "1.0.0",
  "created_at": "2026-03-18T23:30:00Z",
  "tasks": [
    {
      "id": "R001",
      "role": "researcher",
      "name": "技术调研",
      "description": "调研天气API方案",
      "depends_on": [],
      "blocking": ["A001"],
      "status": "pending",
      "agent_id": null,
      "output_dir": "tasks/R001-research"
    }
  ]
}
```

### status.json
```json
{
  "project_id": "uuid",
  "updated_at": "2026-03-18T23:35:00Z",
  "overall_status": "running",
  "progress": {
    "total": 10,
    "completed": 3,
    "running": 2,
    "pending": 4,
    "failed": 1
  },
  "agents": [
    {
      "task_id": "R001",
      "agent_id": "sub-session-id",
      "status": "running",
      "started_at": "2026-03-18T23:30:00Z"
    }
  ]
}
```

## 命令参考

```bash
# 查看项目状态
clawcorp status {project_id}

# 查看任务详情
clawcorp task {project_id} {task_id}

# 暂停项目
clawcorp pause {project_id}

# 恢复项目
clawcorp resume {project_id}

# 取消项目
clawcorp cancel {project_id}

# 查看日志
clawcorp logs {project_id} [--tail 100]

# 重新运行失败任务
clawcorp retry {project_id} [--task {task_id}]
```
