# ClawCorp - 一人公司分布式工作流引擎

## 🎯 当前状态

✅ **核心架构完成**
- 项目管理系统
- 任务规划与依赖图
- 并行/串行执行调度
- 状态监控与进度展示

⏳ **待接入**
- 真实AI子会话执行（需 `sessions_spawn` 集成）
- 迭代优化循环
- 质量门禁检查

## 🏗️ 架构设计

```
┌─────────────────────────────────────────────────────────┐
│                    主控中心 (CEO)                         │
│         clawcorp.js / clawcorp-ai.js                    │
│              任务分解 · 资源调度 · 质量把控                  │
└─────────────────────────────────────────────────────────┘
                            │
        ┌───────────────────┼───────────────────┐
        ▼                   ▼                   ▼
   ┌─────────┐        ┌─────────┐        ┌─────────┐
   │ Task R1 │        │ Task R2 │        │ Task A1 │
   │(research│        │(research│        │(architect
   │   er)   │        │   er)   │        │   )     │
   └─────────┘        └─────────┘        └─────────┘
        │                   │                   │
        └───────────────────┴───────────────────┘
                            │
                    ┌───────┴───────┐
                    ▼               ▼
              [并行执行]      [依赖等待]
```

## 📁 文件结构

```
skills/clawcorp/
├── SKILL.md              # 技能文档
├── clawcorp.js           # 基础版本（模拟执行）
├── clawcorp-ai.js        # AI版本（子会话集成）
├── clawcorp-v2.js        # 简化版
├── lib/
│   ├── project.js        # 项目管理
│   ├── planner.js        # 任务规划
│   └── executor.js       # 执行器（模拟）
│   └── real-executor.js  # 真实执行器
└── README.md             # 本文件
```

## 🚀 使用方法

### 基础版（已验证可用）

```bash
# 1. 创建项目
node clawcorp.js init "创建一个天气查询技能"
# → 输出项目ID: xxxxxxxx

# 2. 生成计划
node clawcorp.js plan xxxxxxxx

# 3. 执行（模拟模式）
node clawcorp.js run xxxxxxxx
```

### 查看状态

```bash
node clawcorp.js status xxxxxxxx
node clawcorp.js list
```

## 📊 执行流程示例

```
$ node clawcorp.js init "创建一个天气查询技能"
🚀 创建新项目...
✅ 项目创建成功!
项目ID: 8e70828a

$ node clawcorp.js plan 8e70828a
📋 生成执行计划...
✅ 执行计划生成完成!
任务总数: 9
阶段分布:
  - research: 2 个任务
  - design: 1 个任务
  - implement: 2 个任务
  - test: 1 个任务
  - optimize: 1 个任务
  - audit: 1 个任务
  - deliver: 1 个任务

$ node clawcorp.js run 8e70828a
▶️ 启动项目 8e70828a...
[ClawCorp] Task R001 started (researcher)
[ClawCorp] Task R002 started (researcher)
[ClawCorp] Task R002 completed (researcher)
[ClawCorp] Task R001 completed (researcher)
[ClawCorp] Task A003 started (architect)
...
✅ Project completed
```

## 🔧 技术实现

### 任务状态流转

```
pending → running → completed
                    ↘ failed
```

### 依赖检查

```javascript
// 任务可执行条件
function canRun(task) {
  if (task.status !== 'pending') return false;
  if (!task.depends_on) return true;
  
  // 所有依赖必须完成
  return task.depends_on.every(depId => {
    const dep = findTask(depId);
    return dep.status === 'completed';
  });
}
```

### 并行控制

```javascript
const maxParallel = 5;
const currentRunning = getRunningCount();
const slots = maxParallel - currentRunning;

// 最多启动 slots 个新任务
for (let i = 0; i < Math.min(runnable.length, slots); i++) {
  spawnTask(runnable[i]);
}
```

## 🎭 角色定义

| 角色 | 代号 | 职责 | 并行度 |
|------|------|------|--------|
| Researcher | R | 技术调研 | 2-3 |
| Architect | A | 架构设计 | 1 |
| Engineer | E | 代码实现 | 2-5 |
| Tester | T | 测试验证 | 1 |
| Optimizer | O | 性能优化 | 1 |
| Auditor | U | 代码审计 | 1 |
| Deliver | D | 成果交付 | 1 |

## 📋 任务依赖图

```
R001 ──┐
       ├──→ A003 ──→ E004 ──┐
R002 ──┘              E005 ──┼──→ T006 ──→ O007 ──┐
                             │                    ├──→ D009
                             └────────────────→ U008 ──┘
```

## 🔮 下一步开发

### Phase 1: 真实AI执行 ✅（架构完成）
- [x] 项目管理系统
- [x] 任务规划
- [x] 依赖调度
- [x] 状态监控

### Phase 2: AI子会话集成 ⏳
- [ ] 集成 `sessions_spawn`
- [ ] 子会话任务包装
- [ ] 结果收集与状态同步

### Phase 3: 质量门禁 ⏳
- [ ] 测试覆盖率检查
- [ ] 代码审查自动化
- [ ] 失败任务重试机制

### Phase 4: 迭代优化 ⏳
- [ ] 测试失败自动修复
- [ ] 多轮优化循环
- [ ] 人工介入点

## 💡 设计理念

1. **主控轻量** - 主会话只负责调度，不执行具体任务
2. **子会话自治** - 每个子会话独立完成分配的任务
3. **依赖驱动** - 任务按依赖图自动流转
4. **状态外化** - 所有状态保存在文件系统，便于监控和恢复
5. **可观测** - 实时进度展示，完整日志记录

## 📝 配置示例

```yaml
# clawcorp.yaml
project:
  name: "my-skill"
  max_parallel: 5
  timeout_per_task: 600
  max_iterations: 3

roles:
  researcher:
    count: 2
    model: "default"
  engineer:
    count: 3
    model: "default"

quality:
  test_coverage: 80
  max_response_time: 2000
  security_scan: true
```

---

**状态**: MVP已完成，核心工作流验证通过 🎉
