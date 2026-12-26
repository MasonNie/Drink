# Drink
# 安全 Agent V1 需求（终版）

## 目标

在同一靶场、同一模型下，验证极简 Cairn_Y 风格架构是否在 token / 轮次 / 成功率上方向性优于裸 pi 单循环。不是跑分，不是对标闭源 Cairn_Y，是架构对照实验。

## 最小组件（六件，其余默认推到 V2）

1. 外层 Loop：Decide → Execute → 落事件 循环，只有预算熔断 + Decider 显式终止两个停机信号。
2. FGS 只追加图：graph.jsonl，事件类型自定，实现时确定。
3. 双模式：同一 pi Loop，Decide 串行 + 干净上下文（每次从图投影重开，不继承 Execute），Execute 图只读 + 工具集。用 agentLoop 而非 continue 启动 Decide。
4. 一个靶场 + 一个模型：通过配置或 task.json 引用，不硬编码。V1 用 CTF CVE 小靶场 + 一个云端模型 profile。
5. trace.jsonl：LLM 请求/响应/usage + 工具调用元数据，用于归因。V1 架构与裸 pi 基线两边必须产出同一 schema，否则 token/耗时类核心指标不可比。
6. 裸 pi 基线：对照组，不是 V1 功能，是实验的一部分，trace schema 与 V1 对齐（见上）。

## Day 1 两条防御（仅此两条，不可省）

- 条件化 Fact：submit_fact 强制三个语义字段——条件（身份/路径/参数变体）、原始现象（原始状态码或关键响应片段）、未测变体（显式列出）。缺失即拒。字段命名实现时定。不做则 403 类失真从第一题污染图，实验结论不可用。
- 长输出截断：bash 输出超阈值（默认约 120 行）头尾保留 + 落盘 workspace/.tool_outputs/ + 返回指针。不做则 token 曲线被单次工具输出撑爆，V1 vs 裸 pi 对比失真。

## 一条零成本记录（不是功能，是可见性）

- 重复动作标记：Execute 每次动作在 trace.jsonl 里追加一个 repeat 字段——若该动作签名与图中已有失败/尝试记录重复，标记 true，不做任何拦截或行为改变。判重复的具体方式（参数归一化、签名算法）实现时按常见做法定，不作为评审点。
  用途：事后区分"架构问题"与"模型自己原地打转烧爆预算"，否则这两种情况在 token 曲线上无法区分，对照实验的"方向性"结论不可信。

## 明确不做（推到 V2，除非日志逼出来）

单写者队列（改用 pi 串行执行关掉 parallel）、bash 多级校验、stall 熔断（除上述零成本标记外不做任何拦截）、view_snapshot、scope 字面量检查、Observer、指针索引、覆盖表、智能压缩、WebUI。容器层隔离是唯一沙箱兜底。

## 对比实验设计

同一批靶场（3–5 道，含 1 道长输出题、1 道多身份试错题、1 道基线易解题）、同一模型、每道跑 ≥2 次，对比裸 pi 单循环 vs 极简 V1。主指标不是得分，是结构性信号：Decide 轮次与 token 占比、首个有效 Fact 前 token 消耗、Fact 条件字段完整率、长输出后下一轮 Decide 上下文长度变化、动作重复率（repeat 标记占比）。看方向一致性，不追求统计显著。

## 阶段

- 阶段零：核实 pi 最新版 API 契约，输出《能力清单》等确认。
- 阶段一：设计文档 + 类型定义，等确认。
- 阶段二：实现 + 1 道靶场冒烟 + 裸 pi 基线跑通。
- 阶段三：换 model_profile 不改代码跑通；TSecBench adapter 占位。

## 验收

CTF 靶场 1 道跑通，graph.jsonl 含条件化 Fact（三字段非空）、stop 事件存在；裸 pi 基线同题跑通，trace schema 与 V1 一致；inspect 可读。

## 给 Antigravity 的元指令

不确定点停下问：pi 最新版 API（阶段零先核实）。不是评审点、不许停下来问：模型精确字符串、容器名、事件字段命名、bin 白名单、repeat 判重复的具体算法——按常见约定填默认值。禁止引入 LangChain/LangGraph、RAG、MCP、Skills、固定角色 Subagent、重数据库、node-gyp 依赖、WebUI。阶段零确认前不写业务代码。
