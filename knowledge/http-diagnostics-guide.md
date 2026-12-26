# HTTP Service Diagnostics Guide

This is a generic offline reference note demonstrating how Drink's local knowledge base (`kb_search` / `kb_read`) works. Replace or expand it with your own notes as needed.

## Initial Service Fingerprinting

When evaluating an HTTP endpoint, capture status line, response headers, and a bounded body sample before forming hypotheses:

- Record exact `Content-Type`, redirect targets (`Location`), caching headers, and custom application headers.
- Compare responses across `/`, `/robots.txt`, and a known nonexistent path to distinguish reverse-proxy responses from application-level 404 handlers.
- Save large static assets (HTML, JavaScript bundles, JSON schemas) to `/workspace` so they can be inspected incrementally with `grep`/`sed`/`head`/`tail` instead of flooding model context.

## Route and Method Scoping

Treat negative observations strictly as scoped to the exact request condition tested:

- A `403` on unauthenticated `GET /api/resource` does not imply `POST`, alternate headers, or sibling routes behave identically.
- A `404` on `/api/login` does not rule out `/api/auth/login` or front-end-defined API prefixes (`baseURL`).
- Record exact status codes, body excerpts, and untested variants (`condition`, `rawObservation`, `untestedVariants`).

## Handling Large Outputs

When a command or `web_fetch` response is truncated and spilled to `/workspace/.tool_outputs/`:

1. Use `grep -n` or `rg -n` to locate relevant line numbers.
2. Read only narrow line slices with `sed -n 'start,endp'`.
3. Cite the spilled file path in `evidenceRefs` when submitting structured Facts.

## 中文检索示例：长输出与接口诊断

排查 Web 服务接口或静态资源时，优先记录原始响应状态码、响应头和关键正文片段。遇到超长 JS 或日志输出，先落盘到 `/workspace`，再按行号切片读取，避免上下文膨胀。
