# Drink — 安全 Agent V1 设计文档（阶段一）

> 对应需求文档：[requirements.md](./requirements.md)  
> 对应阶段：阶段一（设计文档 + 类型定义，确认后进入阶段二实现）

---

## 1. 目标与边界

### 1.0 第一性原理准入准则（核心理念）
任何新增或保留的配置项、工具、类型、提示词或控制逻辑，都必须先回答两个问题：
1. 它解决的是不是本项目架构或对照实验的**真实刚需**？
2. **如果删掉它**，架构会不会退化，或者对照实验会不会失真？
凡是出于“以防万一 / 工程惯性 / 别的项目有所以我也加上”的设计，一律拒绝引入或立即清理。

### 1.1 实验目标
在同一靶场（外部独立提供，通过 `task.json` 引用）、同一云端模型（通过 `model_profile.json` 引用）下，验证极简 Cairn_Y 风格架构（**双模式 + FGS 只追加图**）是否在 token 消耗、轮次、上下文增长与重复率等结构性信号上方向性优于 **裸 `pi` 单循环基线**。

### 1.2 六件最小组件映射
1. **外层 Loop（`src/core/outer-loop.ts`）**：`Decide → Execute → 落事件` 串行闭环，仅接受两个正常停机信号：
   - `budget_exceeded`（预算熔断）
   - `decider_stop`（Decider 显式调用 `stop_task`）
   （异常不可恢复故障 / `SIGINT` 仍会落一条 `stop` 终态事件以确保 `graph.jsonl` 与 `inspect` 完整性。）
2. **FGS 只追加图（`src/graph/`）**：单文件 `graph.jsonl`，Append-Only，启动/决策时由纯函数 `reduceGraph(events)` 归约出内存 `GraphState`。
3. **双模式同核 Loop（`src/modes/`）**：统一基于 `@earendil-works/pi-agent-core@1.11.0`（已从废弃的 `@mariozechner/pi-*@0.73.1` 迁移至最新 `@earendil-works/pi-*@1.11.0`）的 `runAgentLoop`（与 `agentLoop` 共享同一底层 `runLoop`，且提供 `await emit(event)` 同步屏障，避免 `EventStream` observational 竞态）：
   - **Decide**：`toolExecution: "sequential"` + 干净上下文（每次从 `GraphState` 投影构造全新 `AgentContext { messages: [], tools }` + 首个 `SystemMessage` 与 `UserMessage`，绝不继承 Execute 历史，绝不调用 `agentLoopContinue`）。
   - **Execute**：`toolExecution: "sequential"` + 图只读 + 单一执行工具 `bash`（容器沙箱内）+ `query_graph`（只读）+ `submit_fact`（内联校验并暂存，由外层 Loop 落盘）。
4. **外部靶场 + 可切换模型配置（`src/config/`）**：`task.json` 与 `model_profile.json` 外部注入，不硬编码靶场或模型。
5. **统一可观测层（`src/trace/`）**：`trace.jsonl` 采集 LLM 请求/响应/usage/上下文长度 + 工具调用元数据 + 零成本 `repeat` 标记；V1 与裸 `pi` 基线共用同一 `TraceCollector` 与 `streamFn` 包装器，保证 Schema 100% 同构。
6. **裸 `pi` 基线（`src/modes/baseline.ts`）**：同一 `runAgentLoop` 单循环、同一 Kali 容器 `bash` 工具、同一预算熔断器、同一 `TraceCollector`，无 FGS 图、无 Decide/Execute 上下文重置、无 `submit_fact`。

### 1.3 明确不做（推至 V2）
严格禁止在 V1 引入：单写者队列（改用 `toolExecution: "sequential"`）、bash 多级校验/命令拦截、stall 熔断（除零成本 `repeat` 记录外不做任何拦截）、`view_snapshot`、scope 字面量检查、Observer、指针索引、覆盖表、智能压缩、WebUI，以及 LangChain/LangGraph、RAG、MCP、Skills、固定角色 Subagent、重数据库、`node-gyp` 依赖。

---

## 2. 目录与模块规划（阶段二落位）

```text
Drink/
├── docs/
│   └── design.md               # 本文档（阶段一交付）
├── docker/
│   └── Dockerfile.kali         # 轻量默认 Kali 工具容器镜像模板（阶段二）
├── configs/                    # 示例配置模板（不含真实密钥，阶段二）
│   ├── task.example.json
│   └── model_profile.example.json
├── src/
│   ├── types/                  # 阶段一交付：全部 TypeScript 类型契约
│   │   ├── config.ts           # TaskConfig / ModelProfile / SandboxConfig / BudgetConfig / BenchmarkAdapter
│   │   ├── graph.ts            # FGS GraphEvent / ConditionalFact / GraphState / DecideProjection
│   │   ├── trace.ts            # TraceEvent（V1 与基线同构）/ RunMetrics
│   │   ├── runtime.ts          # SandboxExecutor / BashExecResult / Decide & Execute Outcomes
│   │   └── index.ts
│   ├── config/                 # 配置加载与 ModelProfile -> pi-ai Model<Api> 解析（阶段二）
│   ├── graph/                  # graph.jsonl 读写、reduceGraph、Decide 投影、动作签名比对（阶段二）
│   ├── sandbox/                # Kali Docker 容器生命周期、docker exec、超时进程组强杀、长输出截断（阶段二）
│   ├── trace/                  # TraceCollector、traced streamFn、repeat 标记器（阶段二）
│   ├── tools/                  # bash、query_graph、submit_fact（三字段防御）、plan_step、stop_task（阶段二）
│   ├── modes/                  # decide.ts、execute.ts、baseline.ts（阶段二）
│   ├── core/                   # outer-loop.ts、budget.ts（阶段二）
│   ├── inspect/                # inspect（单次摘要）与 compare（V1 vs 裸 pi 对比表）（阶段二）
│   ├── adapters/               # tsecbench.ts 占位接口实现（阶段三）
│   └── cli.ts                  # CLI 入口：run-v1 / run-baseline / inspect / compare（阶段二）
└── runs/                       # 运行产物目录（已加入 .gitignore）
    └── <run_id>/
        ├── task.snapshot.json  # 宿主机私有：配置快照（脱敏）
        ├── graph.jsonl         # 宿主机私有：V1 FGS 只追加图（不挂进容器）
        ├── trace.jsonl         # 宿主机私有：V1 / 裸 pi 统一 trace（不挂进容器）
        └── workspace/          # 唯一 bind-mount 进容器 /workspace 的目录
            └── .tool_outputs/  # 超长 bash 输出原文落盘目录
```

---

## 3. 执行沙箱设计（瘦身 Kali Docker 容器）

借鉴 SWE-agent 的「宿主机控制面 + `docker exec` 工具容器」、Rabbit/Cairn 的「容器强隔离 + 单命令超时」以及 `N0b1e6/Ncode` 的「瘦身 `kali-rolling` 镜像策略」，规避将 LLM API Key 暴露到工具容器内的风险，同时保持对照实验变量干净：

1. **控制面 vs 执行面物理分离**
   - 宿主机运行 Node/TypeScript 编排器、`pi-agent-core` Loop、模型 API 调用、`graph.jsonl` 与 `trace.jsonl` 持久化；**Drink 代码层不封装任何专用渗透工具、对镜像内容无感**，仅暴露单一 `bash` 工具。
   - **默认镜像策略（瘦身 Kali，`docker/Dockerfile.kali`）**：基于 `kalilinux/kali-rolling`，**不安装** `kali-linux-default` 元包、Metasploit、Burp、Wireshark、超大字典等巨型依赖，仅按需安装少量高频轻量工具：`python3`（含 `requests`/`bs4`/`pycryptodome`/`pyjwt` 等常用库）、`curl`、`jq`、`git`、`netcat-openbsd`、`socat`、`dnsutils`、`nmap`、`ffuf`、`sqlmap`、`nikto`。同时允许在 `task.json` 的 `sandbox.image` 中直接替换为你本机已有的任意镜像。
   - **唯一挂载目录**：仅将宿主机 `runs/<run_id>/workspace` bind-mount 至容器 `/workspace`。`graph.jsonl`、`trace.jsonl` 与 LLM API Key 均不进入容器，物理保证「Execute 对图只读」与「密钥不可被容器内命令读取」。
2. **Per-run 生命周期（保障 A/B 对照干净）**
   - `containerMode: "ephemeral"`（默认）：每次运行新建全新容器（`docker run -d ... sleep infinity`），运行结束自动 `docker rm -f`（可配 `keepContainer: true` 便于排错），确保同一道题跑多次 V1 与裸 `pi` 间零残留文件串扰。
   - `containerMode: "attach"`（可选调试模式）：通过 `docker exec` 接入指定已有容器。
3. **外部靶场网络适配**
   - `sandbox.network` 支持：
     - `"bridge"`（默认，同时附加 `--add-host=host.docker.internal:host-gateway` 便于访问宿主机映射端口或局域网/远端靶场）
     - 已有 Docker network 名称（容器直接加入外部靶场所处的 Docker 网络）
     - `"host"`（兜底）
4. **容器层硬兜底（不做复杂 bash 校验）**
   - 单条 `bash` 命令超时（默认 `90s`），容器内以独立会话/进程组执行，超时向整组发 `SIGTERM` → `SIGKILL` 清理子进程。
   - 容器资源上限默认开启（`memoryMb: 2048`、`cpus: 2`、`pidsLimit: 256`，均可在配置覆盖），禁止挂载 `docker.sock`、默认非 `--privileged`。
5. **中国大陆本地源默认值（不使用阿里云 / 淘宝镜像源）**
   - **Docker Hub 基础镜像**：`docker.1ms.run`（备用 `docker.xuanyuan.me`、`docker.m.daocloud.io`；可通过 `--build-arg BASE_IMAGE=...` 或 Docker `daemon.json` 的 `registry-mirrors` 覆盖）。
   - **Kali APT 源**：中科大 `http://mirrors.ustc.edu.cn/kali`（备用清华 `http://mirrors.tuna.tsinghua.edu.cn/kali`；通过 `--build-arg KALI_APT_MIRROR=...` 覆盖；使用 HTTP 避免安装 `ca-certificates` 前的 TLS 引导问题，包签名仍由 `/usr/share/keyrings/kali-archive-keyring.gpg` 校验）。
   - **容器内 PyPI 源**：清华 `https://pypi.tuna.tsinghua.edu.cn/simple`（备用中科大 / 腾讯云；通过 `--build-arg PIP_INDEX_URL=...` 覆盖）。
   - **冒烟测试 Alpine APK 源**：清华 `https://mirrors.tuna.tsinghua.edu.cn/alpine`（通过 `DRINK_ALPINE_APK_MIRROR` 覆盖，基础镜像通过 `DRINK_SMOKE_BASE_IMAGE` 覆盖）。
   - **宿主机 npm 源（`.npmrc`）**：腾讯云 `https://mirrors.cloud.tencent.com/npm/`（备用华为云 `https://repo.huaweicloud.com/repository/npm/`）。

---

## 4. 核心机制设计

### 4.1 外层 Loop 状态机（V1）

```text
初始化：加载 task.json + model_profile.json -> 启动 Kali 容器 -> 写入 goal_init -> 写入 trace run_start

while (true):
  1. 检查预算（默认主停机线 `maxWallTimeSec: 900`；`maxTotalBashCalls` / `maxOuterRounds` / `maxTotalTokens` 为可选显式上限）
     └─ 超限 -> 追加 graph stop(reason="budget_exceeded") -> 结束
  2. 投影当前 GraphState -> 启动 Decide（干净上下文 + toolExecution:"sequential"）
     ├─ 若 Decide 调用 stop_task -> 追加 graph stop(reason="decider_stop") -> 结束
     ├─ 若 Decide 调用 plan_step -> 追加 graph step_planned -> 进入第 3 步
     └─ 若 Decide 超出单轮预算/未调用决策工具 -> 最多纠正重试 1 次，仍未产出则落 stop(reason="error") 退出
  3. 读取最新 GraphState（只读快照）-> 启动 Execute（单 Step 目标 + bash + query_graph + submit_fact）
     ├─ Execute 期间：
     │    • 每次 bash 执行完立即落盘超长输出（若超限）、计入 `bash` 预算、计算 actionSignature 与 repeat 标记并写入 trace.jsonl
     │    • 每次 submit_fact 实时校验三字段，缺失即返回 `{ isError: true, content, details }` 让模型补齐（1.11.0 原生支持保留 `details`）；通过则暂存到 stagedFacts[]
     │    • 探索用满 `stepBashBudget`（默认 15 次）或停手且存在未落图 `bash` 尝试时，经 `finishTurn` + `prepareNextTurn` 切入只读 **CONCLUDE 态**（保持工具声明不变以保住 KV Cache 前缀命中，仅注入收尾指令并由 `beforeToolCall` 硬拦截非 `submit_fact` 调用，给 `stepWrapUpGrace` 默认 2 轮收尾，交完即 `terminate: true`）
     └─ Execute 返回后，外层 Loop 原子追加：
          • 所有已校验通过的 fact_recorded 事件
          • 一条 step_completed 事件（含本步 attempts 签名摘要、耗时 `durationMs` 与生成的 factIds）
  4. 再次检查是否已在 Execute 内触发预算熔断 -> 若是则落 stop(reason="budget_exceeded") 退出，否则进入下一轮 Decide
```

### 4.2 双模式与 `@earendil-works/pi-agent-core@1.11.0` 契约绑定

> **依赖勘误同步**：执行 `npm install` 实测发现 `@mariozechner/pi-*@0.73.1` 已被官方标记 deprecated，最新正式版已迁移至 **`@earendil-works/pi-agent-core@1.11.0` + `@earendil-works/pi-ai@1.11.0` + `@earendil-works/pi-schema@1.11.0`**（同样纯 ESM、零 `node-gyp`、`node >= 22.19.0`）。关键契约变化已全部同步到下方设计与 `src/types/*`：
> - `AgentContext` 改为 `{ messages, tools }`，系统提示词与工具声明通过首条 `SystemMessage` 传入；
> - `shouldStopAfterTurn` 升级为 `finishTurn`（返回 `{ action: "end" | "continue" }`）；
> - `prepareNextTurn` 在 Execute 切入只读 CONCLUDE 态时保持 `tools` 声明不变以保住前缀缓存，仅注入收尾指令并配合 `beforeToolCall` 拦截非 `submit_fact` 调用；
> - `streamFn` 为显式必填参数，通过 `builtinModels()` / `createProvider()` 构建的 `models.streamSimple.bind(models)` 包装 `TraceCollector` 传入；
> - `AgentToolResult` 原生支持 `isError?: boolean` 且保留 `details`，`tool_execution_end` 与 `AssistantMessage` 原生自带 `durationMs`。

| 维度 | Decide 模式 | Execute 模式 | 裸 `pi` 基线 |
|---|---|---|---|
| **Loop 入口** | `runAgentLoop`（`agentLoop` 的同内核同步 `emit` 入口，并非改名；每次空 `messages: []` + `[SystemMessage, UserMessage]`，绝不用 `agentLoopContinue`） | `runAgentLoop`（每 Step 重建空 `messages: []`） | `runAgentLoop`（单次完整会话直至结束或熔断） |
| **工具并发** | `toolExecution: "sequential"` | `toolExecution: "sequential"` | `toolExecution: "sequential"` |
| **可用工具** | `plan_step`、`stop_task`（仅两工具，`stop_task(outcome="achieved")` 强校验非空且存在 `supportingFactIds`，其余 outcome 若传入 ID 亦校验存在性；无 `read_graph_detail`） | 探索期：`bash`、`query_graph`、`submit_fact`；CONCLUDE 态：工具声明保持不变（保 KV Cache），`beforeToolCall` 仅放行 `submit_fact` | `bash`（仅此 1 个执行工具） |
| **单轮直出** | `plan_step` / `stop_task` 返回 `terminate: true` | `submit_fact(finishStep: true)` 返回 `terminate: true` | 模型无 toolCall 时自然结束 |
| **预算熔断** | `finishTurn` 检查全局预算 + 内部 `maxDecideTurns`（默认 `3`） | `stepBashBudget`（默认 `15`）+ 内部 `stepWrapUpGrace`（默认 `2`）收尾 + 内部防空转 `maxStepTurns`（`max(stepBashBudget+10, 25)`）+ 默认 `maxWallTimeSec` | `finishTurn` 检查默认 `maxWallTimeSec` + 内部宽松防空转 `maxBaselineTurns`（未设步数上限时默认 `500`）+ 可选显式上限 |
| **上下文来源** | 纯图投影 `projectGraphForDecide(graphState)`（按 Prefix Cache 稳定顺序组织） | 顶层 `# Overall Goal` + 当前 Step 定义 + O(1) 图规模提示（总数与 ID 范围，不塞全历史索引）+ Decide `basedOnFactIds` 展开详情 | 全量历史消息累积（原生单循环） |

### 4.3 FGS 只追加图（`graph.jsonl`）

仅定义 5 类极简事件，所有状态均可从头重放：
1. `goal_init`：记录任务 `goalId`、`objective`、`target`、`createdAt`。
2. `step_planned`：记录 `stepId`、`outerRound`、`objective`、`hypothesis`、`basedOnFactIds`。
3. `fact_recorded`：记录 `factId`、`stepId`、`claim`、`condition`、`rawObservation`、`untestedVariants`、`evidenceRefs`。
4. `step_completed`：记录 `stepId`、`status`（`completed | budget_stopped | max_turns | error`）、`attempts`（每条 `bash` 动作的 `actionSignature`、`commandPreview`、`exitCode`、`durationMs?`、`outputRef`、`repeat`）、`factIds`、`summary`。
5. `stop`：记录 `reason`（`decider_stop | budget_exceeded | error | aborted`）、`outcome`、`summary`、`supportingFactIds`。

**Decide 图投影规则（`projectGraphForDecide`）**：
- 为最大化跨轮 Prefix Cache 命中率并防止长任务投影膨胀，投影按“静态 → 只追加历史 → 动态尾部”顺序输出：
  1. `# Goal`（静态任务目标）；
  2. `# Graph History`（标题不含可变计数；按 `stepOrder` 严格只追加渲染每个 Step 摘要、`attempts` 一行统计汇总 `bashTime/timeouts/repeats`，仅对 `TIMEOUT`、`[repeat]` 或截断溢出 `ref=...` 的异常命令附明细，并在该 Step 下内联其 `fact_recorded` 的三语义字段：`condition` / `rawObservation` / `untestedVariants`）；
  3. `# Budget`（动态可变区放在底部：轮次、已完 Step/Fact 数、bash 次数、墙钟、token）；
  4. `# Decision Instructions`（中性领域无关指令：把 `untestedVariants` 视为局部条件边界而非必做清单；明确 `basedOnFactIds` 是 Execute 干净上下文唯一自动展开的事实列表；仅当已有 Fact `rawObservation` 直接证明 `# Goal` 时才能调用 `stop_task(outcome="achieved")`，须引用真实存在的 `supportingFactIds` 并在 `summary` 原样附带实证）。
- **绝不把 Execute 的原始对话过程或长 bash 输出塞进 Decide 上下文**。

### 4.4 Day 1 两条防御

#### 防御 1：条件化 Fact（`submit_fact` 强制三字段）
`submit_fact` 参数除 `claim`（结论陈述）和可选 `evidenceRefs`、`finishStep` 外，**强制校验 3 个语义字段**（参数 Schema 使用 `@earendil-works/pi-schema`）：
1. `condition`（`string`）：明确身份/凭证/路径/方法/参数变体（如 `"anonymous GET /admin/config without Cookie"`）。
2. `rawObservation`（`string`）：原始状态码、关键响应头/体片段或命令行原始输出（如 `"HTTP/1.1 403 Forbidden; body: 'missing X-Admin-Token'"`）。
3. `untestedVariants`（`string[]`）：显式列出尚未验证的变体（如 `["authenticated user cookie", "POST /admin/config", "X-Forwarded-For / path normalization"]`）。

**拒收规则**：
- 缺失、类型不符、空白串、数组为空、或命中无效占位词（如 `"none"`, `"n/a"`, `"null"`, `"-"`, `"无"` 等单独作为整个字段值时），工具直接返回 `{ isError: true, content: [{ type: "text", text: "submit_fact rejected: ..." }], details: { accepted: false, rejectReason } }`。
- `pi-agent-core@1.11.0` 原生将 `isError: true` 作为错误 `toolResult` 回传模型促其当场补齐，同时保留 `details` 供 `TraceCollector` 精准记录 `factValidation.accepted = false`（用于统计「Fact 条件字段完整率」）。

#### 防御 2：长输出截断（`bash` 工具内置）
- 触发阈值：行数超过 `maxLines`（默认 `120` 行）**或**字节数超过 `maxBytes`（默认 `24576` 字节，防单行压缩 HTML/JSON 撑爆上下文）。
- 截断动作：
  1. 将完整原始 `stdout + stderr` 落盘至 `runs/<run_id>/workspace/.tool_outputs/<seq>_<toolCallId>.log`；
  2. 保留头部（默认前 `50` 行）+ 截断摘要块（总行数/总字节数 + 容器内可读指针 `/workspace/.tool_outputs/<seq>_<toolCallId>.log`）+ 尾部（默认后 `50` 行），若单行超长则同时做字符裁剪；
  3. 将截断元数据写入 `AgentToolResult.details`，供 `trace.jsonl` 记录 `truncated: true` 及原始/保留尺寸。
- **对照口径**：默认 V1 与裸 `pi` 基线共用同一 `bash` 工具（同阈值），同时在 `SandboxConfig` 留 `truncation.enabled` 开关，方便后续按需做消融实验。

### 4.5 零成本 `repeat` 标记
- 每次 `bash` 执行前计算规范化动作签名：对命令做首尾 trim、连续空白折叠、去除纯注释行后取规范串与短 SHA-256（`actionSignature`）。
- **V1 判定来源**：对照 `GraphState` 中全部历史 `step_completed.attempts` 的签名集合 + 当前 Step 内已执行动作签名集合。
- **裸 `pi` 基线判定来源**：对照当前会话内已执行动作签名集合。
- 命中则仅在 `trace.jsonl` 的 `tool_call` 事件写入 `repeat: true`（可选附 `repeatOf` 指向首次出现序号），**零拦截、零提示词注入、零行为改变**。
- **两臂结构性不对称说明（解读 `compare` 时须知）**：V1 的 `repeat` 跨多个清空上下文的 Execute Step、以持久化 `graph.jsonl` 中的全部历史 `attempts`（加当前 Step 已执行记录）为比对基准；裸 `pi` 基线无图结构，仅对照单一连续会话内存里的历史命令。这是两种架构本身的结构性差异而非缺陷，解读 `compare` 中的 `actionRepeatRate` 时须结合该前提，避免将该差异直接误读为“架构优劣”的证据。

---

## 5. `trace.jsonl` 统一 Schema 与对比指标映射

V1 与裸 `pi` 基线输出**完全一致的事件 Schema**（定义见 [src/types/trace.ts](../src/types/trace.ts)）：
- `run_start`：记录 `runId`、`arch`（`"v1" | "baseline"`）、`taskId`、`modelProfileId`、`provider`、`modelId`、关键配置摘要。
- `llm_call`：每次 LLM 响应结束落一条，包含 `mode`（`"decide" | "execute" | "baseline"`）、`outerRound`、`stepId?`、`turnIndex`、请求上下文体量（`contextMessageCount`、`contextChars`、`systemPromptChars`、`requestPayloadBytes?`）、响应元数据（`stopReason`、`responseId?`、`responseModel?`、`toolCallCount`、`toolCallNames`、`textChars`、`errorMessage?`）、`usage`（直接映射 `pi-ai` `Usage`）、累计 token（`cumulativeTotalTokens`）、`latencyMs`。
- `tool_call`：每次工具执行结束落一条，包含 `mode`、`outerRound`、`stepId?`、`turnIndex`、`toolCallId`、`toolName`、`argsSummary`、`isError`、`durationMs`、`actionSignature?`、`repeat`、`repeatOf?`、`truncation?`（`truncated`, `rawLines`, `rawBytes`, `keptLines`, `outputRef`）、`factValidation?`（仅 `submit_fact`：`accepted`, `rejectReason?`）。
- `round_boundary`：V1 记录每轮 Decide/Execute 边界与落盘 Fact ID（便于时间线对齐）。
- `run_end`：记录 `stopReason`、`outcome?`、总耗时与聚合 `RunMetrics`。

**5 个核心结构性对比信号的计算方式（全部由 `inspect` / `compare` 直接算出）**：
1. **Decide 轮次与 token 占比**：`llm_call[mode="decide"]` 的计数与 `sum(usage.totalTokens) / totalTokens`。
2. **首个有效 Fact 前 token 消耗**：第一条 `tool_call[toolName="submit_fact" && factValidation.accepted=true]` 之前所有 `llm_call` 的累计 `totalTokens`（基线记为 `null` 并报告总 token）。
3. **Fact 条件字段完整率**：
   - 提交侧：`accepted / (accepted + rejected)`；
   - 图落盘侧：`graph.jsonl` 中全部 `fact_recorded` 三字段均非空的比例（V1 验收硬门槛要求 100%）。
4. **长输出后下一轮 Decide 上下文长度变化**：每次 `tool_call[truncation.truncated=true]` 后，对比其后下一条 `llm_call[mode="decide"]` 与前一条 `llm_call[mode="decide"]` 的完整提示词 token（`usage.input + usage.cacheRead + usage.cacheWrite`，在报告中展示为 `dPromptTokens`，JSON 字段名保持 `deltaInputTokens` 兼容）与 `contextChars` 差值（基线对比相邻两条 `llm_call[mode="baseline"]` 的增量）。
5. **动作重复率**：`tool_call[toolName="bash" && repeat=true].length / tool_call[toolName="bash"].length`。

**墙钟截止下的吞吐不对称说明**：默认仅靠 `maxWallTimeSec` 截止时，V1 的 Decide/Conclude 切换和缓存行为可能使相同时间窗内的 `bashCalls` 总数与基线不同。解读 `compare` 时应将 `stopReason (outcome)` 与 `bashCalls (repeat/total)`、`bashCallsPerMin` 合并查看；若需严格固定交互次数变量，可在 `task.json` 显式设置可选的 `maxTotalBashCalls`。

---

## 6. 阶段三预留接口（TSecBench Adapter 占位）

在 [src/types/config.ts](../src/types/config.ts) 中预定义 `BenchmarkAdapter` 接口，阶段三只需实现 `TSecBenchAdapter` 将外部 benchmark 题目目录映射为标准 `TaskConfig`，外层 Loop、双模式、沙箱与 Trace 零改动。

---

## 7. 阶段一确认清单

请审阅本文档与 `src/types/*.ts` 类型定义，确认后即可进入**阶段二：实现 + 靶场冒烟 + 裸 `pi` 基线跑通**。
