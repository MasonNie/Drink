# Local Knowledge Base (`knowledge/`)

本目录用于存放**离线可检索**的 Markdown / 纯文本资料（`.md`、`.markdown`、`.txt`）。Drink 使用内置的中英文双语 BM25 检索引擎，零外部依赖、零向量数据库。

## 启用与控制方式

默认关闭，不会改变基础 V1 / Baseline 对照实验行为。可以通过以下任意方式启用或关闭：

1. **Web UI 配置中心**：进入「配置中心 → 能力与知识库」，切换项目默认开关、在线增删改文档并测试检索效果。
2. **启动弹窗 / 任务配置**：在新建运行弹窗勾选「本地知识库 (KB)」，或在任务配置 `task.json` 的 `capabilities.kb.enabled` 中覆盖。
3. **CLI 参数**：`drink run-v1 ... --enable-kb`（或 `--disable-capabilities` 强制全关做消融对比）。

## 组织建议

- 按主题拆分小文件（例如 `http-diagnostics-guide.md`、`frameworks/<name>.md`）。
- 善用 `#`、`##`、`###` 标题分段，检索时会自动按标题切块并返回精确行号范围，方便模型按需调用 `kb_read` 读取片段，避免撑爆上下文。
