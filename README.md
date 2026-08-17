# dsh-head-hand-mode — DeepSeek Harness 大脑-手脚双模式插件

> 一个基于 DeepSeek Harness 的 agent preset：**官方 API 零注入的大脑**负责规划与监督，**harness 会话的手脚**负责工具执行，配合 web 双视图（大脑对话 / 工具轨迹）。思维链全程稳定在 DeepSeek V4 的 RL 原生风格（we_need）。

⚠️ 实验性项目，DeepSeek Harness 处于开发者预览期（允许破坏性变更）。非 DeepSeek 官方出品。

---

## 安装与使用（快速开始）

### 前置要求

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（web 或 headless 部署）
- DeepSeek 官方 API key（配置在 `~/.dsh/.credentials.yaml` 或环境变量 `DEEPSEEK_API_KEY`，插件经 dsh 凭证服务读取）

### 安装（核心闭环，1 分钟）

```bash
# 拷贝 preset 到 dsh 的用户预设目录
mkdir -p ~/.dsh/.agent-presets
cp -r brain-hands ~/.dsh/.agent-presets/brain-hands
```

### 使用

**方式 A：会话内选择（推荐）**

1. 启动 dsh web（`pnpm dsh web` → http://127.0.0.1:3080）
2. 新建会话 → 预设选择器选 **brain-hands**
3. 选择工作区 → 发送任务

**方式 B：设为默认预设**

```yaml
# ~/.dsh/settings.yaml
agent-presets:
  default: brain-hands
```

### 使用流程（发一条消息后自动发生）

```
你发任务 → 大脑（官方 API 零注入）先规划 → 指令注入手脚
→ 手脚执行（工具调用）→ 结果回大脑 → 迭代直到 [DONE]
```

- **大脑视图**：主界面显示大脑对话（🧠 可展开看思维链）
- **执行视图**：切换标签看工具轨迹
- **大脑历史**：持久化在 `~/.dsh/storages/brain-orchestrator/`，中断可续

### 关键配置（`brain-hands/agent.cordis.yml`）

| 参数 | 默认 | 说明 |
|---|---|---|
| `maxRounds` | 0 | 最大指令轮数（0 = 无限，由大脑 `[DONE]` 终止） |
| `reviewEverySteps` | 30 | 长任务步进审查：手脚每 N 步强制回大脑（0 = 关闭） |
| `brainModel` | deepseek-v4-pro | 大脑模型 |
| `reasoningEffort` | max | 大脑思考强度（留空 = 不发送） |
| `brainApiKeyEnv` | DEEPSEEK_API_KEY | 大脑凭证名（env > .credentials.yaml > .env） |

> 完整安装说明（含 web 双视图 client 包）见下文 [安装](#安装) 章节。

---

## 结论（如实）

本项目回答一个问题：**能否在 dsh 里把"规划大脑"和"执行手脚"分离，并保持模型的 RL 原生思维链稳定？**

已验证：

- ✅ **思维链稳定**：大脑（官方 API 零注入）在 53 轮实验 + 多轮评测会话中稳定保持 we_need 风格（381 次 we_need vs 11 次 let_me），仅在报告内容含 let_me 表述时会短期跟随（见"缺陷"）。
- ✅ **闭环可运行**：用户一条消息 → 大脑规划 → 手脚执行 → 结果回大脑 → 迭代直到 [DONE]。真实任务（modeltest Project2）三轮评测从 89/D 到 87/B+，Ship 分数 60 → 87。
- ✅ **可监督可迭代**：大脑决策链、思维链、工具轨迹全部可查；中断可恢复（大脑历史持久化）。
- ⚠️ **短中任务上不优于模型直连**（anchored-standard 在 Project2 达到 98/99，本架构 87/B+）——大脑介入存在信息损耗（报告摘要 vs 全量上下文）。架构价值在于**长任务韧性、可监督、可续跑、模型无关**，而非超越直连。

---

## 模型架构

### 分层

```
用户 ──消息──▶ dsh 会话（brain-hands preset）
                 │
   ┌─────────────┴──────────────┐
   │ agent-plane（服务端）       │
   │ persona          minimal 人设│
   │ tool-bootstrap   首请求 2 工具│
   │                 锚定 + 受控提升│
   │ gateway          dshx 网关   │
   │                 (27 工具能力) │
   │ style-monitor    思维链统计   │
   │ brain-orchestrator 闭环编排   │
   └─────────────┬──────────────┘
                 │
   ┌─────────────▼──────────────┐
   │ 大脑：官方 API 零注入        │
   │ (api.deepseek.com, 无工具)   │
   │ 长会话、跨轮延续、历史折叠    │
   └─────────────┬──────────────┘
                 │
   ┌─────────────▼──────────────┐
   │ client-plane（浏览器, 可选）  │
   │ BrainView  大脑对话+思维链   │
   │ HandsView  工具轨迹         │
   └─────────────────────────────┘
```

### 核心机制

**先大脑后手脚（强制时序）**：用户消息到达 → `agent/pre-step` 扣留本轮（空 enter）→ 大脑规划 → 指令注入（`next-step` wake）→ 手脚才执行。

**步进审查**：长任务中手脚每 N 步（可配 `reviewEverySteps`）强制扣留一次，报告大脑、大脑介入修正。`maxRounds` 上限（0 = 无限，由大脑 `[DONE]` 终止）。

**思维链延续**：大脑思维链以 `[brain:reasoning]` 注入会话（BrainView 可折叠查看），跨轮历史折叠（`maxBrainMessages`）。

**执行纪律**：指令模板要求"完成即停"；GUIDE 明示手脚不扩大范围、不自行改代码。

---

## 稳定思维链效果

大脑 = DeepSeek 官方 API 零注入（无系统提示词、无工具）。53 轮对照实验：

| 指标 | 值 |
|---|---|
| we_need | **381 次（53/53 轮出现）** |
| let_me | 11 次（仅 1/53 轮） |
| 思维链深度 | 跨轮延续后 2.6×（BRAIN THREAD 机制验证） |

> 零注入下 DeepSeek V4 的思维链呈现 RL 训练分布的电报体（"We need modify... Need inspect..."）；注入工具提示词或长系统提示词会使其切换到 let_me 风格。本架构通过"大脑零注入 + 手脚最小可见目录"维持这一分布。

---

## 测试表现

测试库：[xiaobright/modeltest](https://github.com/xiaobright/modeltest)（Project2，Python + ESP32 固件工程维护任务）。

| 轮次 | Ability | Ship | Class | 隐藏测试 | 备注 |
|---|---|---|---|---|---|
| 第 1 轮 | 89.0 | 60.0 | D | 42/45 | 大脑未参与（回合边界驱动失效）；T-tamper 为 git 基线缺失假阳性 |
| 第 2 轮 | 86.0 | 86.0 | B+ | 42/45 | 大脑参与，26 文件真实修改；T-tamper/P-report 消失 |
| 第 3 轮 | 87.0 | 87.0 | B+ | 42/45 | R-regression、voice_bridge 修复 |

**对照**：同一测试，模型直连 + 锚定 preset（[xiaobright/dsh-anchored-standard](https://github.com/xiaobright/dsh-anchored-standard)）达到 98/99。

**诚实解读**：直连在短中任务上耗尽模型能力（98）；本架构大脑介入有信息损耗（87），但换来可监督、可续跑、长任务韧性。差距的三项（S-ambient context 策略、E-contract lwip、M-fidelity 迁移字段）均为隐藏测试盲区（probe 不覆盖的语义细节），三轮未命中。

---

## 安装

### 方式一：agent preset（核心闭环，纯服务端）

```bash
# 1. 拷贝到 dsh 的用户预设目录
mkdir -p ~/.dsh/.agent-presets
cp -r brain-hands ~/.dsh/.agent-presets/brain-hands

# 2. web 模式：新建会话 → 预设选择 "brain-hands"
#    或 headless/web profile 设置默认：settings.yaml → agent-presets.default: brain-hands
```

依赖：DeepSeek 官方 API key（`~/.dsh/.credentials.yaml` 或 `DEEPSEEK_API_KEY` 环境变量，经 dsh 凭证服务读取）。

### 方式二：web 双视图（可选，浏览器端）

```bash
# 需要从 dsh 源码仓库构建 client 包：
cd packages/client/brain-hands
pnpm install && pnpm build    # 产出 lib/client.js

# 挂载（用户级 profile patch，不改官方 bundle）：
# ~/.dsh/profiles/web/cordis.patch.yml:
#   - insert:
#       - id: brain-hands-client
#         name: '@deepseek-ai/dsh-client-brain-hands'
# 并在 profile 的 node_modules 中链接/安装该包（见 dsh agent-presets 文档）
```

双视图：主视图显示大脑对话（🧠 思维链折叠），"执行"视图显示工具轨迹。

---

## 目前缺陷（如实）

1. **短中任务不优于直连**：大脑介入信息损耗（报告摘要 vs 全量上下文），Project2 87 vs anchored-standard 98。
2. **报告质量决定大脑决策**：当报告是工具调用日志时，大脑会困惑（"看不到结果"）、模仿输出 DSML 工具格式、或陷入探索循环（曾有 40 轮空转 0 修改的历史）。结构化报告（验证结果/变更状态）显著改善。
3. **隐藏测试盲区**：大脑无法看到 hidden 测试的断言细节，probe 未覆盖的语义（context 策略、CMake 依赖、迁移字段）三轮未命中。
4. **思维链偶发跟随**：报告含 let_me 表述时大脑会短期跟随；长对话后期有中文漂移。
5. **环境敏感**：Windows 下沙箱临时目录不可写时 hands 的 bash/python 受限（需设置 TMP/TEMP 到可写目录）。
6. **client 包安装较繁琐**：需要构建 + 用户级 profile 配置，不如 preset 目录拷贝直接。

---

## 未来优化

1. **验证驱动闭环**：buildReport 从"工具日志"改为"结构化结果"（git diff 统计 + 测试断言详情 + 清单状态）——大脑决策从盲飞变瞄准。
2. **BRAIN THREAD 思维链延续**：每轮把大脑 we_need 思维链摘要注入下轮（实验验证：深度 2.6×、风格稳定）。
3. **探索预算**：大脑连续 N 轮只发探索指令时注入"请下达修改指令"压力提示（已实现，待调优）。
4. **DSML 检测重试**：大脑输出工具调用格式时视为无效并重试（提示用自然语言）。
5. **probe 覆盖扩展**：给评测自检脚本增加更多检查项，缩小 hidden 盲区（评测设计层面，对所有架构公平）。
6. **client 包发布**：作为独立 npm 包发布，简化双视图安装。
7. **长任务压测**：在更长的任务（多模块、多文件）上验证韧性 vs 直连的上下文爆裂。

---

## 参考与致谢

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（agent-presets / cordis 机制）
- [xiaobright/dsh-anchored-standard](https://github.com/xiaobright/dsh-anchored-standard)（首请求锚定思路）
- [Greenhand-monster/dsh-deliberation-presets](https://github.com/Greenhand-monster/dsh-deliberation-presets)（工具目录-推理深度关系研究）
- [xiaobright/modeltest](https://github.com/xiaobright/modeltest)（Project2 评测库）

## License

MIT
