/**
 * Self-contained offline-ready HTML/CSS/JS console for Drink.
 * Zero external CDNs, zero external fonts, zero frontend build step.
 * Tailored to Drink's FGS data model (Goal -> Decide -> Step -> 3-field Fact -> Stop)
 * and live execution progress tracking (no A/B compare view).
 */
export function renderUiHtml(): string {
  return String.raw`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Drink Console</title>
<style>
  :root {
    --bg: #0f1318;
    --bg-elev: #161c24;
    --bg-card: #1b222c;
    --bg-hover: #222b37;
    --border: #2a3442;
    --border-strong: #394659;
    --text: #e6edf3;
    --text-dim: #9aa7b8;
    --text-muted: #6e7b8c;
    --accent: #4c9aff;
    --accent-soft: rgba(76, 154, 255, 0.14);
    --green: #3fb950;
    --green-soft: rgba(63, 185, 80, 0.15);
    --amber: #d29922;
    --amber-soft: rgba(210, 153, 34, 0.16);
    --red: #f85149;
    --red-soft: rgba(248, 81, 73, 0.16);
    --purple: #a371f7;
    --purple-soft: rgba(163, 113, 247, 0.15);
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.5;
  }

  button, input, select, textarea {
    font-family: inherit;
    font-size: 13px;
    color: var(--text);
  }

  .app {
    display: grid;
    grid-template-columns: 272px minmax(0, 1fr);
    height: 100vh;
    overflow: hidden;
  }

  /* Sidebar */
  .sidebar {
    background: var(--bg-elev);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .sidebar-head {
    padding: 14px 14px 12px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 700;
    font-size: 15px;
    letter-spacing: 0.2px;
  }
  .brand-dot {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg-card);
    color: var(--text);
    cursor: pointer;
    font-size: 12px;
    font-weight: 500;
    transition: background 0.12s, border-color 0.12s;
  }
  .btn:hover { background: var(--bg-hover); }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-primary {
    background: #1f6feb;
    border-color: #388bfd;
    color: #fff;
  }
  .btn-primary:hover { background: #388bfd; }
  .btn-danger {
    background: rgba(248, 81, 73, 0.14);
    border-color: rgba(248, 81, 73, 0.45);
    color: #ff7b72;
  }
  .btn-danger:hover { background: rgba(248, 81, 73, 0.25); }
  .btn-link {
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid rgba(76, 154, 255, 0.35);
    background: var(--accent-soft);
    color: #79b8ff;
    font-family: var(--mono);
    font-size: 11px;
    cursor: pointer;
  }
  .btn-link:hover { background: rgba(76, 154, 255, 0.24); }

  .run-list {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .run-item {
    border: 1px solid transparent;
    border-radius: 8px;
    padding: 9px 10px;
    cursor: pointer;
    background: transparent;
    text-align: left;
    transition: background 0.12s, border-color 0.12s;
  }
  .run-item:hover { background: var(--bg-hover); }
  .run-item.active {
    background: var(--bg-card);
    border-color: var(--accent);
  }
  .run-item-top {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
  }
  .run-id-text {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
  }
  .run-item-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11px;
    color: var(--text-dim);
  }
  .run-item-sub {
    margin-top: 3px;
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--text-muted);
  }
  .status-dot.running {
    background: var(--accent);
    box-shadow: 0 0 0 0 rgba(76, 154, 255, 0.7);
    animation: pulse 1.6s infinite;
  }
  .status-dot.achieved { background: var(--green); }
  .status-dot.exhausted, .status-dot.blocked, .status-dot.budget_exceeded { background: var(--amber); }
  .status-dot.error, .status-dot.aborted { background: var(--red); }
  .status-dot.completed { background: var(--green); }

  @keyframes pulse {
    0% { box-shadow: 0 0 0 0 rgba(76, 154, 255, 0.7); }
    70% { box-shadow: 0 0 0 6px rgba(76, 154, 255, 0); }
    100% { box-shadow: 0 0 0 0 rgba(76, 154, 255, 0); }
  }

  /* Badges */
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.2px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-dim);
    white-space: nowrap;
  }
  .badge.v1 { color: #d2a8ff; background: var(--purple-soft); border-color: rgba(163, 113, 247, 0.35); }
  .badge.baseline { color: #8b949e; background: rgba(139, 148, 158, 0.12); border-color: rgba(139, 148, 158, 0.35); }
  .badge.running { color: #79b8ff; background: var(--accent-soft); border-color: rgba(76, 154, 255, 0.4); }
  .badge.achieved, .badge.completed, .badge.ok { color: #56d364; background: var(--green-soft); border-color: rgba(63, 185, 80, 0.4); }
  .badge.exhausted, .badge.blocked, .badge.budget_exceeded, .badge.warn { color: #e3b341; background: var(--amber-soft); border-color: rgba(210, 153, 34, 0.4); }
  .badge.error, .badge.aborted, .badge.err { color: #ff7b72; background: var(--red-soft); border-color: rgba(248, 81, 73, 0.4); }
  .badge.decide { color: #d2a8ff; background: var(--purple-soft); border-color: rgba(163, 113, 247, 0.35); }
  .badge.execute { color: #79b8ff; background: var(--accent-soft); border-color: rgba(76, 154, 255, 0.35); }

  /* Main content */
  .main {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }
  .main-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 16px 20px 28px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-dim);
    padding: 40px;
    text-align: center;
  }
  .empty-state h2 { margin: 0; font-size: 17px; color: var(--text); }

  /* Header & KPI strip */
  .header-card {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .header-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .header-title {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .header-title h1 {
    margin: 0;
    font-size: 17px;
    font-family: var(--mono);
  }
  .header-sub {
    margin-top: 3px;
    font-size: 12px;
    color: var(--text-dim);
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .progress-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .progress-wrap {
    flex: 1;
    min-width: 180px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .progress-bar {
    flex: 1;
    height: 7px;
    border-radius: 999px;
    background: var(--bg);
    border: 1px solid var(--border);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    background: var(--accent);
    border-radius: 999px;
    transition: width 0.25s ease;
  }
  .progress-fill.done { background: var(--green); }
  .progress-fill.warn { background: var(--amber); }
  .progress-label {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text-dim);
    white-space: nowrap;
  }

  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 8px;
  }
  .kpi {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 8px 10px;
    min-width: 0;
  }
  .kpi-label {
    font-size: 11px;
    color: var(--text-muted);
    margin-bottom: 2px;
  }
  .kpi-val {
    font-family: var(--mono);
    font-size: 14px;
    font-weight: 700;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kpi-sub {
    font-size: 11px;
    color: var(--text-dim);
    font-family: var(--mono);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Goal / Result banner */
  .banner {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .banner.achieved { border-color: rgba(63, 185, 80, 0.55); background: rgba(63, 185, 80, 0.06); }
  .banner.exhausted, .banner.blocked, .banner.budget_exceeded { border-color: rgba(210, 153, 34, 0.5); background: rgba(210, 153, 34, 0.05); }
  .banner.error, .banner.aborted { border-color: rgba(248, 81, 73, 0.5); background: rgba(248, 81, 73, 0.06); }
  .banner-label {
    font-size: 11px;
    font-weight: 700;
    color: var(--text-dim);
    text-transform: uppercase;
    letter-spacing: 0.5px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .banner-text {
    font-size: 13px;
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .banner-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    font-size: 12px;
    color: var(--text-dim);
  }
  .banner-meta code {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text);
    background: var(--bg);
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid var(--border);
  }
  .chip-fact {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 4px;
    border: 1px solid rgba(63, 185, 80, 0.45);
    background: var(--green-soft);
    color: #56d364;
    font-family: var(--mono);
    font-size: 11px;
    cursor: pointer;
  }

  /* Workspace 2-column grid */
  .workspace {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(320px, 0.95fr);
    gap: 14px;
    align-items: start;
  }
  .workspace.single {
    grid-template-columns: minmax(0, 1fr);
  }

  .panel {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 10px;
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }
  .panel-head {
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .panel-title {
    font-weight: 600;
    font-size: 13px;
  }
  .tabs {
    display: flex;
    gap: 4px;
  }
  .tab {
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-dim);
    cursor: pointer;
    font-size: 12px;
    font-weight: 500;
  }
  .tab:hover { background: var(--bg-hover); color: var(--text); }
  .tab.active {
    background: var(--bg-card);
    border-color: var(--border-strong);
    color: var(--text);
  }
  .panel-body {
    padding: 12px;
    min-width: 0;
  }

  /* SVG DAG */
  .dag-wrap {
    overflow: auto;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    min-height: 220px;
    max-height: 520px;
    padding: 8px;
  }
  .dag-legend {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--text-dim);
    margin-bottom: 8px;
  }
  .dag-legend span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .dag-node { cursor: pointer; }
  .dag-node rect { transition: stroke-width 0.12s, filter 0.12s; }
  .dag-node:hover rect { filter: brightness(1.18); }
  .dag-node.selected rect { stroke-width: 2.5px !important; }
  @keyframes nodePulse {
    0%, 100% { stroke-opacity: 1; }
    50% { stroke-opacity: 0.35; }
  }
  .dag-node.running rect { animation: nodePulse 1.4s infinite; }

  .node-detail {
    margin-top: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px;
  }
  .node-detail h3 {
    margin: 0 0 8px;
    font-size: 13px;
    font-family: var(--mono);
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* Rounds & 3-field Facts */
  .rounds-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .round-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .round-card.active-round { border-color: var(--accent); }
  .round-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .round-head-left {
    display: flex;
    align-items: center;
    gap: 8px;
    font-family: var(--mono);
    font-weight: 600;
    font-size: 12px;
  }
  .field-row {
    font-size: 12px;
    color: var(--text-dim);
    word-break: break-word;
  }
  .field-row strong { color: var(--text); font-weight: 600; }
  .fact-card {
    background: var(--bg-elev);
    border: 1px solid rgba(63, 185, 80, 0.35);
    border-left: 3px solid var(--green);
    border-radius: 6px;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .fact-claim {
    font-weight: 600;
    font-size: 12px;
    color: var(--text);
    word-break: break-word;
  }
  .fact-grid {
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr);
    gap: 4px 8px;
    font-size: 11.5px;
    align-items: start;
  }
  .fact-k {
    color: var(--text-muted);
    font-family: var(--mono);
  }
  .fact-v {
    color: var(--text-dim);
    word-break: break-word;
    white-space: pre-wrap;
  }
  .fact-v.mono {
    font-family: var(--mono);
    background: var(--bg);
    padding: 4px 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    color: var(--text);
  }
  .variant-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .variant-tag {
    background: var(--amber-soft);
    color: #e3b341;
    border: 1px solid rgba(210, 153, 34, 0.3);
    border-radius: 4px;
    padding: 1px 6px;
    font-size: 11px;
  }

  /* Live Stream */
  .stream-filters {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .stream-list {
    max-height: 620px;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .stream-item {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 7px 9px;
    font-size: 11.5px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .stream-item.boundary {
    background: rgba(163, 113, 247, 0.08);
    border-color: rgba(163, 113, 247, 0.32);
  }
  .stream-item.err-item {
    border-color: rgba(248, 81, 73, 0.45);
  }
  .stream-top {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    color: var(--text-dim);
    font-family: var(--mono);
    font-size: 11px;
  }
  .stream-cmd {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .stream-note {
    font-size: 11px;
    color: var(--text-muted);
    word-break: break-word;
  }

  /* Modals */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.68);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 100;
    padding: 18px;
  }
  .modal-backdrop.open { display: flex; }
  .modal {
    background: var(--bg-elev);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    width: min(680px, 100%);
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
  }
  .modal.wide { width: min(920px, 100%); }
  .modal-head {
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .modal-head h2 { margin: 0; font-size: 15px; }
  .modal-body {
    padding: 14px 16px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
  .modal-foot {
    padding: 11px 16px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .form-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .field.full { grid-column: 1 / -1; }
  .field label {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-dim);
  }
  .field input, .field select, .field textarea {
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 7px 9px;
    outline: none;
  }
  .field input:focus, .field select:focus, .field textarea:focus {
    border-color: var(--accent);
  }
  .field textarea {
    resize: vertical;
    min-height: 64px;
    font-family: var(--mono);
    font-size: 12px;
  }
  .form-err {
    color: #ff7b72;
    background: var(--red-soft);
    border: 1px solid rgba(248, 81, 73, 0.4);
    border-radius: 6px;
    padding: 7px 10px;
    font-size: 12px;
    display: none;
  }
  .form-err.show { display: block; }
  .checkbox-line {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-dim);
    cursor: pointer;
  }
  .pre-output {
    margin: 0;
    padding: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 65vh;
    overflow: auto;
  }

  .muted { color: var(--text-muted); }

  @media (max-width: 1180px) {
    .kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .workspace { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 760px) {
    .app { grid-template-columns: 1fr; grid-template-rows: 220px 1fr; }
    .sidebar { border-right: none; border-bottom: 1px solid var(--border); }
    .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .form-grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="sidebar-head">
      <div class="brand"><span class="brand-dot"></span><span>Drink Console</span></div>
      <button class="btn btn-primary" id="btnOpenLaunch" type="button">+ 新建运行</button>
    </div>
    <div class="run-list" id="runList">
      <div class="muted" style="padding:16px 8px;text-align:center;">正在加载运行列表...</div>
    </div>
  </aside>

  <main class="main">
    <div class="main-scroll" id="mainScroll">
      <div class="empty-state">
        <h2>选择左侧运行或发起新运行</h2>
        <div>实时查看 FGS 因果图、条件化 Fact、Execute 进度与工具输出落盘内容。</div>
      </div>
    </div>
  </main>
</div>

<!-- Launcher Modal -->
<div class="modal-backdrop" id="launchModal">
  <div class="modal">
    <div class="modal-head">
      <h2>启动新运行</h2>
      <button class="btn" type="button" id="btnCloseLaunch">关闭</button>
    </div>
    <form id="launchForm">
      <div class="modal-body">
        <div class="form-err" id="launchErr"></div>
        <div class="form-grid">
          <div class="field">
            <label for="cfgTask">任务配置（configs/*.json）</label>
            <select id="cfgTask" required></select>
          </div>
          <div class="field">
            <label for="cfgModel">模型配置（configs/*.json）</label>
            <select id="cfgModel" required></select>
            <div class="stream-note" id="modelKeyHint"></div>
          </div>
          <div class="field">
            <label for="cfgArch">架构模式</label>
            <select id="cfgArch">
              <option value="v1">V1（双模式 + FGS 图）</option>
              <option value="baseline">Baseline（裸 pi 单循环）</option>
            </select>
          </div>
          <div class="field">
            <label for="cfgRunId">Run ID（可选，留空自动生成）</label>
            <input id="cfgRunId" type="text" placeholder="例如：demo-v1-01" />
          </div>
          <div class="field full">
            <label for="cfgEndpoints">目标端点（逗号或换行分隔）</label>
            <textarea id="cfgEndpoints" placeholder="http://host.docker.internal:8080"></textarea>
          </div>
          <div class="field full">
            <label for="cfgObjective">任务目标（Objective）</label>
            <textarea id="cfgObjective"></textarea>
          </div>
          <div class="field full">
            <label for="cfgNotes">补充说明（Notes，可选）</label>
            <input id="cfgNotes" type="text" placeholder="可选：目标备注或环境说明" />
          </div>
          <div class="field">
            <label for="cfgMaxWall">最大墙钟时间（秒）</label>
            <input id="cfgMaxWall" type="number" min="1" step="1" />
          </div>
          <div class="field" id="stepBashField">
            <label for="cfgStepBash">每步 Bash 预算（V1）</label>
            <input id="cfgStepBash" type="number" min="1" step="1" />
          </div>
          <div class="field full">
            <div style="display:flex;gap:18px;flex-wrap:wrap;">
              <label class="checkbox-line"><input type="checkbox" id="cfgOverwrite" /> 覆盖同名目录（--overwrite）</label>
              <label class="checkbox-line"><input type="checkbox" id="cfgKeepContainer" /> 结束后保留容器（--keep-container）</label>
            </div>
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn" type="button" id="btnCancelLaunch">取消</button>
        <button class="btn btn-primary" type="submit" id="btnSubmitLaunch">开始运行</button>
      </div>
    </form>
  </div>
</div>

<!-- Spilled Output Modal -->
<div class="modal-backdrop" id="outputModal">
  <div class="modal wide">
    <div class="modal-head">
      <h2 id="outputTitle" style="font-family:var(--mono);font-size:13px;">输出预览</h2>
      <div style="display:flex;gap:8px;align-items:center;">
        <button class="btn" type="button" id="btnCopyOutput">复制</button>
        <button class="btn" type="button" id="btnCloseOutput">关闭</button>
      </div>
    </div>
    <div class="modal-body">
      <div class="stream-note" id="outputMeta"></div>
      <pre class="pre-output" id="outputContent"></pre>
    </div>
  </div>
</div>

<script>
(function () {
  var state = {
    runs: [],
    selectedRunId: null,
    detail: null,
    activeTab: 'dag',
    selectedNodeId: null,
    streamFilter: 'all',
    autoScroll: true,
    configs: { tasks: [], models: [] },
    lastRunsSig: '',
    lastDetailSig: '',
    detailTimer: null,
    runsTimer: null
  };

  function escHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtDur(ms) {
    var n = Number(ms || 0);
    if (n >= 1000) return (n / 1000).toFixed(1) + 's';
    return Math.round(n) + 'ms';
  }

  function fmtSec(sec) {
    var s = Math.max(0, Math.round(Number(sec || 0)));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m > 0 ? (m + 'm ' + r + 's') : (r + 's');
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function fmtPct(ratio) {
    if (ratio == null || isNaN(ratio)) return 'n/a';
    return (ratio * 100).toFixed(1) + '%';
  }

  function statusBadgeClass(status) {
    if (status === 'running') return 'running';
    if (status === 'achieved' || status === 'completed') return 'achieved';
    if (status === 'exhausted' || status === 'blocked' || status === 'budget_exceeded') return 'exhausted';
    if (status === 'error' || status === 'aborted') return 'error';
    return '';
  }

  function statusText(status) {
    var map = {
      running: '运行中',
      achieved: '已达成',
      exhausted: '已穷尽',
      blocked: '受阻',
      budget_exceeded: '超预算停止',
      error: '异常',
      aborted: '已中止',
      completed: '已完成',
      incomplete: '未完成'
    };
    return map[status] || status;
  }

  function fetchJson(url, opts) {
    return fetch(url, opts).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error((data && data.error) || ('HTTP ' + res.status));
        }
        return data;
      });
    });
  }

  function computeRunsSig(runs) {
    return runs.map(function (r) {
      return [r.runId, r.status, r.livePhase, r.elapsedSec, r.factsCount, r.bashCalls, r.totalTokens].join(':');
    }).join('|');
  }

  function computeDetailSig(d) {
    if (!d) return '';
    var lp = d.liveProgress || {};
    var gLen = d.graphEvents ? d.graphEvents.length : 0;
    var tLen = d.traceEvents ? d.traceEvents.length : 0;
    return [
      d.runId, d.status, lp.currentPhase, lp.elapsedSec, lp.currentStepBashCalls,
      gLen, tLen, d.metrics ? d.metrics.totalTokens : 0,
      state.activeTab, state.selectedNodeId || '', state.streamFilter
    ].join('|');
  }

  function renderRunList() {
    var el = document.getElementById('runList');
    if (!state.runs.length) {
      el.innerHTML = '<div class="muted" style="padding:18px 8px;text-align:center;">暂无运行记录<br/>点击右上角“+ 新建运行”</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < state.runs.length; i++) {
      var r = state.runs[i];
      var isActive = r.runId === state.selectedRunId;
      var cls = 'run-item' + (isActive ? ' active' : '');
      var archBadge = r.arch === 'v1' ? '<span class="badge v1">V1</span>' : (r.arch === 'baseline' ? '<span class="badge baseline">BASE</span>' : '<span class="badge">?</span>');
      var stCls = statusBadgeClass(r.status);
      html += '<button type="button" class="' + cls + '" data-run-id="' + escHtml(r.runId) + '">';
      html += '<div class="run-item-top">';
      html += '<span class="status-dot ' + escHtml(stCls) + '"></span>';
      html += '<span class="run-id-text" title="' + escHtml(r.runId) + '">' + escHtml(r.runId) + '</span>';
      html += archBadge;
      html += '</div>';
      html += '<div class="run-item-meta">';
      html += '<span>' + escHtml(r.livePhase) + '</span>';
      html += '<span>' + fmtSec(r.elapsedSec) + '</span>';
      html += '</div>';
      html += '<div class="run-item-sub">' + escHtml(r.modelLabel) + ' · bash ' + r.bashCalls + (r.arch === 'v1' ? (' · fact ' + r.factsCount) : '') + '</div>';
      html += '</button>';
    }
    el.innerHTML = html;
    var btns = el.querySelectorAll('.run-item');
    for (var j = 0; j < btns.length; j++) {
      btns[j].addEventListener('click', function () {
        selectRun(this.getAttribute('data-run-id'));
      });
    }
  }

  function buildDagSvg(detail) {
    var gs = detail.graphState;
    if (!gs || !gs.goal) {
      return '<div class="muted" style="padding:20px;text-align:center;">等待 FGS 图事件初始化...</div>';
    }
    var nodes = [];
    var edges = [];
    var pos = {};
    var nodeW = 196;
    var nodeH = 56;
    var colGap = 28;
    var rowGap = 44;

    var centerX = 330;
    nodes.push({
      id: gs.goal.goalId,
      kind: 'goal',
      title: gs.goal.goalId + ' · Goal',
      sub: gs.goal.objective,
      status: 'goal'
    });
    pos[gs.goal.goalId] = { x: centerX, y: 20, w: 230, h: 58 };

    var rounds = [];
    var roundMap = {};
    for (var i = 0; i < gs.stepOrder.length; i++) {
      var sid = gs.stepOrder[i];
      var s = gs.steps[sid];
      if (!s) continue;
      if (!roundMap[s.outerRound]) {
        roundMap[s.outerRound] = { round: s.outerRound, steps: [], facts: [] };
        rounds.push(roundMap[s.outerRound]);
      }
      roundMap[s.outerRound].steps.push(s);
    }
    for (var j = 0; j < gs.factOrder.length; j++) {
      var fid = gs.factOrder[j];
      var f = gs.facts[fid];
      if (!f) continue;
      if (!roundMap[f.outerRound]) {
        roundMap[f.outerRound] = { round: f.outerRound, steps: [], facts: [] };
        rounds.push(roundMap[f.outerRound]);
      }
      roundMap[f.outerRound].facts.push(f);
    }
    rounds.sort(function (a, b) { return a.round - b.round; });

    var curY = 20 + 58 + rowGap;
    var maxW = 680;
    var activeStepId = detail.liveProgress && detail.liveProgress.isRunning ? detail.liveProgress.currentStepId : null;

    for (var rIdx = 0; rIdx < rounds.length; rIdx++) {
      var grp = rounds[rIdx];
      var sCount = grp.steps.length;
      if (sCount > 0) {
        var totalSW = sCount * nodeW + (sCount - 1) * colGap;
        maxW = Math.max(maxW, totalSW + 80);
        var startX = Math.max(24, (maxW - totalSW) / 2);
        for (var si = 0; si < sCount; si++) {
          var step = grp.steps[si];
          var sx = startX + si * (nodeW + colGap);
          pos[step.stepId] = { x: sx, y: curY, w: nodeW, h: nodeH };
          nodes.push({
            id: step.stepId,
            kind: 'step',
            title: step.stepId + ' · R' + step.outerRound + ' (' + step.status + ')',
            sub: step.objective,
            status: step.status,
            isActive: step.stepId === activeStepId
          });
          if (step.basedOnFactIds && step.basedOnFactIds.length > 0) {
            for (var bi = 0; bi < step.basedOnFactIds.length; bi++) {
              edges.push({ from: step.basedOnFactIds[bi], to: step.stepId, kind: 'basedOn' });
            }
          } else {
            edges.push({ from: gs.goal.goalId, to: step.stepId, kind: 'goalStep' });
          }
        }
        curY += nodeH + rowGap;
      }

      var fCount = grp.facts.length;
      if (fCount > 0) {
        var totalFW = fCount * nodeW + (fCount - 1) * colGap;
        maxW = Math.max(maxW, totalFW + 80);
        var fStartX = Math.max(24, (maxW - totalFW) / 2);
        for (var fi = 0; fi < fCount; fi++) {
          var fact = grp.facts[fi];
          var fx = fStartX + fi * (nodeW + colGap);
          pos[fact.factId] = { x: fx, y: curY, w: nodeW, h: nodeH };
          nodes.push({
            id: fact.factId,
            kind: 'fact',
            title: fact.factId + ' · Fact',
            sub: fact.claim,
            status: 'fact'
          });
          edges.push({ from: fact.stepId, to: fact.factId, kind: 'stepFact' });
        }
        curY += nodeH + rowGap;
      }
    }

    if (gs.stop) {
      var stopId = 'stop';
      var stopLabel = 'Stop · ' + (gs.stop.outcome || gs.stop.reason);
      pos[stopId] = { x: Math.max(24, (maxW - 220) / 2), y: curY, w: 220, h: 54 };
      nodes.push({
        id: stopId,
        kind: 'stop',
        title: stopLabel,
        sub: gs.stop.summary,
        status: gs.stop.outcome || gs.stop.reason
      });
      if (gs.stop.supportingFactIds && gs.stop.supportingFactIds.length > 0) {
        for (var ci = 0; ci < gs.stop.supportingFactIds.length; ci++) {
          edges.push({ from: gs.stop.supportingFactIds[ci], to: stopId, kind: 'support' });
        }
      } else if (gs.stepOrder.length > 0) {
        edges.push({ from: gs.stepOrder[gs.stepOrder.length - 1], to: stopId, kind: 'goalStep' });
      }
      curY += 54 + 28;
    }

    // Re-center Goal node against final maxW
    pos[gs.goal.goalId].x = Math.max(24, (maxW - pos[gs.goal.goalId].w) / 2);

    var svg = '<svg width="100%" viewBox="0 0 ' + maxW + ' ' + Math.max(200, curY) + '" xmlns="http://www.w3.org/2000/svg">';
    svg += '<defs>';
    svg += '<marker id="arrGray" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="#4c5d73"/></marker>';
    svg += '<marker id="arrGreen" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="#3fb950"/></marker>';
    svg += '<marker id="arrBlue" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="#4c9aff"/></marker>';
    svg += '</defs>';

    for (var ei = 0; ei < edges.length; ei++) {
      var e = edges[ei];
      var p1 = pos[e.from];
      var p2 = pos[e.to];
      if (!p1 || !p2) continue;
      var x1 = p1.x + p1.w / 2;
      var y1 = p1.y + p1.h;
      var x2 = p2.x + p2.w / 2;
      var y2 = p2.y;
      var midY = (y1 + y2) / 2;
      var stroke = '#4c5d73';
      var dash = '';
      var marker = 'url(#arrGray)';
      var sw = '1.4';
      if (e.kind === 'basedOn') {
        stroke = '#4c9aff';
        dash = ' stroke-dasharray="4 3"';
        marker = 'url(#arrBlue)';
      } else if (e.kind === 'support') {
        stroke = '#3fb950';
        marker = 'url(#arrGreen)';
        sw = '2';
      } else if (e.kind === 'stepFact') {
        stroke = '#6e8ca8';
      }
      svg += '<path d="M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + midY + ', ' + x2 + ' ' + midY + ', ' + x2 + ' ' + y2 + '" fill="none" stroke="' + stroke + '" stroke-width="' + sw + '"' + dash + ' marker-end="' + marker + '" opacity="0.85" />';
    }

    for (var ni = 0; ni < nodes.length; ni++) {
      var n = nodes[ni];
      var np = pos[n.id];
      var fill = '#1b222c';
      var border = '#394659';
      var titleColor = '#e6edf3';
      if (n.kind === 'goal') {
        fill = '#1a2738';
        border = '#4c9aff';
        titleColor = '#79b8ff';
      } else if (n.kind === 'step') {
        fill = n.isActive ? '#172840' : '#201c2d';
        border = n.isActive ? '#4c9aff' : '#a371f7';
        titleColor = n.isActive ? '#79b8ff' : '#d2a8ff';
      } else if (n.kind === 'fact') {
        fill = '#16261d';
        border = '#3fb950';
        titleColor = '#56d364';
      } else if (n.kind === 'stop') {
        var isAch = n.status === 'achieved';
        fill = isAch ? '#172b1f' : '#2b2416';
        border = isAch ? '#3fb950' : '#d29922';
        titleColor = isAch ? '#56d364' : '#e3b341';
      }
      var nCls = 'dag-node' + (state.selectedNodeId === n.id ? ' selected' : '') + (n.isActive ? ' running' : '');
      var shortSub = String(n.sub || '').replace(/\s+/g, ' ').trim();
      if (shortSub.length > 26) shortSub = shortSub.slice(0, 26) + '…';
      svg += '<g class="' + nCls + '" data-node-id="' + escHtml(n.id) + '">';
      svg += '<rect x="' + np.x + '" y="' + np.y + '" width="' + np.w + '" height="' + np.h + '" rx="8" fill="' + fill + '" stroke="' + border + '" stroke-width="1.5" />';
      svg += '<text x="' + (np.x + 10) + '" y="' + (np.y + 21) + '" fill="' + titleColor + '" font-size="11.5" font-weight="700" font-family="ui-monospace, Menlo, Consolas, monospace">' + escHtml(n.title) + '</text>';
      svg += '<text x="' + (np.x + 10) + '" y="' + (np.y + 40) + '" fill="#b5c2d1" font-size="11">' + escHtml(shortSub) + '</text>';
      svg += '</g>';
    }

    svg += '</svg>';
    return svg;
  }

  function renderFactCard(f) {
    var html = '<div class="fact-card">';
    html += '<div class="fact-claim">[' + escHtml(f.factId) + '] ' + escHtml(f.claim) + '</div>';
    html += '<div class="fact-grid">';
    html += '<div class="fact-k">condition</div><div class="fact-v">' + escHtml(f.condition) + '</div>';
    html += '<div class="fact-k">rawObservation</div><div class="fact-v mono">' + escHtml(f.rawObservation) + '</div>';
    html += '<div class="fact-k">untestedVariants</div><div class="fact-v"><div class="variant-tags">';
    var uv = f.untestedVariants || [];
    for (var i = 0; i < uv.length; i++) {
      html += '<span class="variant-tag">' + escHtml(uv[i]) + '</span>';
    }
    html += '</div></div>';
    if (f.evidenceRefs && f.evidenceRefs.length > 0) {
      html += '<div class="fact-k">evidenceRefs</div><div class="fact-v">';
      for (var j = 0; j < f.evidenceRefs.length; j++) {
        html += '<button type="button" class="btn-link" data-output-ref="' + escHtml(f.evidenceRefs[j]) + '">' + escHtml(f.evidenceRefs[j]) + '</button> ';
      }
      html += '</div>';
    }
    html += '</div></div>';
    return html;
  }

  function renderSelectedNodeDetail(detail) {
    var gs = detail.graphState;
    if (!gs) return '';
    var id = state.selectedNodeId;
    if (!id) {
      return '<div class="node-detail muted">点击上方任意节点查看详情（Goal / Step / 三字段 Fact / Stop）。</div>';
    }
    if (gs.goal && id === gs.goal.goalId) {
      return '<div class="node-detail">' +
        '<h3>' + escHtml(gs.goal.goalId) + ' <span class="badge running">Goal</span></h3>' +
        '<div class="field-row"><strong>objective:</strong> ' + escHtml(gs.goal.objective) + '</div>' +
        '<div class="field-row"><strong>endpoints:</strong> ' + escHtml((gs.goal.target.endpoints || []).join(', ')) + '</div>' +
        (gs.goal.target.notes ? '<div class="field-row"><strong>notes:</strong> ' + escHtml(gs.goal.target.notes) + '</div>' : '') +
        '</div>';
    }
    if (id === 'stop' && gs.stop) {
      var supHtml = (gs.stop.supportingFactIds || []).map(function (fid) {
        return '<button type="button" class="chip-fact" data-jump-node="' + escHtml(fid) + '">' + escHtml(fid) + '</button>';
      }).join(' ');
      return '<div class="node-detail">' +
        '<h3>Stop <span class="badge ' + statusBadgeClass(gs.stop.outcome || gs.stop.reason) + '">' + escHtml(gs.stop.outcome || gs.stop.reason) + '</span></h3>' +
        '<div class="field-row"><strong>reason:</strong> ' + escHtml(gs.stop.reason) + '</div>' +
        (supHtml ? '<div class="field-row" style="margin-top:4px;"><strong>supportingFactIds:</strong> ' + supHtml + '</div>' : '') +
        '<div class="field-row" style="margin-top:6px;"><strong>summary:</strong> ' + escHtml(gs.stop.summary) + '</div>' +
        '</div>';
    }
    if (gs.facts[id]) {
      return '<div class="node-detail">' + renderFactCard(gs.facts[id]) + '</div>';
    }
    if (gs.steps[id]) {
      var s = gs.steps[id];
      var html = '<div class="node-detail">';
      html += '<h3>' + escHtml(s.stepId) + ' · R' + s.outerRound + ' <span class="badge decide">' + escHtml(s.status) + '</span></h3>';
      html += '<div class="field-row"><strong>objective:</strong> ' + escHtml(s.objective) + '</div>';
      html += '<div class="field-row"><strong>hypothesis:</strong> ' + escHtml(s.hypothesis) + '</div>';
      html += '<div class="field-row"><strong>basedOnFactIds:</strong> ' + escHtml((s.basedOnFactIds || []).join(', ') || 'none') + '</div>';
      if (s.summary) {
        html += '<div class="field-row" style="margin-top:4px;"><strong>summary:</strong> ' + escHtml(s.summary) + '</div>';
      }
      if (s.attempts && s.attempts.length > 0) {
        html += '<div style="margin-top:8px;display:flex;flex-direction:column;gap:4px;">';
        for (var i = 0; i < s.attempts.length; i++) {
          var a = s.attempts[i];
          var tag = a.timedOut ? 'TIMEOUT' : ('exit=' + (a.exitCode == null ? 'null' : a.exitCode));
          html += '<div class="stream-note" style="font-family:var(--mono);">• [' + escHtml(tag) + (a.durationMs != null ? ' | ' + fmtDur(a.durationMs) : '') + (a.repeat ? ' | repeat' : '') + '] ' + escHtml(a.commandPreview);
          if (a.outputRef) {
            html += ' <button type="button" class="btn-link" data-output-ref="' + escHtml(a.outputRef) + '">查看输出</button>';
          }
          html += '</div>';
        }
        html += '</div>';
      }
      html += '</div>';
      return html;
    }
    return '';
  }

  function renderRoundsView(detail) {
    var gs = detail.graphState;
    if (!gs || gs.stepOrder.length === 0) {
      return '<div class="muted" style="padding:18px;text-align:center;">等待 Decide 规划首个 Step...</div>';
    }
    var activeStepId = detail.liveProgress && detail.liveProgress.isRunning ? detail.liveProgress.currentStepId : null;
    var html = '<div class="rounds-list">';
    for (var i = 0; i < gs.stepOrder.length; i++) {
      var s = gs.steps[gs.stepOrder[i]];
      if (!s) continue;
      var bashMs = 0, timeouts = 0, repeats = 0;
      for (var ai = 0; ai < s.attempts.length; ai++) {
        bashMs += s.attempts[ai].durationMs || 0;
        if (s.attempts[ai].timedOut) timeouts++;
        if (s.attempts[ai].repeat) repeats++;
      }
      var isAct = s.stepId === activeStepId;
      html += '<div class="round-card' + (isAct ? ' active-round' : '') + '">';
      html += '<div class="round-head">';
      html += '<div class="round-head-left"><span>Round ' + s.outerRound + ' · ' + escHtml(s.stepId) + '</span><span class="badge ' + (isAct ? 'running' : 'decide') + '">' + escHtml(isAct ? 'running' : s.status) + '</span></div>';
      html += '<div class="stream-note" style="font-family:var(--mono);">basedOn: ' + escHtml((s.basedOnFactIds || []).join(', ') || 'none') + (s.attempts.length ? (' · bash ' + s.attempts.length + ' (' + fmtDur(bashMs) + ', timeout=' + timeouts + ', repeat=' + repeats + ')') : '') + '</div>';
      html += '</div>';
      html += '<div class="field-row"><strong>objective:</strong> ' + escHtml(s.objective) + '</div>';
      html += '<div class="field-row"><strong>hypothesis:</strong> ' + escHtml(s.hypothesis) + '</div>';
      if (s.summary) {
        html += '<div class="field-row"><strong>summary:</strong> ' + escHtml(s.summary) + '</div>';
      }
      for (var fi = 0; fi < s.factIds.length; fi++) {
        var f = gs.facts[s.factIds[fi]];
        if (f) html += renderFactCard(f);
      }
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderStream(detail) {
    var events = detail.traceEvents || [];
    var filter = state.streamFilter;
    var items = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev.type === 'run_start' || ev.type === 'run_end') continue;
      if (filter === 'bash' && !(ev.type === 'tool_call' && ev.toolName === 'bash')) continue;
      if (filter === 'fact' && !(ev.type === 'tool_call' && ev.toolName === 'submit_fact')) continue;
      if (filter === 'llm' && ev.type !== 'llm_call') continue;
      items.push(ev);
    }
    if (!items.length) {
      return '<div class="muted" style="padding:18px;text-align:center;">暂无匹配的实时事件</div>';
    }
    var html = '';
    for (var j = 0; j < items.length; j++) {
      var e = items[j];
      if (e.type === 'round_boundary') {
        html += '<div class="stream-item boundary"><div class="stream-top"><span class="badge decide">' + escHtml(e.phase) + '</span><span>R' + e.outerRound + (e.stepId ? ' · ' + escHtml(e.stepId) : '') + '</span><span>cumTokens=' + fmtNum(e.cumulativeTotalTokens) + '</span></div>';
        if (e.recordedFactIds && e.recordedFactIds.length) {
          html += '<div class="stream-note">落盘 Fact: ' + escHtml(e.recordedFactIds.join(', ')) + '</div>';
        }
        html += '</div>';
      } else if (e.type === 'llm_call') {
        var modeCls = e.mode === 'decide' ? 'decide' : (e.mode === 'execute' ? 'execute' : 'baseline');
        var u = e.usage || {};
        html += '<div class="stream-item' + (e.response.stopReason === 'error' ? ' err-item' : '') + '">';
        html += '<div class="stream-top">';
        html += '<span class="badge ' + modeCls + '">' + escHtml(e.mode) + '</span>';
        html += '<span>' + (e.stepId ? escHtml(e.stepId) + ' ' : '') + (e.outerRound > 0 ? 'R' + e.outerRound + ' ' : '') + 't=' + e.turnIndex + '</span>';
        html += '<span>' + fmtDur(e.latencyMs) + '</span>';
        html += '<span>in=' + fmtNum(u.input) + ' cache=' + fmtNum(u.cacheRead) + ' out=' + fmtNum(u.output) + '</span>';
        if (e.response.thinkingChars > 0) html += '<span>think=' + fmtNum(e.response.thinkingChars) + 'c</span>';
        html += '</div>';
        var toolList = (e.response.toolCallNames || []).join(', ') || '(text only)';
        html += '<div class="stream-note">stop=' + escHtml(e.response.stopReason) + ' · calls: ' + escHtml(toolList) + (e.response.errorMessage ? ' · err: ' + escHtml(e.response.errorMessage) : '') + '</div>';
        html += '</div>';
      } else if (e.type === 'tool_call') {
        var isErr = e.isError;
        html += '<div class="stream-item' + (isErr ? ' err-item' : '') + '">';
        html += '<div class="stream-top">';
        html += '<span class="badge ' + (e.toolName === 'submit_fact' ? (e.factValidation && e.factValidation.accepted ? 'ok' : 'err') : (e.mode === 'decide' ? 'decide' : 'execute')) + '">' + escHtml(e.toolName) + '</span>';
        html += '<span>' + (e.stepId ? escHtml(e.stepId) + ' ' : '') + 't=' + e.turnIndex + '</span>';
        if (e.toolName === 'bash') {
          if (e.isError) html += '<span class="badge err">BLOCKED</span>';
          else if (e.timedOut) html += '<span class="badge warn">TIMEOUT</span>';
          else html += '<span class="badge">exit=' + escHtml(e.exitCode == null ? 'null' : e.exitCode) + '</span>';
          if (e.repeat) html += '<span class="badge warn">repeat</span>';
          if (e.truncation && e.truncation.truncated) html += '<span class="badge warn">truncated</span>';
        } else if (e.toolName === 'submit_fact' && e.factValidation) {
          html += '<span class="badge ' + (e.factValidation.accepted ? 'ok' : 'err') + '">' + (e.factValidation.accepted ? 'accepted' : 'rejected') + '</span>';
        }
        html += '<span>' + fmtDur(e.durationMs) + '</span>';
        html += '</div>';
        html += '<div class="stream-cmd">' + escHtml(e.argsSummary) + '</div>';
        if (e.factValidation && e.factValidation.rejectReason) {
          html += '<div class="stream-note" style="color:#ff7b72;">' + escHtml(e.factValidation.rejectReason) + '</div>';
        }
        if (e.truncation && e.truncation.outputRef) {
          html += '<div><button type="button" class="btn-link" data-output-ref="' + escHtml(e.truncation.outputRef) + '">查看完整输出 (' + e.truncation.rawLines + ' 行)</button></div>';
        }
        html += '</div>';
      }
    }
    return html;
  }

  function renderMain() {
    var container = document.getElementById('mainScroll');
    var d = state.detail;
    if (!d) {
      container.innerHTML = '<div class="empty-state"><h2>选择左侧运行或发起新运行</h2><div>实时查看 FGS 因果图、条件化 Fact、Execute 进度与工具输出落盘内容。</div></div>';
      return;
    }

    var lp = d.liveProgress || {};
    var m = d.metrics || {};
    var stCls = statusBadgeClass(d.status);
    var runStart = (d.traceEvents || []).find(function (e) { return e.type === 'run_start'; });
    var runEnd = [].concat(d.traceEvents || []).reverse().find(function (e) { return e.type === 'run_end'; });
    var stopEv = d.graphState && d.graphState.stop;
    var modelLabel = runStart ? (runStart.provider + '/' + runStart.modelId) : (d.snapshot ? (d.snapshot.modelProfile.provider + '/' + d.snapshot.modelProfile.modelId) : 'unknown');
    var targetObj = (d.graphState && d.graphState.goal) ? d.graphState.goal : (d.snapshot ? { objective: d.snapshot.task.objective, target: d.snapshot.task.target } : null);
    var cacheDenom = (m.totalInputTokens || 0) + (m.totalCacheReadTokens || 0);
    var cacheRate = cacheDenom > 0 ? (m.totalCacheReadTokens / cacheDenom) : null;
    var wallPct = lp.maxWallTimeSec ? Math.min(100, Math.round((lp.elapsedSec / lp.maxWallTimeSec) * 100)) : 0;
    var fillCls = lp.isRunning ? '' : (d.status === 'achieved' || d.status === 'completed' ? 'done' : 'warn');

    var html = '';

    // Header + KPI
    html += '<section class="header-card">';
    html += '<div class="header-top"><div>';
    html += '<div class="header-title"><h1>' + escHtml(d.runId) + '</h1>';
    html += '<span class="badge ' + (d.arch === 'v1' ? 'v1' : 'baseline') + '">' + (d.arch === 'v1' ? 'V1' : 'BASELINE') + '</span>';
    html += '<span class="badge ' + stCls + '">' + escHtml(statusText(d.status)) + ' · ' + escHtml(lp.currentPhase || '') + '</span></div>';
    html += '<div class="header-sub">' + escHtml(modelLabel) + ' · task: ' + escHtml(d.snapshot ? d.snapshot.task.taskId : (runStart ? runStart.taskId : '')) + '</div>';
    html += '</div><div class="header-actions">';
    if (lp.isRunning && lp.isManagedByUi) {
      html += '<button class="btn btn-danger" id="btnAbortRun" type="button">中止运行</button>';
    }
    html += '</div></div>';

    html += '<div class="progress-row">';
    if (lp.maxWallTimeSec) {
      html += '<div class="progress-wrap"><div class="progress-bar"><div class="progress-fill ' + fillCls + '" style="width:' + wallPct + '%"></div></div><span class="progress-label">墙钟 ' + fmtSec(lp.elapsedSec) + ' / ' + fmtSec(lp.maxWallTimeSec) + '</span></div>';
    } else {
      html += '<span class="progress-label">墙钟 ' + fmtSec(lp.elapsedSec) + '</span>';
    }
    if (d.arch === 'v1' && lp.isRunning && lp.currentStepId && lp.stepBashBudget) {
      html += '<span class="badge execute">Step ' + escHtml(lp.currentStepId) + ' Bash: ' + lp.currentStepBashCalls + ' / ' + lp.stepBashBudget + '</span>';
    }
    if (lp.maxTotalBashCalls) {
      html += '<span class="badge">总 Bash 上限: ' + lp.totalBashCalls + ' / ' + lp.maxTotalBashCalls + '</span>';
    }
    html += '</div>';

    html += '<div class="kpi-grid">';
    html += '<div class="kpi"><div class="kpi-label">耗时</div><div class="kpi-val">' + fmtSec(lp.elapsedSec) + '</div><div class="kpi-sub">' + (lp.isRunning ? '进行中' : '已结束') + '</div></div>';
    html += '<div class="kpi"><div class="kpi-label">LLM Calls</div><div class="kpi-val">' + fmtNum(m.totalLlmCalls) + '</div><div class="kpi-sub">' + (d.arch === 'v1' ? ('D=' + m.decideLlmCalls + ' · E=' + m.executeLlmCalls) : ('Base=' + m.baselineLlmCalls)) + '</div></div>';
    html += '<div class="kpi"><div class="kpi-label">Tokens</div><div class="kpi-val">' + fmtNum(m.totalTokens) + '</div><div class="kpi-sub">unc=' + fmtNum(m.totalUncachedTokens) + ' · hit ' + fmtPct(cacheRate) + '</div></div>';
    html += '<div class="kpi"><div class="kpi-label">Bash</div><div class="kpi-val">' + fmtNum(m.totalBashCalls) + '</div><div class="kpi-sub">repeat ' + fmtNum(m.repeatBashCalls) + ' (' + fmtPct(m.actionRepeatRate) + ')</div></div>';
    html += '<div class="kpi"><div class="kpi-label">Facts</div><div class="kpi-val">' + (d.graphState ? d.graphState.factOrder.length : '—') + '</div><div class="kpi-sub">' + (d.arch === 'v1' ? ('通过率 ' + fmtPct(m.factSubmitAcceptRate)) : '无图模式') + '</div></div>';
    html += '<div class="kpi"><div class="kpi-label">长输出截断</div><div class="kpi-val">' + fmtNum(m.longOutputCount) + '</div><div class="kpi-sub">Decide 占比 ' + fmtPct(m.decideTokenRatio) + '</div></div>';
    html += '</div></section>';

    // Goal banner
    if (targetObj) {
      html += '<section class="banner">';
      html += '<div class="banner-label">Goal 目标</div>';
      html += '<div class="banner-text">' + escHtml(targetObj.objective) + '</div>';
      html += '<div class="banner-meta"><span>endpoints: <code>' + escHtml((targetObj.target.endpoints || []).join(', ')) + '</code></span>';
      if (targetObj.target.notes) html += '<span>notes: ' + escHtml(targetObj.target.notes) + '</span>';
      html += '</div></section>';
    }

    // Final Outcome Banner
    if (!lp.isRunning && (runEnd || stopEv || d.summary)) {
      var finReason = (runEnd && runEnd.stopReason) || (stopEv && stopEv.reason) || (d.summary && d.summary.stopReason) || '';
      var finOutcome = (runEnd && runEnd.outcome) || (stopEv && stopEv.outcome) || (d.summary && d.summary.outcome) || '';
      var finSummary = (runEnd && runEnd.summary) || (stopEv && stopEv.summary) || (d.summary && d.summary.summary) || '';
      var supIds = (stopEv && stopEv.supportingFactIds) || [];
      var bCls = statusBadgeClass(finOutcome || finReason);
      html += '<section class="banner ' + escHtml(bCls) + '">';
      html += '<div class="banner-label">终态结果 <span class="badge ' + escHtml(bCls) + '">' + escHtml(finReason + (finOutcome ? ' (' + finOutcome + ')' : '')) + '</span></div>';
      html += '<div class="banner-text">' + escHtml(finSummary) + '</div>';
      if (supIds.length > 0) {
        html += '<div class="banner-meta"><span>supportingFactIds: ' + supIds.map(function (fid) {
          return '<button type="button" class="chip-fact" data-jump-node="' + escHtml(fid) + '">' + escHtml(fid) + '</button>';
        }).join(' ') + '</span></div>';
      }
      html += '</section>';
    }

    // Workspace
    var isV1 = d.arch === 'v1';
    html += '<section class="workspace' + (isV1 ? '' : ' single') + '">';

    if (isV1) {
      html += '<div class="panel">';
      html += '<div class="panel-head"><div class="tabs">';
      html += '<button type="button" class="tab' + (state.activeTab === 'dag' ? ' active' : '') + '" data-tab="dag">FGS 因果图</button>';
      html += '<button type="button" class="tab' + (state.activeTab === 'rounds' ? ' active' : '') + '" data-tab="rounds">分轮卡片流</button>';
      html += '</div><span class="stream-note">' + (d.graphState ? (d.graphState.stepOrder.length + ' Steps · ' + d.graphState.factOrder.length + ' Facts') : '') + '</span></div>';
      html += '<div class="panel-body">';
      if (state.activeTab === 'dag') {
        html += '<div class="dag-legend"><span>● 蓝: Goal / 运行中</span><span>● 紫: Step</span><span>● 绿: Fact / supportingFact</span><span>虚线: basedOnFactIds</span></div>';
        html += '<div class="dag-wrap">' + buildDagSvg(d) + '</div>';
        html += renderSelectedNodeDetail(d);
      } else {
        html += renderRoundsView(d);
      }
      html += '</div></div>';
    }

    // Stream panel
    html += '<div class="panel">';
    html += '<div class="panel-head"><span class="panel-title">实时进度流</span>';
    html += '<div class="stream-filters">';
    var filters = [['all', '全部'], ['bash', 'Bash'], ['fact', 'Fact'], ['llm', 'LLM']];
    for (var fi = 0; fi < filters.length; fi++) {
      var fv = filters[fi];
      html += '<button type="button" class="tab' + (state.streamFilter === fv[0] ? ' active' : '') + '" data-filter="' + fv[0] + '">' + fv[1] + '</button>';
    }
    html += '<label class="checkbox-line" style="margin-left:6px;"><input type="checkbox" id="chkAutoScroll"' + (state.autoScroll ? ' checked' : '') + ' />自动滚底</label>';
    html += '</div></div>';
    html += '<div class="stream-list" id="streamList">' + renderStream(d) + '</div>';
    html += '</div>';

    html += '</section>';

    var prevStreamEl = document.getElementById('streamList');
    var prevScrollTop = prevStreamEl ? prevStreamEl.scrollTop : 0;

    container.innerHTML = html;

    var newStreamEl = document.getElementById('streamList');
    if (newStreamEl) {
      if (state.autoScroll && lp.isRunning) {
        newStreamEl.scrollTop = newStreamEl.scrollHeight;
      } else {
        newStreamEl.scrollTop = prevScrollTop;
      }
    }

    // Wire events
    var abortBtn = document.getElementById('btnAbortRun');
    if (abortBtn) {
      abortBtn.addEventListener('click', function () {
        abortBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/abort', { method: 'POST' })
          .then(function () { refreshAll(); })
          .catch(function (err) { alert('中止失败: ' + err.message); abortBtn.disabled = false; });
      });
    }

    var tabBtns = container.querySelectorAll('[data-tab]');
    for (var ti = 0; ti < tabBtns.length; ti++) {
      tabBtns[ti].addEventListener('click', function () {
        state.activeTab = this.getAttribute('data-tab');
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var filterBtns = container.querySelectorAll('[data-filter]');
    for (var fli = 0; fli < filterBtns.length; fli++) {
      filterBtns[fli].addEventListener('click', function () {
        state.streamFilter = this.getAttribute('data-filter');
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var autoChk = document.getElementById('chkAutoScroll');
    if (autoChk) {
      autoChk.addEventListener('change', function () {
        state.autoScroll = this.checked;
      });
    }

    var nodeEls = container.querySelectorAll('[data-node-id]');
    for (var ni = 0; ni < nodeEls.length; ni++) {
      nodeEls[ni].addEventListener('click', function () {
        state.selectedNodeId = this.getAttribute('data-node-id');
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var jumpBtns = container.querySelectorAll('[data-jump-node]');
    for (var ji = 0; ji < jumpBtns.length; ji++) {
      jumpBtns[ji].addEventListener('click', function () {
        state.activeTab = 'dag';
        state.selectedNodeId = this.getAttribute('data-jump-node');
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var outBtns = container.querySelectorAll('[data-output-ref]');
    for (var oi = 0; oi < outBtns.length; oi++) {
      outBtns[oi].addEventListener('click', function () {
        openOutputModal(d.runId, this.getAttribute('data-output-ref'));
      });
    }
  }

  function openOutputModal(runId, ref) {
    var modal = document.getElementById('outputModal');
    document.getElementById('outputTitle').textContent = ref;
    document.getElementById('outputMeta').textContent = '加载中...';
    document.getElementById('outputContent').textContent = '';
    modal.classList.add('open');
    fetchJson('/api/runs/' + encodeURIComponent(runId) + '/output?ref=' + encodeURIComponent(ref))
      .then(function (res) {
        document.getElementById('outputMeta').textContent =
          '文件: ' + res.filename + ' · 大小: ' + fmtNum(res.sizeBytes) + ' bytes' + (res.truncated ? ' (已截断显示前 256KB)' : '');
        document.getElementById('outputContent').textContent = res.content;
      })
      .catch(function (err) {
        document.getElementById('outputMeta').textContent = '读取失败';
        document.getElementById('outputContent').textContent = err.message;
      });
  }

  function syncTaskFormDefaults() {
    var sel = document.getElementById('cfgTask');
    var file = sel.value;
    var task = state.configs.tasks.find(function (t) { return t.file === file; });
    if (!task) return;
    document.getElementById('cfgEndpoints').value = ((task.target && task.target.endpoints) || []).join('\n');
    document.getElementById('cfgObjective').value = task.objective || '';
    document.getElementById('cfgNotes').value = (task.target && task.target.notes) || '';
    document.getElementById('cfgMaxWall').value = (task.budget && task.budget.maxWallTimeSec) || 900;
    document.getElementById('cfgStepBash').value = (task.budget && task.budget.stepBashBudget) || 15;
  }

  function syncModelHint() {
    var sel = document.getElementById('cfgModel');
    var m = state.configs.models.find(function (x) { return x.file === sel.value; });
    var hint = document.getElementById('modelKeyHint');
    if (!m) { hint.textContent = ''; return; }
    if (!m.apiKeyEnv) {
      hint.innerHTML = '<span style="color:#56d364;">免密钥自定义端点</span> (' + escHtml(m.provider + '/' + m.modelId) + ')';
    } else if (m.apiKeySet) {
      hint.innerHTML = '<span style="color:#56d364;">环境变量已就绪:</span> ' + escHtml(m.apiKeyEnv);
    } else {
      hint.innerHTML = '<span style="color:#e3b341;">未检测到环境变量:</span> ' + escHtml(m.apiKeyEnv) + '（启动前请先设置）';
    }
  }

  function openLaunchModal() {
    var errEl = document.getElementById('launchErr');
    errEl.classList.remove('show');
    errEl.textContent = '';
    fetchJson('/api/configs').then(function (data) {
      state.configs = data;
      var taskSel = document.getElementById('cfgTask');
      var modelSel = document.getElementById('cfgModel');
      taskSel.innerHTML = data.tasks.map(function (t) {
        return '<option value="' + escHtml(t.file) + '">' + escHtml(t.file + ' (' + t.taskId + ')') + '</option>';
      }).join('');
      modelSel.innerHTML = data.models.map(function (m) {
        return '<option value="' + escHtml(m.file) + '">' + escHtml(m.file + ' (' + m.modelId + ')') + '</option>';
      }).join('');
      syncTaskFormDefaults();
      syncModelHint();
      document.getElementById('launchModal').classList.add('open');
    }).catch(function (err) {
      alert('读取配置目录失败: ' + err.message);
    });
  }

  function selectRun(runId) {
    if (!runId) return;
    state.selectedRunId = runId;
    state.selectedNodeId = null;
    state.lastDetailSig = '';
    renderRunList();
    refreshDetail();
  }

  function refreshRuns() {
    return fetchJson('/api/runs').then(function (data) {
      state.runs = data.runs || [];
      if (!state.selectedRunId && state.runs.length > 0) {
        state.selectedRunId = state.runs[0].runId;
      }
      var sig = computeRunsSig(state.runs) + '::' + (state.selectedRunId || '');
      if (sig !== state.lastRunsSig) {
        state.lastRunsSig = sig;
        renderRunList();
      }
    }).catch(function () {});
  }

  function refreshDetail() {
    if (!state.selectedRunId) {
      renderMain();
      return Promise.resolve();
    }
    var targetId = state.selectedRunId;
    return fetchJson('/api/runs/' + encodeURIComponent(targetId)).then(function (detail) {
      if (state.selectedRunId !== targetId) return;
      state.detail = detail;
      var sig = computeDetailSig(detail);
      if (sig !== state.lastDetailSig) {
        state.lastDetailSig = sig;
        renderMain();
      }
      scheduleDetailPoll();
    }).catch(function () {
      scheduleDetailPoll();
    });
  }

  function scheduleDetailPoll() {
    if (state.detailTimer) clearTimeout(state.detailTimer);
    var running = state.detail && state.detail.liveProgress && state.detail.liveProgress.isRunning;
    state.detailTimer = setTimeout(refreshDetail, running ? 1200 : 5000);
  }

  function refreshAll() {
    refreshRuns().then(refreshDetail);
  }

  // Modal bindings
  document.getElementById('btnOpenLaunch').addEventListener('click', openLaunchModal);
  document.getElementById('btnCloseLaunch').addEventListener('click', function () {
    document.getElementById('launchModal').classList.remove('open');
  });
  document.getElementById('btnCancelLaunch').addEventListener('click', function () {
    document.getElementById('launchModal').classList.remove('open');
  });
  document.getElementById('btnCloseOutput').addEventListener('click', function () {
    document.getElementById('outputModal').classList.remove('open');
  });
  document.getElementById('btnCopyOutput').addEventListener('click', function () {
    var txt = document.getElementById('outputContent').textContent || '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt);
    }
  });
  document.getElementById('cfgTask').addEventListener('change', syncTaskFormDefaults);
  document.getElementById('cfgModel').addEventListener('change', syncModelHint);
  document.getElementById('cfgArch').addEventListener('change', function () {
    document.getElementById('stepBashField').style.display = this.value === 'v1' ? '' : 'none';
  });

  document.getElementById('launchForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var errEl = document.getElementById('launchErr');
    errEl.classList.remove('show');
    var submitBtn = document.getElementById('btnSubmitLaunch');
    submitBtn.disabled = true;
    var body = {
      arch: document.getElementById('cfgArch').value,
      taskFile: document.getElementById('cfgTask').value,
      modelFile: document.getElementById('cfgModel').value,
      runId: document.getElementById('cfgRunId').value.trim() || undefined,
      overwrite: document.getElementById('cfgOverwrite').checked,
      keepContainer: document.getElementById('cfgKeepContainer').checked,
      taskOverrides: {
        endpoints: document.getElementById('cfgEndpoints').value,
        objective: document.getElementById('cfgObjective').value,
        notes: document.getElementById('cfgNotes').value,
        maxWallTimeSec: document.getElementById('cfgMaxWall').value ? Number(document.getElementById('cfgMaxWall').value) : undefined,
        stepBashBudget: document.getElementById('cfgStepBash').value ? Number(document.getElementById('cfgStepBash').value) : undefined
      }
    };
    fetchJson('/api/runs/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      document.getElementById('launchModal').classList.remove('open');
      state.selectedRunId = res.runId;
      state.selectedNodeId = null;
      state.lastDetailSig = '';
      refreshAll();
    }).catch(function (err) {
      errEl.textContent = err.message;
      errEl.classList.add('show');
    }).finally(function () {
      submitBtn.disabled = false;
    });
  });

  refreshAll();
  state.runsTimer = setInterval(refreshRuns, 2000);
})();
</script>
</body>
</html>`;
}
