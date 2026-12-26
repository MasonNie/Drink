# Drink

极简 Cairn_Y 风格安全 Agent 架构对照实验框架：在同一外部授权靶场、同一云端模型下，对照 **双模式 + FGS 只追加图（V1）** 与 **裸 `pi` 单循环基线** 在 token 消耗、轮次、上下文增长与重复动作率等结构性信号上的方向性差异。

> **使用声明**：本项目仅用于已获得明确授权的靶场、CTF、基准评测与内部研究环境，不内置任何目标或漏洞利用脚本。

---

## 核心架构与边界

基于 [`@earendil-works/pi-agent-core@1.11.0`](https://www.npmjs.com/package/@earendil-works/pi-agent-core) 与 [`@earendil-works/pi-ai@1.11.0`](https://www.npmjs.com/package/@earendil-works/pi-ai) 构建（纯 ESM，零 `node-gyp` 原生依赖，无数据库、无重框架，内置零依赖本地控制台）。

- **第一性原理准则**：任何配置、工具、类型或控制逻辑必须证明“删掉会导致架构退化或实验失真”，拒绝出于惯性或“别人有”的叠甲。
- **外层 Loop（`Decide → Execute → 落事件`）**：正常停机信号仅两个——预算熔断（`budget_exceeded`，默认全局主停机线仅 `maxWallTimeSec: 900`；`maxTotalBashCalls` / `maxOuterRounds` / `maxTotalTokens` 均为可选、默认不限）与 Decider 显式终止（`decider_stop`）。
- **双模式同核循环**（统一 `runAgentLoop` + `toolExecution: "sequential"`）：
  - **Decide**：每次从 `graph.jsonl` 按 Prefix Cache 稳定顺序（`Goal → 只追加 Graph History → 动态 Budget`）投影出全新干净上下文（不继承 Execute 对话历史，不用 `agentLoopContinue`；每步 `attempts` 仅渲染汇总耗时与异常/截断/重复明细），严格仅暴露 `plan_step`、`stop_task` 两个工具；规划时须在 `basedOnFactIds` 列齐执行所需的全部前置事实，`stop_task(outcome="achieved")` 须引用真实存在的 `supportingFactIds` 并在 `summary` 中附带实证（其余 outcome 若传入 ID 亦校验存在性）。
  - **Execute**：单 Step 独立上下文，图只读（包含顶层 `# Overall Goal`、`O(1)` 图规模提示并展开 `basedOnFactIds`），严格仅暴露 `bash`、`query_graph`、`submit_fact` 三个工具；借鉴 Ncode 工具调用预算与 Cairn-Y `execute_conclude` 机制，用满 `stepBashBudget`（默认 `15` 次）或停手且有未落图发现时，自动切入只读 **CONCLUDE 态**（保持工具声明不变以保住 KV Cache 前缀命中，由 `beforeToolCall` 硬拦截非 `submit_fact` 调用，给 `stepWrapUpGrace` 默认 `2` 轮收尾），避免成果丢失返工。
  - **裸 `pi` 基线**：对照组，同一 `runAgentLoop` 单循环、同一沙箱、同一预算熔断器、同一 `trace.jsonl` Schema，严格仅暴露 `bash` 工具。
- **Day 1 两条防御**：
  - **条件化 Fact**：`submit_fact` 强制 `condition`（触发条件）、`rawObservation`（原始状态码/输出片段）、`untestedVariants`（非空未测变体列表）三个语义字段，缺失、空白或占位词直接以 `isError: true` 内联拒收。
  - **长输出截断**：`bash` 输出超过 `120` 行或 `24KB`（含单行压缩输出）时保留头尾并全文落盘至 `workspace/.tool_outputs/`，返回容器内可读指针 `/workspace/.tool_outputs/...` 供按需切片回查。
- **零成本 `repeat` 标记**：每次 `bash` 计算规范化动作签名，命中历史尝试仅在 `trace.jsonl` 记录 `repeat: true`（不拦截、不改变行为）。*注意：V1 跨多个清空上下文的 Step 对照持久化 `graph.jsonl` 全部历史尝试，裸 `pi` 基线仅对照单一连续会话内存历史，解读 `compare` 结果时请将其视为架构本身的结构性差异；仅靠墙钟 `maxWallTimeSec` 截止时也需结合 `bashCalls` 与 `bashCallsPerMin` 剥离换挡耗时。*
- **沙箱隔离**：控制面（编排器、LLM API Key、`graph.jsonl`、`trace.jsonl`）运行在宿主机，执行面为 Per-run 隔离 Docker 容器，仅 bind-mount `workspace/` 至容器 `/workspace`。Drink 代码层不封装任何专用渗透工具，镜像内容可随时通过 `task.json` 替换。

---

## 快速开始

### 环境要求

- `Node.js >= 22.19.0`
- `Docker`

### 1. 安装依赖、编译与测试

仓库 [.npmrc](.npmrc) 已默认配置中国大陆腾讯云 npm 源（备用华为云 `https://repo.huaweicloud.com/repository/npm/`，不使用阿里云/淘宝源）。

```bash
npm install
npm run build
npm test   # 运行单元测试 + 自包含 Docker 端到端冒烟测试
```

### 2. 构建瘦身 Kali 沙箱镜像

[docker/Dockerfile.kali](docker/Dockerfile.kali) 基于 `kalilinux/kali-rolling` 做瘦身（跳过 `kali-linux-default`、Metasploit、Burp、Wireshark 与大字典），默认使用中国大陆本地源（Docker Hub `docker.1ms.run`、中科大 Kali APT、清华 PyPI）：

```bash
docker build -t drink-kali-slim:latest -f docker/Dockerfile.kali docker
```

如需切换备用源（可通过 `--build-arg` 覆盖）：

```bash
docker build -t drink-kali-slim:latest -f docker/Dockerfile.kali docker \
  --build-arg BASE_IMAGE=docker.xuanyuan.me/kalilinux/kali-rolling \
  --build-arg KALI_APT_MIRROR=http://mirrors.tuna.tsinghua.edu.cn/kali \
  --build-arg PIP_INDEX_URL=https://mirrors.cloud.tencent.com/pypi/simple
```

> 若你本机已有现成的 Kali 或工具镜像，也可以跳过构建，直接在 `task.json` 的 `sandbox.image` 中指定镜像名。

### 3. 配置外部靶场与模型 Profile

```bash
cp configs/task.example.json configs/my-task.local.json
cp configs/model_profile.example.json configs/my-model.local.json
# 或使用自定义 OpenAI/Anthropic 兼容端点模板：
# cp configs/model_profile.custom.example.json configs/my-model.local.json
```

`*.local.json` 已加入 `.gitignore`，不会误提交。按 `model_profile` 中的 `apiKeyEnv` 设置对应环境变量，例如：

```bash
export DEEPSEEK_API_KEY="your-api-key"
```

### 4. 运行对照实验与查看报告

```bash
# 分别运行 V1 与裸 pi 基线
node dist/cli.js run-v1       --task configs/my-task.local.json --model configs/my-model.local.json --run-id demo-v1
node dist/cli.js run-baseline --task configs/my-task.local.json --model configs/my-model.local.json --run-id demo-base

# 查看单次摘要
node dist/cli.js inspect runs/demo-v1

# 生成 V1 vs 裸 pi 双臂结构性对比表
node dist/cli.js compare runs/demo-v1 runs/demo-base

# 启动零依赖本地实时进度控制台（可选，默认监听 http://127.0.0.1:3000）
node dist/cli.js ui --port 3000
```

常用参数：`--runs-dir <dir>`（默认 `runs`）、`--run-id <id>`、`--keep-container`（结束时保留容器用于排错）、`--overwrite`（覆盖已有同名运行目录，默认拒绝续写以防污染对照数据）。`ui` 支持 `--host`、`--port`、`--runs-dir`、`--configs-dir`，纯 `node:http` 零额外依赖、离线可用，包含单屏实时进度监控（自适应多行横向一屏适配 FGS 流程图、点击节点右侧直显详情与因果高亮、执行流与 `.tool_outputs/` 原文、0 token 一键导出/下载结构化 Markdown 报告、与主循环物理隔离的旁路只读问答与复盘区 `chat.jsonl`、运行中免暂停直发 Hint 纠偏并支持 V1 一键切回 Decide 重规划、支持 `maxWallTimeSec: 0` 不限时运行、运行中 `+10m` / 取消限时、触及墙钟时先执行 1 轮 CONCLUDE 收尾保住事实、以及基于已有 `graph.jsonl` + `workspace/` 一键原地续跑、基于内置模板发起并自动保存独立任务配置、复用配置、暂停/继续/中止/删除运行记录）以及**配置中心**（实时编辑保存独立 `*.local.json` 任务/沙箱与后端模型配置、支持内置模型目录与可取消的一键连通性测试及可配 `timeoutMs`（默认 `120000ms`）、密钥隔离存储于 `.env.local` 并即时生效，且保护 `*.example.json` 模板只读）。`inspect` 输出基于 `trace.jsonl` 的紧凑 `Action Timeline`（V1 与基线均可见关键 `bash` 步骤，被拦截动作标为 `BLOCKED`）以及 `stop` 事件的 `supportingFactIds` 与 `operatorHints`；`compare` 展示 `stopReason (outcome)`、`bashCallsPerMin`、`dPromptTokens`（含缓存完整提示词增量）、`uncachedTokens (input+output)`、`cacheReadTokens`、`operatorHints`、双臂最终 `Final Summaries`，并区分 `decideLlmCalls` 与 `executeOrBaseLlmCalls`。

---

## 运行产物与对比指标

每次运行会在 `runs/<run_id>/` 下生成（该目录已 gitignore）：

```text
runs/<run_id>/
├── task.snapshot.json   # 宿主机私有：脱敏任务与模型配置快照
├── graph.jsonl          # 宿主机私有：V1 FGS 只追加图（5 类事件）
├── trace.jsonl          # 宿主机私有：V1 / 基线同构 trace 日志
├── summary.json         # 宿主机私有：终态与指标汇总 JSON
└── workspace/           # 唯一挂载进容器 /workspace 的目录
    └── .tool_outputs/   # 超长 bash 输出全文落盘处
```

`inspect` 与 `compare` 输出以下 5 项结构性对比信号：

1. **Decide 轮次与 token 占比**（`decideLlmCalls`、`decideTokenRatio`）
2. **首个有效 Fact 前 token 消耗**（`tokensBeforeFirstValidFact`）
3. **Fact 条件字段完整率**（`submitFactAcceptRate`、`factConditionCompleteRate`）
4. **长输出后上下文长度变化**（`postLongOutputContextDeltas`：`usage.input` 与 `contextChars` 增量）
5. **动作重复率**（`actionRepeatRate`：`bash` 中 `repeat: true` 占比）

---

## 可选扩展能力（默认全部关闭）

为保持架构对照实验纯净，以下四项扩展能力默认全部关闭（`enabled: false`），不影响基础 V1 / Baseline 行为。支持**项目级默认**（`configs/capabilities.local.json`，可在 Web UI「配置中心 → 能力与知识库」实时调整）与**单任务 / 本次运行覆盖**（`task.capabilities`、启动弹窗复选框或 CLI 参数）：

- **本地知识库（`kb_search` / `kb_read`）**：基于零依赖中英文双语 BM25 的离线 Markdown/文本检索（目录默认 `knowledge/`），按标题切块并返回行号范围供按需切片读取。
- **模块化 Skills（`read_skill`）**：自动发现 `<skillsDir>/<name>/SKILL.md`（目录默认 `skills/`），Decide 仅在投影中看到精简的一行目录清单，Execute / Baseline 按需读取全文与附件。
- **WebFetch（`web_fetch`）**：宿主机侧抓取外部 HTTP/HTTPS 文档并转为可读纯文本（内置 SSRF / 私网地址防护、域名黑白名单、逐跳重定向校验，超长内容同样走 `.tool_outputs/` 截断落盘）。
- **WebSearch（`web_search`）**：宿主机侧检索，支持 `bing_rss`（默认）、`duckduckgo_html`、`github_code`、`custom_json` 四种可切换后端。

CLI 覆盖参数：`--enable-kb`、`--enable-skills`、`--enable-webfetch`、`--enable-websearch`、`--disable-capabilities`（强制全关用于消融对比）。

---

## 项目结构

```text
Drink/
├── docs/
│   ├── requirements.md      # 原始需求文档（V1 终版）
│   └── design.md            # 阶段一架构设计文档
├── docker/
│   └── Dockerfile.kali      # 瘦身 Kali 沙箱镜像模板（大陆源）
├── configs/                 # 任务与模型 Profile 示例配置（capabilities.local.json 已 gitignore）
├── knowledge/               # 可选离线本地知识库（.md / .txt，默认关闭）
├── skills/                  # 可选模块化 Skills（<name>/SKILL.md，默认关闭）
├── src/
│   ├── types/               # Config / Graph / Trace / Runtime 类型契约
│   ├── config/              # 配置加载、能力配置合并与 pi-ai 模型 Profile 解析
│   ├── capabilities/        # 离线 BM25 KB、Skills 发现、SSRF 防护 WebFetch/WebSearch
│   ├── graph/               # graph.jsonl 存储、纯归约、签名与 Decide 投影
│   ├── sandbox/             # Docker 容器执行器与长输出截断落盘
│   ├── trace/               # 统一 TraceCollector 与 streamFn 包装器
│   ├── tools/               # bash / submit_fact / query_graph / decide / kb / skill / web 工具
│   ├── modes/               # loop-runner / decide / execute / baseline
│   ├── core/                # outer-loop / budget / pause / hint
│   ├── inspect/             # 指标计算与报告格式化
│   ├── ui/                  # 零依赖本地实时进度与配置控制台
│   ├── tests/               # 单元测试与 Docker 端到端冒烟测试
│   └── cli.ts               # CLI 入口
└── .npmrc                   # 大陆 npm 源配置（腾讯云）
```

---

## 文档与进度

- 需求文档：[docs/requirements.md](docs/requirements.md)
- 设计文档：[docs/design.md](docs/design.md)
- 当前进度：
  - **阶段零**：核实 `pi` 最新版 API 契约（`@earendil-works/pi-agent-core@1.11.0` / `pi-ai@1.11.0`）— 已完成
  - **阶段一**：设计文档与类型定义 — 已完成
  - **阶段二**：核心模块实现、基线、CLI、`Dockerfile.kali` 与 Docker E2E 冒烟 — 已完成
  - **阶段三**：切换 `model_profile` 零改代码实测、`TSecBench` Adapter 占位实现 — 待进行
