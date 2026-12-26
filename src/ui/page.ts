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
    padding: 8px 10px;
    cursor: pointer;
    background: transparent;
    text-align: left;
    outline: none;
    transition: background 0.12s, border-color 0.12s;
  }
  .run-item:hover { background: var(--bg-hover); }
  .run-item:focus-visible { border-color: var(--accent); }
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
  .run-del-btn {
    width: 20px;
    height: 20px;
    border-radius: 4px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    font-size: 14px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
    flex-shrink: 0;
    opacity: 0.35;
    transition: opacity 0.12s, color 0.12s, background 0.12s, border-color 0.12s;
  }
  .run-item:hover .run-del-btn,
  .run-item.active .run-del-btn,
  .run-del-btn:focus-visible {
    opacity: 0.85;
  }
  .run-del-btn:hover {
    opacity: 1;
    color: #ff7b72;
    border-color: rgba(248, 81, 73, 0.45);
    background: var(--red-soft);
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
  .status-dot.paused { background: var(--amber); }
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
  .badge.paused { color: #e3b341; background: var(--amber-soft); border-color: rgba(210, 153, 34, 0.45); }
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
    min-height: 0;
  }
  .main-scroll.runs-mode {
    overflow: hidden;
    padding: 10px 14px;
    gap: 10px;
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

  /* Compact single-screen Run Topbar */
  .run-topbar {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 9px 12px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    flex-shrink: 0;
  }
  .topbar-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .topbar-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
    flex-wrap: wrap;
  }
  .topbar-left h1 {
    margin: 0;
    font-size: 15px;
    font-family: var(--mono);
    white-space: nowrap;
  }
  .topbar-meta {
    font-size: 11.5px;
    color: var(--text-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .progress-wrap {
    min-width: 140px;
    max-width: 240px;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .progress-bar {
    flex: 1;
    height: 6px;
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

  .kpi-strip {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 6px;
  }
  .kpi {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 5px 8px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .kpi-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }
  .kpi-label {
    font-size: 10.5px;
    color: var(--text-muted);
    white-space: nowrap;
  }
  .kpi-val {
    font-family: var(--mono);
    font-size: 12.5px;
    font-weight: 700;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kpi-sub {
    font-size: 10.5px;
    color: var(--text-dim);
    font-family: var(--mono);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .summary-strip {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 11.5px;
    color: var(--text-dim);
    border-top: 1px solid var(--border);
    padding-top: 6px;
    min-width: 0;
    flex-wrap: nowrap;
    overflow: hidden;
  }
  .summary-seg {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    overflow: hidden;
  }
  .summary-seg-btn {
    border: none;
    background: transparent;
    color: inherit;
    padding: 0;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    text-align: left;
  }
  .summary-seg-btn:hover .summary-text { color: var(--text); text-decoration: underline; }
  .summary-text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-dim);
  }
  .summary-seg.achieved .summary-text { color: #7ee787; }
  .summary-seg.exhausted .summary-text, .summary-seg.blocked .summary-text, .summary-seg.budget_exceeded .summary-text { color: #e3b341; }
  .summary-seg.error .summary-text, .summary-seg.aborted .summary-text { color: #ff7b72; }
  .chip-fact {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid rgba(63, 185, 80, 0.45);
    background: var(--green-soft);
    color: #56d364;
    font-family: var(--mono);
    font-size: 11px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .chip-fact:hover { background: rgba(63, 185, 80, 0.28); }
  .chip-step {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid rgba(163, 113, 247, 0.45);
    background: var(--purple-soft);
    color: #d2a8ff;
    font-family: var(--mono);
    font-size: 11px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .chip-step:hover { background: rgba(163, 113, 247, 0.28); }

  /* Single-screen split workspace */
  .run-split {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.55fr) minmax(350px, 0.95fr);
    gap: 10px;
    overflow: hidden;
  }
  .run-split.single {
    grid-template-columns: minmax(0, 1fr);
  }
  .run-split > .panel {
    height: 100%;
    min-height: 0;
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
    padding: 8px 11px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  .panel-title {
    font-weight: 600;
    font-size: 12.5px;
  }
  .tabs {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  .tab {
    padding: 3px 9px;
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
  .panel-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 12px;
  }

  /* Single-screen SVG DAG Stage */
  .dag-stage {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 8px 10px 10px;
    gap: 6px;
    overflow: hidden;
  }
  .dag-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  .dag-legend {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--text-dim);
  }
  .dag-legend span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .dag-zoom {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .dag-zoom .btn {
    padding: 2px 7px;
    font-size: 11px;
    font-family: var(--mono);
  }
  .dag-zoom .btn.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: #79b8ff;
  }
  .dag-canvas {
    flex: 1;
    min-height: 0;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    position: relative;
  }
  .dag-canvas.fit-mode {
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px;
  }
  .dag-canvas.fit-mode svg {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    display: block;
  }
  .dag-canvas.zoom-mode {
    overflow: auto;
    padding: 8px;
  }
  .dag-canvas.zoom-mode svg {
    display: block;
  }
  .dag-node { cursor: pointer; transition: opacity 0.14s; }
  .dag-node rect.node-box { transition: stroke-width 0.12s, filter 0.12s; }
  .dag-node:hover rect.node-box { filter: brightness(1.18); }
  .dag-node.dimmed { opacity: 0.35; }
  .dag-node.selected { opacity: 1; }
  .dag-node.selected rect.node-box {
    stroke-width: 2.6px !important;
    filter: drop-shadow(0 0 6px rgba(76, 154, 255, 0.45));
  }
  .dag-edge { transition: opacity 0.14s; pointer-events: none; }
  @keyframes nodePulse {
    0%, 100% { stroke-opacity: 1; }
    50% { stroke-opacity: 0.35; }
  }
  .dag-node.running rect.node-box { animation: nodePulse 1.4s infinite; }

  .node-detail {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .node-detail-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .node-detail h3 {
    margin: 0;
    font-size: 13px;
    font-family: var(--mono);
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    align-items: center;
  }
  .attempt-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .attempt-item {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 5px 8px;
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text-dim);
    word-break: break-word;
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
  .stream-toolbar {
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  .stream-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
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
    min-width: 0;
    flex-shrink: 0;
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
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .stream-cmd.expanded {
    max-height: 360px;
    overflow-y: auto;
    background: var(--bg-elev);
    padding: 6px 8px;
    border-radius: 4px;
    border: 1px solid var(--border);
  }
  .stream-note {
    font-size: 11px;
    color: var(--text-muted);
    white-space: pre-wrap;
    word-break: break-word;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .stream-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: 2px;
  }
  .badge.hint {
    color: #58d1ff;
    background: rgba(56, 189, 248, 0.14);
    border-color: rgba(56, 189, 248, 0.42);
  }
  .stream-item.hint-item {
    background: rgba(56, 189, 248, 0.08);
    border-color: rgba(56, 189, 248, 0.4);
  }
  .hint-card {
    background: rgba(56, 189, 248, 0.08);
    border: 1px solid rgba(56, 189, 248, 0.38);
    border-left: 3px solid #38bdf8;
    border-radius: 6px;
    padding: 7px 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
  }
  .hint-dock {
    display: none;
    flex-shrink: 0;
    border-top: 1px solid var(--border);
    background: var(--bg-elev);
    padding: 8px 14px;
  }
  .hint-dock.open {
    display: block;
  }
  .hint-form {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .hint-input {
    flex: 1;
    min-width: 220px;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 12.5px;
    color: var(--text);
  }
  .hint-input:focus {
    outline: none;
    border-color: #38bdf8;
  }
  .hint-dock-status {
    margin-top: 5px;
    font-size: 11px;
    color: var(--text-muted);
    min-height: 15px;
  }
  .hint-dock-status.ok { color: #58d1ff; }
  .hint-dock-status.err { color: #ff7b72; }
  .dock-mode-group {
    display: inline-flex;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 2px;
    gap: 2px;
    flex-shrink: 0;
  }
  .dock-mode-btn {
    border: none;
    background: transparent;
    color: var(--text-dim);
    font-size: 11.5px;
    font-weight: 600;
    padding: 4px 9px;
    border-radius: 4px;
    cursor: pointer;
    white-space: nowrap;
  }
  .dock-mode-btn:hover { color: var(--text); background: var(--bg-hover); }
  .dock-mode-btn.active {
    background: rgba(56, 189, 248, 0.2);
    color: #7dd3fc;
  }
  .dock-mode-btn.active.hint-mode {
    background: rgba(76, 154, 255, 0.22);
    color: #79b8ff;
  }
  .chat-toolbar {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 7px;
    flex-shrink: 0;
    background: var(--bg-elev);
  }
  .chat-quick-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .chat-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .chat-select {
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 3px 7px;
    font-size: 11.5px;
    max-width: 240px;
  }
  .chat-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .chat-msg {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .chat-msg.user {
    border-left: 3px solid var(--accent);
    background: rgba(76, 154, 255, 0.06);
  }
  .chat-msg.assistant {
    border-left: 3px solid #38bdf8;
    background: rgba(56, 189, 248, 0.06);
  }
  .chat-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--mono);
  }
  .chat-body {
    font-size: 12.5px;
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.55;
  }
  .chat-foot {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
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

  /* Sidebar nav switch */
  .nav-switch {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elev);
  }
  .nav-btn {
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-dim);
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    transition: background 0.12s, border-color 0.12s, color 0.12s;
  }
  .nav-btn:hover { background: var(--bg-hover); color: var(--text); }
  .nav-btn.active {
    background: var(--bg-card);
    border-color: var(--accent);
    color: var(--text);
  }

  /* Config Center */
  .cfg-shell {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .cfg-head {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .cfg-head h1 { margin: 0; font-size: 16px; }
  .cfg-layout {
    display: grid;
    grid-template-columns: 270px minmax(0, 1fr);
    gap: 14px;
    align-items: start;
  }
  .cfg-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 68vh;
    overflow-y: auto;
  }
  .cfg-item {
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 8px 10px;
    background: var(--bg);
    text-align: left;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .cfg-item:hover { background: var(--bg-hover); }
  .cfg-item.active {
    background: var(--bg-card);
    border-color: var(--accent);
  }
  .cfg-item-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .cfg-item-name {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cfg-section-title {
    font-size: 12px;
    font-weight: 700;
    color: var(--text-dim);
    border-bottom: 1px solid var(--border);
    padding-bottom: 5px;
    margin: 6px 0 2px;
  }
  .cfg-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }
  .cfg-actions-group {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .status-banner {
    border-radius: 7px;
    padding: 8px 11px;
    font-size: 12px;
    border: 1px solid var(--border);
    background: var(--bg);
    word-break: break-word;
    white-space: pre-wrap;
  }
  .status-banner.ok {
    border-color: rgba(63, 185, 80, 0.5);
    background: var(--green-soft);
    color: #56d364;
  }
  .status-banner.err {
    border-color: rgba(248, 81, 73, 0.5);
    background: var(--red-soft);
    color: #ff7b72;
  }
  .status-banner.info {
    border-color: rgba(76, 154, 255, 0.45);
    background: var(--accent-soft);
    color: #79b8ff;
  }
  details.cfg-adv {
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--bg);
    padding: 8px 10px;
  }
  details.cfg-adv summary {
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-dim);
  }
  .secret-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  .secret-table th, .secret-table td {
    text-align: left;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }
  .secret-table th {
    color: var(--text-muted);
    font-weight: 600;
    font-size: 11px;
    text-transform: uppercase;
  }
  .secret-input {
    background: var(--bg);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 5px 8px;
    width: 100%;
    min-width: 150px;
    font-family: var(--mono);
    font-size: 12px;
  }

  @media (max-width: 1180px) {
    .main-scroll.runs-mode { overflow-y: auto; }
    .kpi-strip { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .run-split { grid-template-columns: minmax(0, 1fr); overflow: visible; flex: none; }
    .run-split > .panel { height: auto; min-height: 360px; }
    .dag-canvas { min-height: 320px; }
    .cfg-layout { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 760px) {
    .app { grid-template-columns: 1fr; grid-template-rows: 220px 1fr; }
    .sidebar { border-right: none; border-bottom: 1px solid var(--border); }
    .kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .summary-strip { flex-wrap: wrap; }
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
    <div class="nav-switch">
      <button class="nav-btn active" id="navRuns" type="button">运行监控</button>
      <button class="nav-btn" id="navConfig" type="button">配置中心</button>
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
    <div class="hint-dock" id="hintDock">
      <form class="hint-form" id="hintForm">
        <div class="dock-mode-group">
          <button class="dock-mode-btn active" type="button" id="btnDockModeAsk">提问 / 报告</button>
          <button class="dock-mode-btn hint-mode" type="button" id="btnDockModeHint">发送 Hint</button>
        </div>
        <input class="hint-input" id="hintInput" type="text" maxlength="4000" placeholder="询问进展、卡点、已排除方向，或要求生成中文复盘报告（不干扰主循环）..." />
        <label class="checkbox-line" id="hintReplanWrap" title="立即结束当前 Execute 探索，切回干净上下文的 Decide 重新规划">
          <input type="checkbox" id="hintReplanNow" />
          <span>切回 Decide 重规划</span>
        </label>
        <button class="btn btn-primary" type="submit" id="btnSendHint">发送提问</button>
      </form>
      <div class="hint-dock-status" id="hintDockStatus"></div>
    </div>
  </main>
</div>

<!-- Launcher Modal -->
<div class="modal-backdrop" id="launchModal">
  <div class="modal">
    <div class="modal-head">
      <h2>新建任务并运行</h2>
      <button class="btn" type="button" id="btnCloseLaunch">关闭</button>
    </div>
    <form id="launchForm">
      <div class="modal-body">
        <div class="form-err" id="launchErr"></div>
        <div class="form-grid">
          <div class="field">
            <label for="cfgTemplate">配置模板（沙箱与预算预设）</label>
            <select id="cfgTemplate" required></select>
            <div class="stream-note" id="templateHint"></div>
          </div>
          <div class="field">
            <label for="cfgModel" style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
              <span>模型配置</span>
              <button type="button" class="btn-link" id="btnJumpModelCfg">去配置模型 →</button>
            </label>
            <select id="cfgModel" required></select>
            <div class="stream-note" id="modelKeyHint"></div>
          </div>
          <div class="field">
            <label for="cfgTaskId">任务名称 / ID（taskId）</label>
            <input id="cfgTaskId" type="text" required placeholder="例如：target-a-01" />
          </div>
          <div class="field">
            <label for="cfgArch">架构模式</label>
            <select id="cfgArch">
              <option value="v1">V1（双模式 + FGS 图）</option>
              <option value="baseline">Baseline（裸 pi 单循环）</option>
            </select>
          </div>
          <div class="field full">
            <label for="cfgEndpoints">目标端点（逗号或换行分隔）</label>
            <textarea id="cfgEndpoints" required placeholder="http://host.docker.internal:8080"></textarea>
          </div>
          <div class="field full">
            <label for="cfgObjective">任务目标（Objective）</label>
            <textarea id="cfgObjective" required></textarea>
          </div>
          <div class="field full">
            <label for="cfgNotes">补充说明（Notes，可选）</label>
            <input id="cfgNotes" type="text" placeholder="可选：目标备注或环境说明" />
          </div>
          <div class="field">
            <label for="cfgMaxWall">最大墙钟时间（秒，0 = 不限时）</label>
            <input id="cfgMaxWall" type="number" min="0" step="1" />
          </div>
          <div class="field" id="stepBashField">
            <label for="cfgStepBash">每步 Bash 预算（V1）</label>
            <input id="cfgStepBash" type="number" min="1" step="1" />
          </div>
          <div class="field">
            <label for="cfgSandboxImage">沙箱镜像（sandbox.image）</label>
            <input id="cfgSandboxImage" type="text" placeholder="drink-kali-slim:latest" />
          </div>
          <div class="field">
            <label for="cfgCmdTimeout">单命令超时（秒）</label>
            <input id="cfgCmdTimeout" type="number" min="1" step="1" />
          </div>
          <div class="field full">
            <label>扩展能力（默认继承项目/任务配置，可按本次运行覆盖）</label>
            <div style="display:flex;gap:14px;flex-wrap:wrap;padding:6px 10px;border:1px solid var(--border);border-radius:6px;background:var(--bg);">
              <label class="checkbox-line"><input id="cfgCapKb" type="checkbox" /> 本地知识库 (KB)</label>
              <label class="checkbox-line"><input id="cfgCapSkills" type="checkbox" /> Skills</label>
              <label class="checkbox-line"><input id="cfgCapWebFetch" type="checkbox" /> WebFetch</label>
              <label class="checkbox-line"><input id="cfgCapWebSearch" type="checkbox" /> WebSearch</label>
            </div>
          </div>
          <div class="field full">
            <label for="cfgRunId">Run ID（可选，留空自动按任务 ID 生成）</label>
            <input id="cfgRunId" type="text" placeholder="留空自动生成唯一 Run ID" />
          </div>
          <div class="field full">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--border);border-radius:7px;background:var(--bg);">
              <label class="checkbox-line"><input type="checkbox" id="cfgSaveTask" checked /> 保存为独立任务配置（configs/）</label>
              <input id="cfgSaveTaskFile" type="text" style="flex:1;min-width:190px;font-family:var(--mono);font-size:12px;background:var(--bg-elev);border:1px solid var(--border-strong);border-radius:6px;padding:4px 8px;" placeholder="task-xxx.local.json" />
            </div>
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

<!-- Structured Markdown Report Modal -->
<div class="modal-backdrop" id="reportModal">
  <div class="modal wide">
    <div class="modal-head">
      <h2 id="reportTitle" style="font-size:14px;">运行报告（Markdown）</h2>
      <div style="display:flex;gap:8px;align-items:center;">
        <button class="btn" type="button" id="btnCopyReport">复制报告</button>
        <button class="btn btn-primary" type="button" id="btnDownloadReport">下载 .md</button>
        <button class="btn" type="button" id="btnCloseReport">关闭</button>
      </div>
    </div>
    <div class="modal-body">
      <div class="stream-note" id="reportMeta"></div>
      <pre class="pre-output" id="reportContent"></pre>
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
    rightTab: null,
    dagZoom: 'fit',
    selectedNodeId: null,
    streamFilter: 'all',
    autoScroll: true,
    expandedStreamKeys: {},
    streamTextCache: {},
    suppressAutoScrollOnce: false,
    configs: { configsDir: '', envFile: '', templates: [], tasks: [], models: [], secrets: [] },
    builtinCatalog: { providers: [] },
    mainView: 'runs',
    cfgTab: 'models',
    taskEditorMode: 'form',
    selectedModelFile: null,
    selectedTaskFile: null,
    newDraftTaskId: '',
    newDraftModelId: '',
    taskTplDraft: null,
    draftFileManual: false,
    cfgMsg: null,
    cfgTestResult: null,
    cfgTesting: false,
    cfgTestAbort: null,
    hintDockRunId: null,
    hintFeedback: null,
    dockMode: 'ask',
    chatModelFile: '',
    chatLoadingRunId: null,
    chatAbort: null,
    chatError: null,
    reportRunId: null,
    reportFilename: 'report.md',
    reportMarkdown: '',
    capData: null,
    selectedKbPath: null,
    kbDraftNew: false,
    kbDraftContent: '',
    kbSearchQuery: '',
    kbSearchHits: null,
    selectedSkillName: null,
    skillDraftNew: false,
    skillDraftContent: '',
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
    if (status === 'paused') return 'paused';
    if (status === 'achieved' || status === 'completed') return 'achieved';
    if (status === 'exhausted' || status === 'blocked' || status === 'budget_exceeded') return 'exhausted';
    if (status === 'error' || status === 'aborted') return 'error';
    return '';
  }

  function statusText(status) {
    var map = {
      running: '运行中',
      paused: '已暂停',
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
      return [r.runId, r.status, r.livePhase, r.elapsedSec, r.factsCount, r.bashCalls, r.totalTokens, r.isManagedByUi ? '1' : '0', r.isPaused ? '1' : '0'].join(':');
    }).join('|');
  }

  function computeDetailSig(d) {
    if (!d) return '';
    var lp = d.liveProgress || {};
    var gLen = d.graphEvents ? d.graphEvents.length : 0;
    var tLen = d.traceEvents ? d.traceEvents.length : 0;
    var cLen = d.chatMessages ? d.chatMessages.length : 0;
    var expPrefix = (d.runId || '') + ':';
    var expKeys = Object.keys(state.expandedStreamKeys || {}).filter(function (k) {
      return state.expandedStreamKeys[k] && k.indexOf(expPrefix) === 0;
    }).sort().join(',');
    return [
      d.runId, d.status, lp.currentPhase, lp.elapsedSec, lp.maxWallTimeSec == null ? 'inf' : lp.maxWallTimeSec, lp.currentStepBashCalls,
      lp.isPaused ? '1' : '0', lp.pauseWaiting ? '1' : '0',
      lp.pendingHints ? lp.pendingHints.length : 0,
      d.metrics && d.metrics.operatorHintCount ? d.metrics.operatorHintCount : 0,
      gLen, tLen, cLen,
      state.chatLoadingRunId === d.runId ? '1' : '0',
      state.chatError && state.chatError.runId === d.runId ? state.chatError.text : '',
      d.metrics ? d.metrics.totalTokens : 0,
      state.activeTab, state.rightTab || '', String(state.dagZoom), state.selectedNodeId || '', state.streamFilter, expKeys
    ].join('|');
  }

  function syncMainScrollMode() {
    var ms = document.getElementById('mainScroll');
    if (!ms) return;
    ms.classList.toggle('runs-mode', state.mainView === 'runs' && Boolean(state.detail));
  }

  function syncHintDock() {
    var dock = document.getElementById('hintDock');
    if (!dock) return;
    var d = state.detail;
    var lp = d && d.liveProgress;
    var show = state.mainView === 'runs' && Boolean(d);
    dock.classList.toggle('open', show);
    if (!show) {
      if (state.mainView !== 'runs' || !d) {
        state.hintDockRunId = null;
      }
      return;
    }
    var canHint = Boolean(lp && lp.isRunning && lp.isManagedByUi);
    var inputEl = document.getElementById('hintInput');
    var replanWrap = document.getElementById('hintReplanWrap');
    var replanEl = document.getElementById('hintReplanNow');
    var askBtn = document.getElementById('btnDockModeAsk');
    var hintModeBtn = document.getElementById('btnDockModeHint');
    var sendBtn = document.getElementById('btnSendHint');
    var statusEl = document.getElementById('hintDockStatus');
    if (state.hintDockRunId !== d.runId) {
      state.hintDockRunId = d.runId;
      state.hintFeedback = null;
      state.dockMode = (canHint && state.rightTab !== 'chat') ? 'hint' : 'ask';
      if (inputEl) inputEl.value = '';
      if (replanEl) replanEl.checked = false;
    }
    if (!canHint) {
      state.dockMode = 'ask';
    }
    if (hintModeBtn) {
      hintModeBtn.style.display = canHint ? '' : 'none';
      hintModeBtn.classList.toggle('active', canHint && state.dockMode === 'hint');
    }
    if (askBtn) {
      askBtn.classList.toggle('active', state.dockMode !== 'hint');
    }
    var isHintMode = canHint && state.dockMode === 'hint';
    if (replanWrap) {
      replanWrap.style.display = (isHintMode && d.arch === 'v1') ? '' : 'none';
    }
    if (inputEl) {
      inputEl.placeholder = isHintMode
        ? '运行中直接输入提示或纠偏方向（无需暂停，回车发送 Hint）...'
        : '旁路询问进展、卡点、已排除方向，或生成中文复盘报告（不干扰主循环）...';
    }
    if (sendBtn) {
      sendBtn.textContent = isHintMode ? '发送 Hint' : '发送提问';
    }
    if (statusEl) {
      var pending = (lp && lp.pendingHints) || [];
      if (pending.length > 0 && isHintMode) {
        var preview = pending.map(function (h) {
          return '[' + h.hintId + (h.replanNow ? '/replan' : '') + '] ' + truncVisual(h.text, 28);
        }).join(' · ');
        statusEl.className = 'hint-dock-status ok';
        statusEl.textContent = '待投递 ' + pending.length + ' 条：' + preview;
      } else if (state.hintFeedback && state.hintFeedback.runId === d.runId) {
        statusEl.className = 'hint-dock-status ' + (state.hintFeedback.kind || '');
        statusEl.textContent = state.hintFeedback.text;
      } else if (isHintMode) {
        statusEl.className = 'hint-dock-status';
        statusEl.textContent = d.arch === 'v1'
          ? '默认在下一次 LLM 请求前注入当前 Execute；勾选“切回 Decide 重规划”会立即结束当前探索并从干净上下文重规划。'
          : '将在当前工具调用结束后、下一次 LLM 请求前直接注入对话。';
      } else {
        statusEl.className = 'hint-dock-status';
        statusEl.textContent = '旁路只读模式：基于 FGS 图与执行时间线回答并记录于 chat.jsonl，不会写入 trace/graph 或干扰任务执行。';
      }
    }
  }

  function openReportModal(runId) {
    var modal = document.getElementById('reportModal');
    document.getElementById('reportTitle').textContent = '运行报告：' + runId;
    document.getElementById('reportMeta').textContent = '正在生成 Markdown 报告（0 token）...';
    document.getElementById('reportContent').textContent = '';
    state.reportRunId = runId;
    state.reportFilename = runId + '-report.md';
    state.reportMarkdown = '';
    modal.classList.add('open');
    fetchJson('/api/runs/' + encodeURIComponent(runId) + '/report')
      .then(function (res) {
        state.reportFilename = res.filename || (runId + '-report.md');
        state.reportMarkdown = res.markdown || '';
        document.getElementById('reportMeta').textContent =
          '文件：' + state.reportFilename + ' · 生成时间：' + (res.generatedAt || '') + ' · 0 token 确定性导出';
        document.getElementById('reportContent').textContent = state.reportMarkdown;
      })
      .catch(function (err) {
        document.getElementById('reportMeta').textContent = '生成失败';
        document.getElementById('reportContent').textContent = err.message;
      });
  }

  function sendChatQuestion(runId, text) {
    if (!runId || !text) return;
    if (state.chatAbort) {
      try { state.chatAbort.abort(); } catch (e) {}
      state.chatAbort = null;
    }
    var ac = new AbortController();
    state.chatAbort = ac;
    state.chatLoadingRunId = runId;
    state.chatError = null;
    state.rightTab = 'chat';
    state.lastDetailSig = computeDetailSig(state.detail);
    renderMain();
    var body = { message: text };
    if (state.chatModelFile) body.modelFile = state.chatModelFile;
    fetch('/api/runs/' + encodeURIComponent(runId) + '/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ac.signal
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
        return data;
      });
    }).then(function (data) {
      if (state.detail && state.detail.runId === runId && data.messages) {
        state.detail.chatMessages = data.messages;
      }
      state.hintFeedback = { runId: runId, kind: 'ok', text: '已生成旁路回复（未写入 trace/graph 实验指标）。' };
    }).catch(function (err) {
      if (err && err.name === 'AbortError') {
        state.chatError = { runId: runId, text: '已取消本次提问。' };
      } else {
        state.chatError = { runId: runId, text: '提问失败: ' + (err ? err.message : String(err)) };
      }
    }).finally(function () {
      if (state.chatAbort === ac) {
        state.chatAbort = null;
        state.chatLoadingRunId = null;
      }
      state.lastDetailSig = '';
      syncHintDock();
      refreshDetail();
    });
  }

  function renderChatPanel(detail) {
    var msgs = detail.chatMessages || [];
    var lp = detail.liveProgress || {};
    var canHint = Boolean(lp.isRunning && lp.isManagedByUi);
    var models = (state.configs && state.configs.models) || [];
    var html = '<div class="chat-toolbar">';
    html += '<div class="chat-quick-row">';
    html += '<button type="button" class="btn" data-quick-ask="当前进展到哪了？目前卡在什么地方？">询问当前进展</button>';
    html += '<button type="button" class="btn" data-quick-ask="请总结目前所有已验证的事实、已排除方向，以及最值得测试的未测方向。">总结证据与方向</button>';
    html += '<button type="button" class="btn" data-quick-ask="请根据已有事实、步骤和时间线，整理一份结构清晰的中文复盘报告（Markdown 格式）。">生成复盘报告</button>';
    html += '</div>';
    html += '<div class="chat-meta-row">';
    html += '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">';
    html += '<span class="stream-note">问答模型:</span>';
    html += '<select class="chat-select" id="chatModelSelect">';
    html += '<option value=""' + (!state.chatModelFile ? ' selected' : '') + '>自动匹配当前运行模型</option>';
    for (var mi = 0; mi < models.length; mi++) {
      var mod = models[mi];
      html += '<option value="' + escHtml(mod.file) + '"' + (state.chatModelFile === mod.file ? ' selected' : '') + '>' + escHtml(mod.file + ' (' + mod.modelId + ')') + '</option>';
    }
    html += '</select>';
    html += '</div>';
    html += '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">';
    html += '<button type="button" class="btn" id="btnOpenReportFromChat">导出结构化报告</button>';
    if (msgs.length > 0) {
      html += '<button type="button" class="btn btn-danger" id="btnClearChat">清空对话</button>';
    }
    html += '</div></div></div>';

    html += '<div class="chat-list" id="chatList">';
    if (msgs.length === 0 && state.chatLoadingRunId !== detail.runId) {
      html += '<div class="muted" style="padding:18px;text-align:center;">这里是零侵入旁路沟通区：可随时询问进度、排查卡点或让模型整理中文报告（记录独立保存在 <code>chat.jsonl</code>）。<br/>' + (canHint ? '如需直接干预正在运行的任务，请在底部切换到「发送 Hint」。' : '本任务已结束，仍可基于完整记录自由提问或导出报告。') + '</div>';
    }
    for (var i = 0; i < msgs.length; i++) {
      var m = msgs[i];
      var isUser = m.role === 'user';
      var metaParts = [];
      if (m.ts) {
        metaParts.push(m.ts.slice(11, 19));
      }
      if (!isUser && m.modelLabel) metaParts.push(m.modelLabel);
      if (!isUser && m.latencyMs != null) metaParts.push(fmtDur(m.latencyMs));
      if (!isUser && m.usage && m.usage.totalTokens > 0) metaParts.push(fmtNum(m.usage.totalTokens) + ' tok');
      html += '<div class="chat-msg ' + (isUser ? 'user' : 'assistant') + '">';
      html += '<div class="chat-head"><span class="badge ' + (isUser ? 'execute' : 'hint') + '">' + (isUser ? '你' : '旁路助手') + '</span><span>' + escHtml(metaParts.join(' · ')) + '</span></div>';
      html += '<div class="chat-body">' + escHtml(m.content) + '</div>';
      if (!isUser) {
        html += '<div class="chat-foot">';
        html += '<button type="button" class="btn" style="padding:2px 8px;font-size:11px;" data-copy-chat="' + i + '">复制</button>';
        if (canHint) {
          html += '<button type="button" class="btn" style="padding:2px 8px;font-size:11px;" data-fill-hint="' + i + '">填入 Hint 框</button>';
        }
        html += '</div>';
      }
      html += '</div>';
    }
    if (state.chatLoadingRunId === detail.runId) {
      html += '<div class="chat-msg assistant"><div class="chat-head"><span class="badge hint">旁路助手 · 思考中...</span><button type="button" class="btn" id="btnCancelChat" style="padding:1px 7px;font-size:11px;">取消</button></div><div class="stream-note">正在基于当前只读图与时间线生成回答，不会阻塞主任务。</div></div>';
    }
    if (state.chatError && state.chatError.runId === detail.runId) {
      html += '<div class="status-banner err">' + escHtml(state.chatError.text) + '</div>';
    }
    html += '</div>';
    return html;
  }

  function deleteRun(runId) {
    if (!runId) return;
    if (!confirm('确认永久删除运行记录 "' + runId + '" 及其日志与工作区文件？此操作不可撤销。')) return;
    function sendDelete(force) {
      var url = '/api/runs/' + encodeURIComponent(runId) + (force ? '?force=1' : '');
      return fetch(url, { method: 'DELETE' }).then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      });
    }
    sendDelete(false).then(function (res) {
      if (!res.ok) {
        var msg = (res.data && res.data.error) || ('HTTP ' + res.status);
        if (res.status === 409 && msg.indexOf('force=1') !== -1) {
          if (confirm(msg + '\n\n如确认外部进程已退出，是否强制删除？')) {
            return sendDelete(true);
          }
          return null;
        }
        throw new Error(msg);
      }
      return res;
    }).then(function (res) {
      if (!res) return;
      if (!res.ok) {
        throw new Error((res.data && res.data.error) || ('HTTP ' + res.status));
      }
      state.runs = state.runs.filter(function (r) { return r.runId !== runId; });
      if (state.selectedRunId === runId) {
        state.selectedRunId = state.runs[0] ? state.runs[0].runId : null;
        state.detail = null;
        state.selectedNodeId = null;
        state.rightTab = null;
        state.lastDetailSig = '';
      }
      state.lastRunsSig = '';
      renderRunList();
      refreshAll();
    }).catch(function (err) {
      alert('删除失败: ' + err.message);
    });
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
      html += '<div role="button" tabindex="0" class="' + cls + '" data-run-id="' + escHtml(r.runId) + '">';
      html += '<div class="run-item-top">';
      html += '<span class="status-dot ' + escHtml(stCls) + '"></span>';
      html += '<span class="run-id-text" title="' + escHtml(r.runId) + '">' + escHtml(r.runId) + '</span>';
      html += archBadge;
      if (!r.isManagedByUi) {
        html += '<button type="button" class="run-del-btn" data-delete-run="' + escHtml(r.runId) + '" title="删除运行记录">×</button>';
      }
      html += '</div>';
      html += '<div class="run-item-meta">';
      html += '<span>' + escHtml(r.livePhase) + '</span>';
      html += '<span>' + fmtSec(r.elapsedSec) + '</span>';
      html += '</div>';
      html += '<div class="run-item-sub">' + escHtml(r.modelLabel) + ' · bash ' + r.bashCalls + (r.arch === 'v1' ? (' · fact ' + r.factsCount) : '') + '</div>';
      html += '</div>';
    }
    el.innerHTML = html;
    var items = el.querySelectorAll('.run-item');
    for (var j = 0; j < items.length; j++) {
      items[j].addEventListener('click', function () {
        selectRun(this.getAttribute('data-run-id'));
      });
      items[j].addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          selectRun(this.getAttribute('data-run-id'));
        }
      });
    }
    var delBtns = el.querySelectorAll('[data-delete-run]');
    for (var k = 0; k < delBtns.length; k++) {
      delBtns[k].addEventListener('click', function (ev) {
        ev.stopPropagation();
        deleteRun(this.getAttribute('data-delete-run'));
      });
    }
  }

  function truncVisual(text, maxUnits) {
    var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    var units = 0;
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      var w = code <= 127 ? 1 : 1.85;
      if (units + w > maxUnits) {
        return out + '…';
      }
      out += s.charAt(i);
      units += w;
    }
    return out;
  }

  function buildDagSvg(detail) {
    var gs = detail.graphState;
    if (!gs || !gs.goal) {
      return '<div class="muted" style="padding:20px;text-align:center;">等待 FGS 图事件初始化...</div>';
    }

    var activeStepId = detail.liveProgress && detail.liveProgress.isRunning ? detail.liveProgress.currentStepId : null;
    var columns = [];
    columns.push({ kind: 'goal', id: gs.goal.goalId, goal: gs.goal });

    var attachedFactIds = {};
    for (var si = 0; si < gs.stepOrder.length; si++) {
      var sid = gs.stepOrder[si];
      var step = gs.steps[sid];
      if (!step) continue;
      var stepFacts = [];
      for (var fi = 0; fi < gs.factOrder.length; fi++) {
        var fid = gs.factOrder[fi];
        var f = gs.facts[fid];
        if (f && f.stepId === sid) {
          stepFacts.push(f);
          attachedFactIds[fid] = true;
        }
      }
      columns.push({ kind: 'round', step: step, facts: stepFacts });
    }

    // Defensive: include any facts whose stepId was not in stepOrder
    var orphanFacts = [];
    for (var ofi = 0; ofi < gs.factOrder.length; ofi++) {
      var ofid = gs.factOrder[ofi];
      if (!attachedFactIds[ofid] && gs.facts[ofid]) {
        orphanFacts.push(gs.facts[ofid]);
      }
    }
    if (orphanFacts.length > 0) {
      columns.push({
        kind: 'round',
        step: null,
        facts: orphanFacts
      });
    }

    if (gs.stop) {
      columns.push({ kind: 'stop', id: 'stop', stop: gs.stop });
    }

    var totalCols = columns.length;
    var colsPerRow = totalCols;
    if (totalCols <= 6) {
      colsPerRow = totalCols;
    } else if (totalCols <= 12) {
      colsPerRow = Math.ceil(totalCols / 2);
    } else if (totalCols <= 18) {
      colsPerRow = Math.ceil(totalCols / 3);
    } else {
      colsPerRow = Math.min(8, Math.ceil(Math.sqrt(totalCols * 1.65)));
    }
    colsPerRow = Math.max(1, colsPerRow);

    var unitW = 148;
    var colGap = 24;
    var padX = 18;
    var padY = 18;
    var rowGap = 40;
    var roundHeadH = 20;
    var stepH = 48;
    var factH = 38;
    var factGap = 8;
    var innerPad = 8;
    var boxW = unitW - 16;

    var rows = [];
    for (var ci = 0; ci < totalCols; ci += colsPerRow) {
      rows.push(columns.slice(ci, ci + colsPerRow));
    }

    var rowMeta = [];
    var curY = padY;
    for (var ri = 0; ri < rows.length; ri++) {
      var rCols = rows[ri];
      var maxFacts = 1;
      for (var rci = 0; rci < rCols.length; rci++) {
        var col = rCols[rci];
        if (col.kind === 'round' && col.facts.length > maxFacts) {
          maxFacts = col.facts.length;
        }
      }
      var rowH = roundHeadH + 4 + stepH + 14 + maxFacts * factH + (maxFacts - 1) * factGap + innerPad;
      rowMeta.push({ y: curY, h: rowH, bottom: curY + rowH });
      curY += rowH + (ri < rows.length - 1 ? rowGap : 0);
    }

    var svgW = padX * 2 + colsPerRow * unitW + (colsPerRow - 1) * colGap;
    var svgH = Math.max(180, curY + padY);

    var pos = {};
    var colBoxes = [];
    var nodes = [];
    var causalEdges = [];
    var stepFactLinks = [];
    var familyLinks = [];

    for (var rIdx = 0; rIdx < rows.length; rIdx++) {
      var rowCols = rows[rIdx];
      var rm = rowMeta[rIdx];
      for (var cIdx = 0; cIdx < rowCols.length; cIdx++) {
        var cItem = rowCols[cIdx];
        var colX = padX + cIdx * (unitW + colGap);
        colBoxes.push({ x: colX, y: rm.y, w: unitW, h: rm.h, row: rIdx, col: cIdx, item: cItem });

        if (cItem.kind === 'goal') {
          var gh = 64;
          var gy = rm.y + Math.round((rm.h - gh) / 2);
          pos[cItem.id] = { x: colX + 8, y: gy, w: boxW, h: gh, row: rIdx, col: cIdx };
          nodes.push({
            id: cItem.id,
            kind: 'goal',
            label: cItem.id + ' · Goal',
            sub: truncVisual(cItem.goal.objective, 18),
            tooltip: cItem.id + '\n' + cItem.goal.objective
          });
        } else if (cItem.kind === 'stop') {
          var sth = 64;
          var sty = rm.y + Math.round((rm.h - sth) / 2);
          var stopOutcome = cItem.stop.outcome || cItem.stop.reason;
          pos[cItem.id] = { x: colX + 8, y: sty, w: boxW, h: sth, row: rIdx, col: cIdx };
          nodes.push({
            id: cItem.id,
            kind: 'stop',
            status: stopOutcome,
            label: 'Stop · ' + truncVisual(stopOutcome, 11),
            sub: truncVisual(cItem.stop.summary, 18),
            tooltip: 'Stop (' + cItem.stop.reason + (cItem.stop.outcome ? ' / ' + cItem.stop.outcome : '') + ')\n' + cItem.stop.summary
          });
          var sup = cItem.stop.supportingFactIds || [];
          for (var sfi = 0; sfi < sup.length; sfi++) {
            causalEdges.push({ from: sup[sfi], to: cItem.id, kind: 'support' });
          }
        } else if (cItem.kind === 'round') {
          var sObj = cItem.step;
          var stepX = colX + 8;
          var stepY = rm.y + roundHeadH + 4;
          if (sObj) {
            var isAct = sObj.stepId === activeStepId;
            var shortSt = isAct ? 'run' : (sObj.status === 'completed' ? 'ok' : (sObj.status === 'planned' ? 'plan' : 'err'));
            pos[sObj.stepId] = { x: stepX, y: stepY, w: boxW, h: stepH, row: rIdx, col: cIdx };
            nodes.push({
              id: sObj.stepId,
              kind: 'step',
              status: sObj.status,
              isActive: isAct,
              label: sObj.stepId,
              badge: shortSt,
              sub: truncVisual(sObj.objective, 18),
              tooltip: sObj.stepId + ' (R' + sObj.outerRound + ' · ' + sObj.status + ')\n目标: ' + sObj.objective + '\n假设: ' + sObj.hypothesis
            });
            var based = sObj.basedOnFactIds || [];
            for (var bi = 0; bi < based.length; bi++) {
              causalEdges.push({ from: based[bi], to: sObj.stepId, kind: 'basedOn' });
            }
          }

          var fyStart = stepY + stepH + 14;
          if (cItem.facts.length > 0) {
            for (var j = 0; j < cItem.facts.length; j++) {
              var fact = cItem.facts[j];
              var fy = fyStart + j * (factH + factGap);
              pos[fact.factId] = { x: stepX, y: fy, w: boxW, h: factH, row: rIdx, col: cIdx };
              nodes.push({
                id: fact.factId,
                kind: 'fact',
                label: fact.factId,
                sub: truncVisual(fact.claim, 18),
                tooltip: fact.factId + '\n结论: ' + fact.claim + '\n条件: ' + fact.condition
              });
              if (sObj) {
                stepFactLinks.push({
                  x: stepX + boxW / 2,
                  y1: j === 0 ? (stepY + stepH) : (fy - factGap),
                  y2: fy,
                  from: sObj.stepId,
                  to: fact.factId
                });
                familyLinks.push({ a: sObj.stepId, b: fact.factId });
              }
            }
          }
        }
      }
    }

    var selId = state.selectedNodeId;
    var relatedIds = null;
    if (selId && pos[selId]) {
      relatedIds = {};
      relatedIds[selId] = true;
      for (var ce = 0; ce < causalEdges.length; ce++) {
        var edge = causalEdges[ce];
        if (edge.from === selId || edge.to === selId) {
          relatedIds[edge.from] = true;
          relatedIds[edge.to] = true;
        }
      }
      for (var fl = 0; fl < familyLinks.length; fl++) {
        var fam = familyLinks[fl];
        if (fam.a === selId || fam.b === selId) {
          relatedIds[fam.a] = true;
          relatedIds[fam.b] = true;
        }
      }
    }

    var isFit = state.dagZoom === 'fit';
    var zoomNum = isFit ? 1 : Number(state.dagZoom || 1);
    var sizeAttrs = isFit
      ? 'preserveAspectRatio="xMidYMid meet"'
      : ('width="' + Math.round(svgW * zoomNum) + '" height="' + Math.round(svgH * zoomNum) + '"');

    var svg = '<svg id="dagSvg" ' + sizeAttrs + ' viewBox="0 0 ' + svgW + ' ' + svgH + '" xmlns="http://www.w3.org/2000/svg">';
    svg += '<defs>';
    svg += '<marker id="arrGray" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#4c5d73"/></marker>';
    svg += '<marker id="arrBlue" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#4c9aff"/></marker>';
    svg += '<marker id="arrGreen" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#3fb950"/></marker>';
    svg += '</defs>';

    // Layer 1: Round column containers
    for (var cbi = 0; cbi < colBoxes.length; cbi++) {
      var cb = colBoxes[cbi];
      if (cb.item.kind !== 'round') continue;
      var stepRec = cb.item.step;
      var isColAct = stepRec && stepRec.stepId === activeStepId;
      svg += '<rect x="' + cb.x + '" y="' + cb.y + '" width="' + cb.w + '" height="' + cb.h + '" rx="8" fill="#131922" stroke="' + (isColAct ? '#4c9aff' : '#263140') + '" stroke-width="' + (isColAct ? '1.3' : '1') + '" />';
      if (stepRec) {
        var bCount = (stepRec.attempts && stepRec.attempts.length) || 0;
        svg += '<text x="' + (cb.x + 9) + '" y="' + (cb.y + 14) + '" fill="#8b9ab0" font-size="10" font-weight="700" font-family="ui-monospace, Menlo, Consolas, monospace">R' + stepRec.outerRound + '</text>';
        svg += '<text x="' + (cb.x + cb.w - 9) + '" y="' + (cb.y + 14) + '" fill="#6e7b8c" font-size="9.5" text-anchor="end" font-family="ui-monospace, Menlo, Consolas, monospace">' + bCount + ' bash</text>';
      } else {
        svg += '<text x="' + (cb.x + 9) + '" y="' + (cb.y + 14) + '" fill="#8b9ab0" font-size="10" font-weight="700">Facts</text>';
      }
      if (stepRec && cb.item.facts.length === 0) {
        var emptyY = cb.y + roundHeadH + 4 + stepH + 14;
        var emptyTxt = isColAct ? '执行中...' : '无 Fact';
        var emptyColor = isColAct ? '#79b8ff' : '#6e7b8c';
        var emptyBorder = isColAct ? '#305a8f' : '#263140';
        svg += '<rect x="' + (cb.x + 8) + '" y="' + emptyY + '" width="' + boxW + '" height="28" rx="6" fill="#10151c" stroke="' + emptyBorder + '" stroke-dasharray="3 2" />';
        svg += '<text x="' + (cb.x + cb.w / 2) + '" y="' + (emptyY + 18) + '" fill="' + emptyColor + '" font-size="10" text-anchor="middle">' + emptyTxt + '</text>';
      }
    }

    // Layer 2: Sequence connectors between adjacent columns (and row wraps)
    for (var seqi = 0; seqi < colBoxes.length - 1; seqi++) {
      var curB = colBoxes[seqi];
      var nextB = colBoxes[seqi + 1];
      if (curB.row === nextB.row) {
        var sy = Math.round(curB.y + Math.min(curB.h * 0.45, roundHeadH + 4 + stepH / 2));
        var sx1 = curB.x + curB.w + 2;
        var sx2 = nextB.x - 3;
        svg += '<path class="dag-edge" d="M ' + sx1 + ' ' + sy + ' L ' + sx2 + ' ' + sy + '" fill="none" stroke="#4c5d73" stroke-width="1.4" opacity="0.55" marker-end="url(#arrGray)" />';
      } else {
        var gutterY = rowMeta[curB.row].bottom + Math.round(rowGap / 2);
        var wx1 = curB.x + Math.round(curB.w / 2);
        var wy1 = curB.y + curB.h + 2;
        var wx2 = nextB.x + Math.round(nextB.w / 2);
        var wy2 = nextB.y - 3;
        svg += '<path class="dag-edge" d="M ' + wx1 + ' ' + wy1 + ' L ' + wx1 + ' ' + gutterY + ' L ' + wx2 + ' ' + gutterY + ' L ' + wx2 + ' ' + wy2 + '" fill="none" stroke="#4c5d73" stroke-width="1.3" opacity="0.45" marker-end="url(#arrGray)" />';
      }
    }

    // Layer 3: Intra-column step -> fact vertical links
    for (var lki = 0; lki < stepFactLinks.length; lki++) {
      var lk = stepFactLinks[lki];
      var lkDim = relatedIds && (!relatedIds[lk.from] || !relatedIds[lk.to]);
      svg += '<path class="dag-edge" d="M ' + lk.x + ' ' + (lk.y1 + 1) + ' L ' + lk.x + ' ' + (lk.y2 - 2) + '" fill="none" stroke="#5c7894" stroke-width="1.2" opacity="' + (lkDim ? '0.15' : '0.75') + '" marker-end="url(#arrGray)" />';
    }

    // Helper to build causal edge path cleanly through inter-row gutters
    function renderCausalPath(e, isActiveEdge, idxOffset) {
      var p1 = pos[e.from];
      var p2 = pos[e.to];
      if (!p1 || !p2) return '';
      var isSupport = e.kind === 'support';
      var stroke = isSupport ? '#3fb950' : '#4c9aff';
      var marker = isSupport ? 'url(#arrGreen)' : 'url(#arrBlue)';
      var dash = isSupport ? '' : ' stroke-dasharray="4 3"';
      var opacity = selId ? (isActiveEdge ? '0.95' : '0.08') : (isSupport ? '0.6' : '0.22');
      var sw = selId && isActiveEdge ? '2.2' : (isSupport ? '1.6' : '1.2');
      var jitter = ((idxOffset % 5) - 2) * 3;
      var x1 = Math.round(p1.x + p1.w / 2);
      var y1 = Math.round(p1.y + p1.h);
      var x2 = Math.round(p2.x + p2.w / 2);
      var y2 = Math.round(p2.y);

      var d = '';
      if (p1.row === p2.row) {
        if (isSupport) {
          var arcY = rowMeta[p1.row].bottom + 14 + jitter;
          d = 'M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + arcY + ', ' + x2 + ' ' + arcY + ', ' + x2 + ' ' + (p2.y + p2.h + 2);
        } else {
          var topY = rowMeta[p1.row].y - 12 + jitter;
          var xStart = Math.round(p1.x + p1.w);
          var yStart = Math.round(p1.y + p1.h / 2);
          d = 'M ' + xStart + ' ' + yStart + ' C ' + (xStart + 16) + ' ' + yStart + ', ' + (x2 - 12) + ' ' + topY + ', ' + x2 + ' ' + (y2 - 2);
        }
      } else {
        var midY = rowMeta[p1.row].bottom + Math.round(rowGap / 2) + jitter;
        d = 'M ' + x1 + ' ' + y1 + ' L ' + x1 + ' ' + midY + ' C ' + x1 + ' ' + midY + ', ' + x2 + ' ' + midY + ', ' + x2 + ' ' + (y2 - 2);
      }
      return '<path class="dag-edge" d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + sw + '"' + dash + ' opacity="' + opacity + '" marker-end="' + marker + '" />';
    }

    // Layer 4: Inactive causal edges first, active on top
    var activeEdgeSvgs = [];
    for (var ei = 0; ei < causalEdges.length; ei++) {
      var ceObj = causalEdges[ei];
      var isActEdge = Boolean(selId && (ceObj.from === selId || ceObj.to === selId));
      if (isActEdge) {
        activeEdgeSvgs.push(renderCausalPath(ceObj, true, ei));
      } else {
        svg += renderCausalPath(ceObj, false, ei);
      }
    }
    svg += activeEdgeSvgs.join('');

    // Layer 5: Interactive Nodes
    for (var ni = 0; ni < nodes.length; ni++) {
      var n = nodes[ni];
      var np = pos[n.id];
      if (!np) continue;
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
      var isSel = selId === n.id;
      var isDim = Boolean(relatedIds && !relatedIds[n.id]);
      var nCls = 'dag-node' + (isSel ? ' selected' : '') + (isDim ? ' dimmed' : '') + (n.isActive ? ' running' : '');

      svg += '<g class="' + nCls + '" data-node-id="' + escHtml(n.id) + '">';
      svg += '<title>' + escHtml(n.tooltip || n.label) + '</title>';
      svg += '<rect class="node-box" x="' + np.x + '" y="' + np.y + '" width="' + np.w + '" height="' + np.h + '" rx="7" fill="' + fill + '" stroke="' + border + '" stroke-width="1.4" />';

      if (n.kind === 'fact') {
        svg += '<text x="' + (np.x + 8) + '" y="' + (np.y + 15) + '" fill="' + titleColor + '" font-size="10.5" font-weight="700" font-family="ui-monospace, Menlo, Consolas, monospace">' + escHtml(n.label) + '</text>';
        svg += '<text x="' + (np.x + 8) + '" y="' + (np.y + 29) + '" fill="#b5c2d1" font-size="9.5">' + escHtml(n.sub) + '</text>';
      } else if (n.kind === 'step') {
        svg += '<text x="' + (np.x + 8) + '" y="' + (np.y + 18) + '" fill="' + titleColor + '" font-size="11" font-weight="700" font-family="ui-monospace, Menlo, Consolas, monospace">' + escHtml(n.label) + '</text>';
        svg += '<text x="' + (np.x + np.w - 8) + '" y="' + (np.y + 18) + '" fill="' + titleColor + '" font-size="9.5" text-anchor="end" font-family="ui-monospace, Menlo, Consolas, monospace">' + escHtml(n.badge || '') + '</text>';
        svg += '<text x="' + (np.x + 8) + '" y="' + (np.y + 36) + '" fill="#b5c2d1" font-size="10">' + escHtml(n.sub) + '</text>';
      } else {
        svg += '<text x="' + (np.x + 8) + '" y="' + (np.y + 24) + '" fill="' + titleColor + '" font-size="11" font-weight="700" font-family="ui-monospace, Menlo, Consolas, monospace">' + escHtml(n.label) + '</text>';
        svg += '<text x="' + (np.x + 8) + '" y="' + (np.y + 44) + '" fill="#b5c2d1" font-size="10">' + escHtml(n.sub) + '</text>';
      }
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

  function renderHintCard(h) {
    var modeText = h.deliveredVia === 'execute_replan'
      ? '切回 Decide 重规划'
      : (h.deliveredVia === 'execute_steering' ? 'Execute 注入' : (h.deliveredVia === 'decide_projection' ? 'Decide 投影' : 'Baseline 注入'));
    var html = '<div class="hint-card">';
    html += '<div class="stream-top"><span class="badge hint">Hint · ' + escHtml(h.hintId) + '</span><span class="badge">' + escHtml(modeText) + '</span>' + (h.replanNow ? '<span class="badge warn">replan</span>' : '') + '<span>R' + escHtml(h.outerRound) + '</span></div>';
    html += '<div style="white-space:pre-wrap;word-break:break-word;color:var(--text);">' + escHtml(h.text) + '</div>';
    html += '</div>';
    return html;
  }

  function renderSelectedNodeDetail(detail) {
    var gs = detail.graphState;
    if (!gs) {
      return '<div class="muted" style="padding:18px;text-align:center;">等待 FGS 图事件初始化...</div>';
    }
    var explicitId = state.selectedNodeId;
    var id = explicitId;
    var autoFallback = false;
    if (!id) {
      autoFallback = true;
      var lp = detail.liveProgress || {};
      if (gs.stop && !lp.isRunning) {
        id = 'stop';
      } else if (lp.isRunning && lp.currentStepId && gs.steps[lp.currentStepId]) {
        id = lp.currentStepId;
      } else if (gs.goal) {
        id = gs.goal.goalId;
      }
    }
    if (!id) {
      return '<div class="node-detail muted">点击左侧流程图任意节点查看详情。</div>';
    }

    var hintHtml = autoFallback
      ? '<div class="stream-note">点击左侧流程图任意节点查看详情（当前自动展示关键节点）。</div>'
      : '';
    var clearBtn = explicitId
      ? '<button type="button" class="btn" id="btnClearNode" style="padding:2px 7px;font-size:11px;">清除高亮</button>'
      : '';

    if (gs.goal && id === gs.goal.goalId) {
      var snapTask = detail.snapshot && detail.snapshot.task;
      var snapLine = '';
      if (snapTask) {
        var sbImg = (snapTask.sandbox && snapTask.sandbox.image) || '';
        var sbTo = (snapTask.sandbox && snapTask.sandbox.commandTimeoutSec) || '';
        var bgWall = (snapTask.budget && snapTask.budget.maxWallTimeSec) || '';
        var bgBash = (snapTask.budget && snapTask.budget.stepBashBudget) || '';
        snapLine = '<div class="field-row" style="margin-top:4px;border-top:1px solid var(--border);padding-top:6px;"><strong>独立运行配置:</strong> ' +
          escHtml('taskId=' + (snapTask.taskId || '') + ' · image=' + sbImg + ' · wall=' + bgWall + 's · stepBash=' + bgBash + (sbTo ? (' · cmdTimeout=' + sbTo + 's') : '')) +
          '</div>';
      }
      var goalHintsHtml = '';
      var allHintIds = gs.hintOrder || [];
      for (var ghi = 0; ghi < allHintIds.length; ghi++) {
        var gh = gs.hints && gs.hints[allHintIds[ghi]];
        if (gh && !gh.afterStepId) goalHintsHtml += renderHintCard(gh);
      }
      return hintHtml + '<div class="node-detail">' +
        '<div class="node-detail-head"><h3>' + escHtml(gs.goal.goalId) + ' <span class="badge running">Goal</span></h3>' + clearBtn + '</div>' +
        '<div class="field-row"><strong>objective:</strong> ' + escHtml(gs.goal.objective) + '</div>' +
        '<div class="field-row"><strong>endpoints:</strong> ' + escHtml((gs.goal.target.endpoints || []).join(', ')) + '</div>' +
        (gs.goal.target.notes ? '<div class="field-row"><strong>notes:</strong> ' + escHtml(gs.goal.target.notes) + '</div>' : '') +
        snapLine +
        goalHintsHtml +
        '</div>';
    }
    if (id === 'stop' && gs.stop) {
      var supHtml = (gs.stop.supportingFactIds || []).map(function (fid) {
        return '<button type="button" class="chip-fact" data-jump-node="' + escHtml(fid) + '">' + escHtml(fid) + '</button>';
      }).join(' ');
      return hintHtml + '<div class="node-detail">' +
        '<div class="node-detail-head"><h3>Stop <span class="badge ' + statusBadgeClass(gs.stop.outcome || gs.stop.reason) + '">' + escHtml(gs.stop.outcome || gs.stop.reason) + '</span></h3>' + clearBtn + '</div>' +
        '<div class="field-row"><strong>reason:</strong> ' + escHtml(gs.stop.reason) + '</div>' +
        (supHtml ? '<div class="field-row"><div class="chip-row"><strong>supportingFactIds:</strong> ' + supHtml + '</div></div>' : '') +
        '<div class="field-row"><strong>summary:</strong> ' + escHtml(gs.stop.summary) + '</div>' +
        '</div>';
    }
    if (gs.facts[id]) {
      var f = gs.facts[id];
      var downstream = [];
      for (var dsi = 0; dsi < gs.stepOrder.length; dsi++) {
        var ds = gs.steps[gs.stepOrder[dsi]];
        if (ds && ds.basedOnFactIds && ds.basedOnFactIds.indexOf(id) !== -1) {
          downstream.push(ds.stepId);
        }
      }
      var htmlF = hintHtml + '<div class="node-detail">';
      htmlF += '<div class="node-detail-head"><h3>' + escHtml(f.factId) + ' <span class="badge ok">Fact · R' + f.outerRound + '</span></h3>' + clearBtn + '</div>';
      htmlF += '<div class="chip-row">';
      if (f.stepId && gs.steps[f.stepId]) {
        htmlF += '<span class="stream-note">来源 Step:</span><button type="button" class="chip-step" data-jump-node="' + escHtml(f.stepId) + '">' + escHtml(f.stepId) + '</button>';
      }
      if (downstream.length > 0) {
        htmlF += '<span class="stream-note" style="margin-left:6px;">下游引用:</span>';
        for (var dwi = 0; dwi < downstream.length; dwi++) {
          htmlF += '<button type="button" class="chip-step" data-jump-node="' + escHtml(downstream[dwi]) + '">' + escHtml(downstream[dwi]) + '</button>';
        }
      }
      htmlF += '</div>';
      htmlF += renderFactCard(f);
      htmlF += '</div>';
      return htmlF;
    }
    if (gs.steps[id]) {
      var s = gs.steps[id];
      var html = hintHtml + '<div class="node-detail">';
      html += '<div class="node-detail-head"><h3>' + escHtml(s.stepId) + ' · R' + s.outerRound + ' <span class="badge decide">' + escHtml(s.status) + '</span></h3>' + clearBtn + '</div>';
      html += '<div class="field-row"><strong>objective:</strong> ' + escHtml(s.objective) + '</div>';
      html += '<div class="field-row"><strong>hypothesis:</strong> ' + escHtml(s.hypothesis) + '</div>';
      if (s.basedOnFactIds && s.basedOnFactIds.length > 0) {
        html += '<div class="chip-row"><strong style="font-size:12px;">basedOnFactIds:</strong>';
        for (var bfi = 0; bfi < s.basedOnFactIds.length; bfi++) {
          html += '<button type="button" class="chip-fact" data-jump-node="' + escHtml(s.basedOnFactIds[bfi]) + '">' + escHtml(s.basedOnFactIds[bfi]) + '</button>';
        }
        html += '</div>';
      } else {
        html += '<div class="field-row"><strong>basedOnFactIds:</strong> none</div>';
      }
      if (s.factIds && s.factIds.length > 0) {
        html += '<div class="chip-row"><strong style="font-size:12px;">产出的 Facts:</strong>';
        for (var pfi = 0; pfi < s.factIds.length; pfi++) {
          html += '<button type="button" class="chip-fact" data-jump-node="' + escHtml(s.factIds[pfi]) + '">' + escHtml(s.factIds[pfi]) + '</button>';
        }
        html += '</div>';
      }
      if (s.summary) {
        html += '<div class="field-row"><strong>summary:</strong> ' + escHtml(s.summary) + '</div>';
      }
      var stepHintIds = gs.hintOrder || [];
      for (var shi = 0; shi < stepHintIds.length; shi++) {
        var sh = gs.hints && gs.hints[stepHintIds[shi]];
        if (sh && sh.afterStepId === s.stepId) {
          html += renderHintCard(sh);
        }
      }
      if (s.attempts && s.attempts.length > 0) {
        html += '<div class="attempt-list">';
        for (var i = 0; i < s.attempts.length; i++) {
          var a = s.attempts[i];
          var tag = a.timedOut ? 'TIMEOUT' : ('exit=' + (a.exitCode == null ? 'null' : a.exitCode));
          html += '<div class="attempt-item">• [' + escHtml(tag) + (a.durationMs != null ? ' | ' + fmtDur(a.durationMs) : '') + (a.repeat ? ' | repeat' : '') + '] ' + escHtml(a.commandPreview);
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
    if (!gs || (gs.stepOrder.length === 0 && (!gs.hintOrder || gs.hintOrder.length === 0))) {
      return '<div class="muted" style="padding:18px;text-align:center;">等待 Decide 规划首个 Step...</div>';
    }
    var activeStepId = detail.liveProgress && detail.liveProgress.isRunning ? detail.liveProgress.currentStepId : null;
    var hintsByAnchor = {};
    var unanchoredHints = [];
    var allHintIds = gs.hintOrder || [];
    for (var hi = 0; hi < allHintIds.length; hi++) {
      var hObj = gs.hints && gs.hints[allHintIds[hi]];
      if (!hObj) continue;
      if (hObj.afterStepId) {
        if (!hintsByAnchor[hObj.afterStepId]) hintsByAnchor[hObj.afterStepId] = [];
        hintsByAnchor[hObj.afterStepId].push(hObj);
      } else {
        unanchoredHints.push(hObj);
      }
    }
    var html = '<div class="rounds-list">';
    for (var uhi = 0; uhi < unanchoredHints.length; uhi++) {
      html += renderHintCard(unanchoredHints[uhi]);
    }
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
      var stepHints = hintsByAnchor[s.stepId] || [];
      for (var shi = 0; shi < stepHints.length; shi++) {
        html += renderHintCard(stepHints[shi]);
      }
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function resolveStreamToolFullText(e, detail) {
    if (typeof e.argsDetail === 'string' && e.argsDetail.length > 0) {
      return e.argsDetail;
    }
    var summary = String(e.argsSummary == null ? '' : e.argsSummary);
    var gs = detail && detail.graphState;
    if (gs && summary.length >= 3 && summary.slice(-3) === '...') {
      if (e.toolName === 'plan_step' && gs.stepOrder && gs.steps) {
        for (var si = 0; si < gs.stepOrder.length; si++) {
          var stepObj = gs.steps[gs.stepOrder[si]];
          if (stepObj && stepObj.outerRound === e.outerRound) {
            return JSON.stringify({
              objective: stepObj.objective,
              hypothesis: stepObj.hypothesis,
              basedOnFactIds: stepObj.basedOnFactIds || []
            }, null, 2);
          }
        }
      } else if (e.toolName === 'stop_task' && gs.stop) {
        var st = gs.stop;
        return JSON.stringify({
          outcome: st.outcome,
          summary: st.summary,
          supportingFactIds: st.supportingFactIds || []
        }, null, 2);
      } else if (e.toolName === 'submit_fact' && e.factValidation && e.factValidation.accepted && e.stepId && gs.steps && gs.facts) {
        var ownerStep = gs.steps[e.stepId];
        var fids = (ownerStep && ownerStep.factIds) || [];
        var matchedFact = null;
        if (fids.length === 1) {
          matchedFact = gs.facts[fids[0]];
        } else if (fids.length > 1) {
          var claimMatch = summary.match(/"claim"\s*:\s*"([^"]{1,60})/);
          var prefix = claimMatch ? claimMatch[1] : '';
          for (var fi = 0; fi < fids.length; fi++) {
            var cand = gs.facts[fids[fi]];
            if (cand && prefix && String(cand.claim || '').indexOf(prefix) === 0) {
              matchedFact = cand;
              break;
            }
          }
          if (!matchedFact) matchedFact = gs.facts[fids[0]];
        }
        if (matchedFact) {
          return JSON.stringify({
            claim: matchedFact.claim,
            condition: matchedFact.condition,
            rawObservation: matchedFact.rawObservation,
            untestedVariants: matchedFact.untestedVariants || [],
            evidenceRefs: matchedFact.evidenceRefs || []
          }, null, 2);
        }
      }
    }
    return summary;
  }

  function renderStreamTextBlock(detail, itemKey, fullText, modalTitle, modalMeta, opts) {
    var text = String(fullText == null ? '' : fullText);
    var options = opts || {};
    var extraHtml = options.extraHtml || '';
    var isErrStyle = options.noteStyle === 'error';
    state.streamTextCache[itemKey] = {
      title: modalTitle || itemKey,
      meta: modalMeta || '',
      text: text
    };
    var tooltip = text.length > 4000
      ? (text.slice(0, 4000) + '\n... (共 ' + text.length + ' 字符，点击“展开全部”或“弹窗查看”查看完整内容)')
      : text;
    var lines = text.split('\n');
    var isLong = text.length > 260 || lines.length > 4;
    var baseCls = isErrStyle ? 'stream-note' : 'stream-cmd';
    var colorStyle = isErrStyle ? 'color:#ff7b72;' : '';
    var out = '';
    if (!isLong) {
      out += '<div class="' + baseCls + '"' + (colorStyle ? ' style="' + colorStyle + '"' : '') + ' title="' + escHtml(tooltip) + '">' + escHtml(text) + '</div>';
      if (extraHtml) {
        out += '<div class="stream-actions">' + extraHtml + '</div>';
      }
      return out;
    }
    var stateKey = (detail.runId || '') + ':' + itemKey;
    var expanded = Boolean(state.expandedStreamKeys && state.expandedStreamKeys[stateKey]);
    if (expanded) {
      var expCls = 'stream-cmd expanded';
      var expStyle = isErrStyle ? ' style="color:#ff7b72;"' : '';
      out += '<div class="' + expCls + '"' + expStyle + ' title="' + escHtml(tooltip) + '">' + escHtml(text) + '</div>';
      out += '<div class="stream-actions">';
      out += '<button type="button" class="btn-link" data-toggle-stream-key="' + escHtml(stateKey) + '">收起</button>';
      out += '<button type="button" class="btn-link" data-modal-stream-key="' + escHtml(itemKey) + '">弹窗查看</button>';
      out += extraHtml;
      out += '</div>';
    } else {
      var preview = lines.slice(0, 4).join('\n');
      if (preview.length > 260) preview = preview.slice(0, 260);
      preview += '…';
      var sizeHint = text.length + ' 字符' + (lines.length > 1 ? (', ' + lines.length + ' 行') : '');
      out += '<div class="' + baseCls + ' collapsed"' + (colorStyle ? ' style="' + colorStyle + '"' : '') + ' title="' + escHtml(tooltip) + '">' + escHtml(preview) + '</div>';
      out += '<div class="stream-actions">';
      out += '<button type="button" class="btn-link" data-toggle-stream-key="' + escHtml(stateKey) + '">展开全部 (' + escHtml(sizeHint) + ')</button>';
      out += '<button type="button" class="btn-link" data-modal-stream-key="' + escHtml(itemKey) + '">弹窗查看</button>';
      out += extraHtml;
      out += '</div>';
    }
    return out;
  }

  function renderStream(detail) {
    state.streamTextCache = {};
    var events = detail.traceEvents || [];
    var filter = state.streamFilter;
    var items = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev.type === 'run_start' || ev.type === 'run_end') continue;
      if (filter === 'bash' && !(ev.type === 'tool_call' && ev.toolName === 'bash')) continue;
      if (filter === 'fact' && !(ev.type === 'tool_call' && ev.toolName === 'submit_fact')) continue;
      if (filter === 'llm' && ev.type !== 'llm_call') continue;
      if (filter === 'hint' && ev.type !== 'operator_hint') continue;
      if (filter === 'cap' && !(ev.type === 'tool_call' && (ev.toolName === 'kb_search' || ev.toolName === 'kb_read' || ev.toolName === 'read_skill' || ev.toolName === 'web_fetch' || ev.toolName === 'web_search'))) continue;
      items.push(ev);
    }
    if (!items.length) {
      return '<div class="muted" style="padding:18px;text-align:center;">暂无匹配的实时事件</div>';
    }
    var html = '';
    for (var j = 0; j < items.length; j++) {
      var e = items[j];
      var evKey = e.seq != null ? String(e.seq) : String(j);
      if (e.type === 'run_resumed') {
        html += '<div class="stream-item boundary"><div class="stream-top"><span class="badge running">run_resumed</span><span>' + (e.unlimited ? '不限时续跑' : ('+' + fmtSec(e.addedWallTimeSec) + ' 续跑')) + '</span></div>';
        if (e.note) {
          html += '<div class="stream-note" title="' + escHtml(e.note) + '">' + escHtml(e.note) + '</div>';
        }
        html += '</div>';
      } else if (e.type === 'operator_hint') {
        var hMode = e.deliveredVia === 'execute_replan'
          ? '切回 Decide 重规划'
          : (e.deliveredVia === 'execute_steering' ? 'Execute 注入' : (e.deliveredVia === 'decide_projection' ? 'Decide 投影' : 'Baseline 注入'));
        var hintLoc = (e.stepId ? e.stepId + ' ' : '') + (e.outerRound > 0 ? 'R' + e.outerRound : '');
        html += '<div class="stream-item hint-item"><div class="stream-top"><span class="badge hint">Hint · ' + escHtml(e.hintId) + '</span><span class="badge">' + escHtml(hMode) + '</span>' + (e.replanNow ? '<span class="badge warn">重规划</span>' : '') + '<span>' + escHtml(hintLoc) + '</span></div>';
        html += renderStreamTextBlock(detail, 'hint-' + evKey, e.text, 'Hint · ' + e.hintId, hMode + (hintLoc ? ' · ' + hintLoc : ''));
        html += '</div>';
      } else if (e.type === 'round_boundary') {
        html += '<div class="stream-item boundary"><div class="stream-top"><span class="badge decide">' + escHtml(e.phase) + '</span><span>R' + e.outerRound + (e.stepId ? ' · ' + escHtml(e.stepId) : '') + '</span><span>cumTokens=' + fmtNum(e.cumulativeTotalTokens) + '</span></div>';
        if (e.recordedFactIds && e.recordedFactIds.length) {
          html += '<div class="stream-note">落盘 Fact: ' + escHtml(e.recordedFactIds.join(', ')) + '</div>';
        }
        html += '</div>';
      } else if (e.type === 'llm_call') {
        var modeCls = e.mode === 'decide' ? 'decide' : (e.mode === 'execute' ? 'execute' : 'baseline');
        var u = e.usage || {};
        var llmLoc = (e.stepId ? e.stepId + ' ' : '') + (e.outerRound > 0 ? 'R' + e.outerRound + ' ' : '') + 't=' + e.turnIndex;
        html += '<div class="stream-item' + (e.response.stopReason === 'error' ? ' err-item' : '') + '">';
        html += '<div class="stream-top">';
        html += '<span class="badge ' + modeCls + '">' + escHtml(e.mode) + '</span>';
        html += '<span>' + escHtml(llmLoc) + '</span>';
        html += '<span>' + fmtDur(e.latencyMs) + '</span>';
        html += '<span>in=' + fmtNum(u.input) + ' cache=' + fmtNum(u.cacheRead) + ' out=' + fmtNum(u.output) + '</span>';
        if (e.response.thinkingChars > 0) html += '<span>think=' + fmtNum(e.response.thinkingChars) + 'c</span>';
        html += '</div>';
        var toolList = (e.response.toolCallNames || []).join(', ') || '(text only)';
        html += '<div class="stream-note">stop=' + escHtml(e.response.stopReason) + ' · calls: ' + escHtml(toolList) + '</div>';
        if (e.response.errorMessage) {
          html += renderStreamTextBlock(detail, 'llmerr-' + evKey, e.response.errorMessage, 'LLM Error · ' + e.mode, llmLoc, { noteStyle: 'error' });
        }
        html += '</div>';
      } else if (e.type === 'tool_call') {
        var isErr = e.isError;
        var toolLoc = (e.stepId ? e.stepId + ' ' : '') + 't=' + e.turnIndex;
        var isCapTool = e.toolName === 'kb_search' || e.toolName === 'kb_read' || e.toolName === 'read_skill' || e.toolName === 'web_fetch' || e.toolName === 'web_search';
        html += '<div class="stream-item' + (isErr ? ' err-item' : '') + '">';
        html += '<div class="stream-top">';
        html += '<span class="badge ' + (e.toolName === 'submit_fact' ? (e.factValidation && e.factValidation.accepted ? 'ok' : 'err') : (isCapTool ? 'hint' : (e.mode === 'decide' ? 'decide' : 'execute'))) + '">' + escHtml(e.toolName) + '</span>';
        html += '<span>' + escHtml(toolLoc) + '</span>';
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
        var fullToolText = resolveStreamToolFullText(e, detail);
        var extraBtn = (e.truncation && e.truncation.outputRef)
          ? '<button type="button" class="btn-link" data-output-ref="' + escHtml(e.truncation.outputRef) + '">查看完整输出 (' + e.truncation.rawLines + ' 行)</button>'
          : '';
        html += renderStreamTextBlock(detail, 'tool-' + evKey, fullToolText, e.toolName + ' · ' + toolLoc, 'seq=' + evKey + ' · ' + fmtDur(e.durationMs), { extraHtml: extraBtn });
        if (e.factValidation && e.factValidation.rejectReason) {
          html += renderStreamTextBlock(detail, 'reject-' + evKey, e.factValidation.rejectReason, 'submit_fact 拒绝原因', toolLoc, { noteStyle: 'error' });
        }
        html += '</div>';
      }
    }
    return html;
  }

  function renderMain() {
    var container = document.getElementById('mainScroll');
    var d = state.detail;
    syncMainScrollMode();
    syncHintDock();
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
    var taskLabel = d.snapshot ? d.snapshot.task.taskId : (runStart ? runStart.taskId : '');
    var targetObj = (d.graphState && d.graphState.goal) ? d.graphState.goal : (d.snapshot ? { objective: d.snapshot.task.objective, target: d.snapshot.task.target } : null);
    var cacheDenom = (m.totalInputTokens || 0) + (m.totalCacheReadTokens || 0);
    var cacheRate = cacheDenom > 0 ? (m.totalCacheReadTokens / cacheDenom) : null;
    var wallPct = lp.maxWallTimeSec ? Math.min(100, Math.round((lp.elapsedSec / lp.maxWallTimeSec) * 100)) : 0;
    var fillCls = lp.isRunning ? '' : (d.status === 'achieved' || d.status === 'completed' ? 'done' : 'warn');
    var isV1 = d.arch === 'v1';
    var effRightTab = isV1 ? (state.rightTab || (lp.isRunning ? 'stream' : 'detail')) : (state.rightTab === 'chat' ? 'chat' : 'stream');

    // Capture existing scroll positions before re-render
    var prevStreamEl = document.getElementById('streamList');
    var prevStreamScroll = prevStreamEl ? prevStreamEl.scrollTop : 0;
    var prevDetailEl = document.getElementById('detailScroll');
    var prevDetailScroll = prevDetailEl ? prevDetailEl.scrollTop : 0;
    var prevRoundsEl = document.getElementById('roundsScroll');
    var prevRoundsScroll = prevRoundsEl ? prevRoundsEl.scrollTop : 0;
    var prevChatEl = document.getElementById('chatList');
    var prevChatScroll = prevChatEl ? prevChatEl.scrollTop : 0;
    var prevDagEl = document.getElementById('dagCanvas');
    var prevDagScrollL = prevDagEl ? prevDagEl.scrollLeft : 0;
    var prevDagScrollT = prevDagEl ? prevDagEl.scrollTop : 0;

    var html = '';

    // Compact Topbar
    html += '<section class="run-topbar">';
    html += '<div class="topbar-row">';
    html += '<div class="topbar-left">';
    html += '<h1>' + escHtml(d.runId) + '</h1>';
    html += '<span class="badge ' + (isV1 ? 'v1' : 'baseline') + '">' + (isV1 ? 'V1' : 'BASELINE') + '</span>';
    html += '<span class="badge ' + stCls + '">' + escHtml(statusText(d.status)) + ' · ' + escHtml(lp.currentPhase || '') + '</span>';
    if ((m.operatorHintCount || 0) > 0) {
      html += '<span class="badge hint">Hints ' + fmtNum(m.operatorHintCount) + '</span>';
    }
    var runCaps = (runStart && runStart.capabilities) || null;
    if (runCaps) {
      if (runCaps.kb) html += '<span class="badge hint">KB</span>';
      if (runCaps.skills) html += '<span class="badge hint">Skills</span>';
      if (runCaps.webFetch) html += '<span class="badge hint">WebFetch</span>';
      if (runCaps.webSearch) html += '<span class="badge hint">WebSearch</span>';
    }
    html += '<span class="topbar-meta" title="' + escHtml(modelLabel + ' · task: ' + taskLabel) + '">' + escHtml(modelLabel) + (taskLabel ? (' · ' + escHtml(taskLabel)) : '') + '</span>';
    html += '</div>';
    html += '<div class="topbar-right">';
    if (lp.maxWallTimeSec) {
      html += '<div class="progress-wrap"><div class="progress-bar"><div class="progress-fill ' + fillCls + '" style="width:' + wallPct + '%"></div></div><span class="progress-label">' + fmtSec(lp.elapsedSec) + ' / ' + fmtSec(lp.maxWallTimeSec) + '</span></div>';
    } else {
      html += '<span class="progress-label">' + fmtSec(lp.elapsedSec) + ' · 不限时</span>';
    }
    if (isV1 && lp.isRunning && lp.currentStepId && lp.stepBashBudget) {
      html += '<span class="badge execute">' + escHtml(lp.currentStepId) + ' ' + lp.currentStepBashCalls + '/' + lp.stepBashBudget + '</span>';
    }
    if (lp.maxTotalBashCalls) {
      html += '<span class="badge">Bash ' + lp.totalBashCalls + '/' + lp.maxTotalBashCalls + '</span>';
    }
    html += '<button class="btn" id="btnExportReport" type="button">导出报告</button>';
    if (d.snapshot) {
      html += '<button class="btn" id="btnCloneRun" type="button">复用配置</button>';
    }
    if (lp.isRunning && lp.isManagedByUi) {
      if (lp.maxWallTimeSec) {
        html += '<button class="btn" id="btnExtendRun" type="button">+10m</button>';
        html += '<button class="btn" id="btnExtendUnlimited" type="button">取消限时</button>';
      }
      if (lp.isPaused) {
        html += '<button class="btn btn-primary" id="btnResumeRun" type="button">继续运行</button>';
      } else {
        html += '<button class="btn" id="btnPauseRun" type="button">暂停</button>';
      }
      html += '<button class="btn btn-danger" id="btnAbortRun" type="button">中止运行</button>';
    } else if (!lp.isRunning && isV1 && d.graphState && d.graphState.goal) {
      html += '<button class="btn btn-primary" id="btnContinueRun" type="button">续跑 +15m</button>';
      html += '<button class="btn" id="btnContinueUnlimited" type="button">不限时续跑</button>';
    }
    if (!lp.isManagedByUi) {
      html += '<button class="btn btn-danger" id="btnDeleteRun" type="button">删除记录</button>';
    }
    html += '</div></div>';

    // Compact 6-col KPI strip
    var timeSub = lp.isPaused ? (lp.pauseWaiting ? '已暂停' : '暂停中...') : (lp.isRunning ? '进行中' : '已结束');
    if (lp.pausedSec > 0) timeSub += ' · 停 ' + fmtSec(lp.pausedSec);
    html += '<div class="kpi-strip">';
    html += '<div class="kpi"><div class="kpi-top"><span class="kpi-label">耗时</span><span class="kpi-val">' + fmtSec(lp.elapsedSec) + '</span></div><div class="kpi-sub">' + escHtml(timeSub) + '</div></div>';
    html += '<div class="kpi"><div class="kpi-top"><span class="kpi-label">LLM Calls</span><span class="kpi-val">' + fmtNum(m.totalLlmCalls) + '</span></div><div class="kpi-sub">' + (isV1 ? ('D=' + m.decideLlmCalls + ' · E=' + m.executeLlmCalls) : ('Base=' + m.baselineLlmCalls)) + '</div></div>';
    html += '<div class="kpi"><div class="kpi-top"><span class="kpi-label">Tokens</span><span class="kpi-val">' + fmtNum(m.totalTokens) + '</span></div><div class="kpi-sub">unc=' + fmtNum(m.totalUncachedTokens) + ' · hit ' + fmtPct(cacheRate) + '</div></div>';
    html += '<div class="kpi"><div class="kpi-top"><span class="kpi-label">Bash</span><span class="kpi-val">' + fmtNum(m.totalBashCalls) + '</span></div><div class="kpi-sub">repeat ' + fmtNum(m.repeatBashCalls) + ' (' + fmtPct(m.actionRepeatRate) + ')</div></div>';
    html += '<div class="kpi"><div class="kpi-top"><span class="kpi-label">Facts</span><span class="kpi-val">' + (d.graphState ? d.graphState.factOrder.length : '—') + '</span></div><div class="kpi-sub">' + (isV1 ? ('通过率 ' + fmtPct(m.factSubmitAcceptRate)) : '无图模式') + '</div></div>';
    html += '<div class="kpi"><div class="kpi-top"><span class="kpi-label">截断</span><span class="kpi-val">' + fmtNum(m.longOutputCount) + '</span></div><div class="kpi-sub">Decide ' + fmtPct(m.decideTokenRatio) + '</div></div>';
    html += '</div>';

    // Compact single-line Goal / Outcome strip
    var hasFin = !lp.isRunning && (runEnd || stopEv || d.summary);
    if (targetObj || hasFin) {
      html += '<div class="summary-strip">';
      if (targetObj) {
        var goalId = d.graphState && d.graphState.goal ? d.graphState.goal.goalId : '';
        if (isV1 && goalId) {
          html += '<div class="summary-seg"><button type="button" class="summary-seg-btn" data-jump-node="' + escHtml(goalId) + '" title="' + escHtml(targetObj.objective) + '"><span class="badge running">Goal</span><span class="summary-text">' + escHtml(targetObj.objective) + '</span></button></div>';
        } else {
          html += '<div class="summary-seg" title="' + escHtml(targetObj.objective) + '"><span class="badge running">Goal</span><span class="summary-text">' + escHtml(targetObj.objective) + '</span></div>';
        }
      }
      if (hasFin) {
        var finReason = (runEnd && runEnd.stopReason) || (stopEv && stopEv.reason) || (d.summary && d.summary.stopReason) || '';
        var finOutcome = (runEnd && runEnd.outcome) || (stopEv && stopEv.outcome) || (d.summary && d.summary.outcome) || '';
        var finSummary = (runEnd && runEnd.summary) || (stopEv && stopEv.summary) || (d.summary && d.summary.summary) || '';
        var supIds = (stopEv && stopEv.supportingFactIds) || [];
        var bCls = statusBadgeClass(finOutcome || finReason);
        html += '<div class="summary-seg ' + escHtml(bCls) + '" style="flex:1.1;">';
        if (isV1 && stopEv) {
          html += '<button type="button" class="summary-seg-btn" data-jump-node="stop" title="' + escHtml(finSummary) + '"><span class="badge ' + escHtml(bCls) + '">' + escHtml(finOutcome || finReason) + '</span><span class="summary-text">' + escHtml(finSummary) + '</span></button>';
        } else {
          html += '<span class="badge ' + escHtml(bCls) + '">' + escHtml(finOutcome || finReason) + '</span><span class="summary-text" title="' + escHtml(finSummary) + '">' + escHtml(finSummary) + '</span>';
        }
        for (var sfi = 0; sfi < Math.min(supIds.length, 4); sfi++) {
          html += '<button type="button" class="chip-fact" data-jump-node="' + escHtml(supIds[sfi]) + '">' + escHtml(supIds[sfi]) + '</button>';
        }
        if (supIds.length > 4) {
          html += '<span class="stream-note">+' + (supIds.length - 4) + '</span>';
        }
        html += '</div>';
      }
      html += '</div>';
    }

    html += '</section>';

    // Single-screen split workspace
    html += '<section class="run-split' + (isV1 ? '' : ' single') + '">';

    if (isV1) {
      html += '<div class="panel">';
      html += '<div class="panel-head"><div class="tabs">';
      html += '<button type="button" class="tab' + (state.activeTab === 'dag' ? ' active' : '') + '" data-tab="dag">FGS 流程图</button>';
      html += '<button type="button" class="tab' + (state.activeTab === 'rounds' ? ' active' : '') + '" data-tab="rounds">分轮卡片流</button>';
      html += '</div><span class="stream-note">' + (d.graphState ? (d.graphState.stepOrder.length + ' Steps · ' + d.graphState.factOrder.length + ' Facts') : '') + '</span></div>';
      if (state.activeTab === 'dag') {
        var isFit = state.dagZoom === 'fit';
        var zoomLabel = isFit ? '适配' : (Math.round(Number(state.dagZoom) * 100) + '%');
        html += '<div class="dag-stage">';
        html += '<div class="dag-toolbar">';
        html += '<div class="dag-legend"><span>● 蓝: Goal/运行</span><span>● 紫: Step</span><span>● 绿: Fact/支撑</span><span>虚线: basedOn</span></div>';
        html += '<div class="dag-zoom">';
        html += '<button type="button" class="btn' + (isFit ? ' active' : '') + '" data-dag-zoom="fit">一屏适配</button>';
        html += '<button type="button" class="btn" data-dag-zoom="out">-</button>';
        html += '<button type="button" class="btn' + (!isFit && Number(state.dagZoom) === 1 ? ' active' : '') + '" data-dag-zoom="1">' + zoomLabel + '</button>';
        html += '<button type="button" class="btn" data-dag-zoom="in">+</button>';
        html += '</div></div>';
        html += '<div class="dag-canvas ' + (isFit ? 'fit-mode' : 'zoom-mode') + '" id="dagCanvas">' + buildDagSvg(d) + '</div>';
        html += '</div>';
      } else {
        html += '<div class="panel-scroll" id="roundsScroll">' + renderRoundsView(d) + '</div>';
      }
      html += '</div>';
    }

    // Right panel: Node Detail + Live Progress Stream + Sidecar Chat
    var chatCount = (d.chatMessages && d.chatMessages.length) || 0;
    var chatLabel = '沟通 / 报告' + (chatCount > 0 ? (' (' + chatCount + ')') : '');
    html += '<div class="panel">';
    html += '<div class="panel-head">';
    html += '<div class="tabs">';
    if (isV1) {
      html += '<button type="button" class="tab' + (effRightTab === 'detail' ? ' active' : '') + '" data-right-tab="detail">节点详情</button>';
    }
    html += '<button type="button" class="tab' + (effRightTab === 'stream' ? ' active' : '') + '" data-right-tab="stream">实时进度流</button>';
    html += '<button type="button" class="tab' + (effRightTab === 'chat' ? ' active' : '') + '" data-right-tab="chat">' + escHtml(chatLabel) + '</button>';
    html += '</div>';
    html += '<span class="stream-note">' + (effRightTab === 'detail' ? (state.selectedNodeId ? escHtml(state.selectedNodeId) : '自动焦点') : (effRightTab === 'chat' ? '只读旁路 · chat.jsonl' : (d.traceEvents ? (d.traceEvents.length + ' 事件') : ''))) + '</span>';
    html += '</div>';

    if (effRightTab === 'detail') {
      html += '<div class="panel-scroll" id="detailScroll">' + renderSelectedNodeDetail(d) + '</div>';
    } else if (effRightTab === 'chat') {
      html += renderChatPanel(d);
    } else {
      html += '<div class="stream-toolbar"><div class="stream-filters">';
      var filters = [['all', '全部'], ['bash', 'Bash'], ['fact', 'Fact'], ['llm', 'LLM'], ['hint', 'Hint'], ['cap', '能力']];
      for (var fi = 0; fi < filters.length; fi++) {
        var fv = filters[fi];
        html += '<button type="button" class="tab' + (state.streamFilter === fv[0] ? ' active' : '') + '" data-filter="' + fv[0] + '">' + fv[1] + '</button>';
      }
      html += '</div><label class="checkbox-line"><input type="checkbox" id="chkAutoScroll"' + (state.autoScroll ? ' checked' : '') + ' />自动滚底</label></div>';
      html += '<div class="stream-list" id="streamList">' + renderStream(d) + '</div>';
    }
    html += '</div>';

    html += '</section>';

    container.innerHTML = html;

    // Restore scroll positions
    var newStreamEl = document.getElementById('streamList');
    if (newStreamEl) {
      if (state.suppressAutoScrollOnce) {
        newStreamEl.scrollTop = prevStreamScroll;
        state.suppressAutoScrollOnce = false;
      } else if (state.autoScroll && lp.isRunning) {
        newStreamEl.scrollTop = newStreamEl.scrollHeight;
      } else {
        newStreamEl.scrollTop = prevStreamScroll;
      }
    }
    var newChatEl = document.getElementById('chatList');
    if (newChatEl) {
      if (state.chatLoadingRunId === d.runId) {
        newChatEl.scrollTop = newChatEl.scrollHeight;
      } else {
        newChatEl.scrollTop = prevChatScroll;
      }
    }
    var newDetailEl = document.getElementById('detailScroll');
    if (newDetailEl) newDetailEl.scrollTop = prevDetailScroll;
    var newRoundsEl = document.getElementById('roundsScroll');
    if (newRoundsEl) newRoundsEl.scrollTop = prevRoundsScroll;
    var newDagEl = document.getElementById('dagCanvas');
    if (newDagEl && state.dagZoom !== 'fit') {
      newDagEl.scrollLeft = prevDagScrollL;
      newDagEl.scrollTop = prevDagScrollT;
    }

    // Wire events
    var exportRepBtn = document.getElementById('btnExportReport');
    if (exportRepBtn) {
      exportRepBtn.addEventListener('click', function () {
        openReportModal(d.runId);
      });
    }

    var openRepChatBtn = document.getElementById('btnOpenReportFromChat');
    if (openRepChatBtn) {
      openRepChatBtn.addEventListener('click', function () {
        openReportModal(d.runId);
      });
    }

    var chatModelSel = document.getElementById('chatModelSelect');
    if (chatModelSel) {
      chatModelSel.addEventListener('change', function () {
        state.chatModelFile = this.value || '';
      });
    }

    var clearChatBtn = document.getElementById('btnClearChat');
    if (clearChatBtn) {
      clearChatBtn.addEventListener('click', function () {
        if (!confirm('确认清空当前任务的旁路对话记录（chat.jsonl）？不会影响实验日志 trace/graph。')) return;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/chat', { method: 'DELETE' })
          .then(function () {
            if (state.detail && state.detail.runId === d.runId) state.detail.chatMessages = [];
            state.chatError = null;
            state.lastDetailSig = '';
            refreshDetail();
          })
          .catch(function (err) { alert('清空失败: ' + err.message); });
      });
    }

    var cancelChatBtn = document.getElementById('btnCancelChat');
    if (cancelChatBtn) {
      cancelChatBtn.addEventListener('click', function () {
        if (state.chatAbort) state.chatAbort.abort();
      });
    }

    var quickBtns = container.querySelectorAll('[data-quick-ask]');
    for (var qi = 0; qi < quickBtns.length; qi++) {
      quickBtns[qi].addEventListener('click', function () {
        var q = this.getAttribute('data-quick-ask') || '';
        if (!q) return;
        state.dockMode = 'ask';
        syncHintDock();
        sendChatQuestion(d.runId, q);
      });
    }

    var copyChatBtns = container.querySelectorAll('[data-copy-chat]');
    for (var cci = 0; cci < copyChatBtns.length; cci++) {
      copyChatBtns[cci].addEventListener('click', function () {
        var idx = Number(this.getAttribute('data-copy-chat'));
        var msg = (d.chatMessages || [])[idx];
        if (msg && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(msg.content);
        }
      });
    }

    var fillHintBtns = container.querySelectorAll('[data-fill-hint]');
    for (var fhi = 0; fhi < fillHintBtns.length; fhi++) {
      fillHintBtns[fhi].addEventListener('click', function () {
        var idx = Number(this.getAttribute('data-fill-hint'));
        var msg = (d.chatMessages || [])[idx];
        if (!msg) return;
        state.dockMode = 'hint';
        var inputEl = document.getElementById('hintInput');
        if (inputEl) {
          inputEl.value = msg.content.replace(/\s+/g, ' ').trim().slice(0, 600);
          inputEl.focus();
        }
        state.hintFeedback = { runId: d.runId, kind: 'ok', text: '已填入 Hint 输入框，请核对/删改后再点击发送 Hint。' };
        syncHintDock();
      });
    }

    var cloneBtn = document.getElementById('btnCloneRun');
    if (cloneBtn) {
      cloneBtn.addEventListener('click', function () {
        openLaunchModal(d.snapshot);
      });
    }

    var extendBtn = document.getElementById('btnExtendRun');
    if (extendBtn) {
      extendBtn.addEventListener('click', function () {
        extendBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/extend', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ addSec: 600 })
        })
          .then(function () { refreshAll(); })
          .catch(function (err) { alert('延时失败: ' + err.message); extendBtn.disabled = false; });
      });
    }

    var extendUnlimBtn = document.getElementById('btnExtendUnlimited');
    if (extendUnlimBtn) {
      extendUnlimBtn.addEventListener('click', function () {
        extendUnlimBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/extend', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ unlimited: true })
        })
          .then(function () { refreshAll(); })
          .catch(function (err) { alert('取消限时失败: ' + err.message); extendUnlimBtn.disabled = false; });
      });
    }

    var continueBtn = document.getElementById('btnContinueRun');
    if (continueBtn) {
      continueBtn.addEventListener('click', function () {
        continueBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/continue', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ addWallTimeSec: 900 })
        })
          .then(function () { state.lastDetailSig = ''; refreshAll(); })
          .catch(function (err) { alert('续跑失败: ' + err.message); continueBtn.disabled = false; });
      });
    }

    var continueUnlimBtn = document.getElementById('btnContinueUnlimited');
    if (continueUnlimBtn) {
      continueUnlimBtn.addEventListener('click', function () {
        continueUnlimBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/continue', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ unlimited: true })
        })
          .then(function () { state.lastDetailSig = ''; refreshAll(); })
          .catch(function (err) { alert('不限时续跑失败: ' + err.message); continueUnlimBtn.disabled = false; });
      });
    }

    var pauseBtn = document.getElementById('btnPauseRun');
    if (pauseBtn) {
      pauseBtn.addEventListener('click', function () {
        pauseBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/pause', { method: 'POST' })
          .then(function () { refreshAll(); })
          .catch(function (err) { alert('暂停失败: ' + err.message); pauseBtn.disabled = false; });
      });
    }

    var resumeBtn = document.getElementById('btnResumeRun');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', function () {
        resumeBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/resume', { method: 'POST' })
          .then(function () { refreshAll(); })
          .catch(function (err) { alert('继续失败: ' + err.message); resumeBtn.disabled = false; });
      });
    }

    var abortBtn = document.getElementById('btnAbortRun');
    if (abortBtn) {
      abortBtn.addEventListener('click', function () {
        abortBtn.disabled = true;
        fetchJson('/api/runs/' + encodeURIComponent(d.runId) + '/abort', { method: 'POST' })
          .then(function () { refreshAll(); })
          .catch(function (err) { alert('中止失败: ' + err.message); abortBtn.disabled = false; });
      });
    }

    var delBtn = document.getElementById('btnDeleteRun');
    if (delBtn) {
      delBtn.addEventListener('click', function () {
        deleteRun(d.runId);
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

    var rightTabBtns = container.querySelectorAll('[data-right-tab]');
    for (var rti = 0; rti < rightTabBtns.length; rti++) {
      rightTabBtns[rti].addEventListener('click', function () {
        state.rightTab = this.getAttribute('data-right-tab');
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var zoomBtns = container.querySelectorAll('[data-dag-zoom]');
    for (var zi = 0; zi < zoomBtns.length; zi++) {
      zoomBtns[zi].addEventListener('click', function () {
        var action = this.getAttribute('data-dag-zoom');
        if (action === 'fit') {
          state.dagZoom = 'fit';
        } else if (action === '1') {
          state.dagZoom = 1;
        } else if (action === 'in') {
          var curIn = state.dagZoom === 'fit' ? 1 : Number(state.dagZoom || 1);
          state.dagZoom = Math.min(2.5, Math.round((curIn + 0.25) * 100) / 100);
        } else if (action === 'out') {
          var curOut = state.dagZoom === 'fit' ? 1 : Number(state.dagZoom || 1);
          state.dagZoom = Math.max(0.5, Math.round((curOut - 0.25) * 100) / 100);
        }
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

    var dagSvgEl = document.getElementById('dagSvg');
    if (dagSvgEl) {
      dagSvgEl.addEventListener('click', function (ev) {
        if (ev.target === dagSvgEl && state.selectedNodeId) {
          state.selectedNodeId = null;
          state.lastDetailSig = computeDetailSig(state.detail);
          renderMain();
        }
      });
    }

    var nodeEls = container.querySelectorAll('[data-node-id]');
    for (var ni = 0; ni < nodeEls.length; ni++) {
      nodeEls[ni].addEventListener('click', function (ev) {
        ev.stopPropagation();
        state.selectedNodeId = this.getAttribute('data-node-id');
        state.rightTab = 'detail';
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var clearNodeBtn = document.getElementById('btnClearNode');
    if (clearNodeBtn) {
      clearNodeBtn.addEventListener('click', function () {
        state.selectedNodeId = null;
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var jumpBtns = container.querySelectorAll('[data-jump-node]');
    for (var ji = 0; ji < jumpBtns.length; ji++) {
      jumpBtns[ji].addEventListener('click', function () {
        state.activeTab = 'dag';
        state.rightTab = 'detail';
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

    var toggleStreamBtns = container.querySelectorAll('[data-toggle-stream-key]');
    for (var tsi = 0; tsi < toggleStreamBtns.length; tsi++) {
      toggleStreamBtns[tsi].addEventListener('click', function () {
        var k = this.getAttribute('data-toggle-stream-key');
        if (!k) return;
        state.expandedStreamKeys[k] = !state.expandedStreamKeys[k];
        if (!state.expandedStreamKeys[k]) delete state.expandedStreamKeys[k];
        state.suppressAutoScrollOnce = true;
        state.lastDetailSig = computeDetailSig(state.detail);
        renderMain();
      });
    }

    var modalStreamBtns = container.querySelectorAll('[data-modal-stream-key]');
    for (var msi = 0; msi < modalStreamBtns.length; msi++) {
      modalStreamBtns[msi].addEventListener('click', function () {
        var mk = this.getAttribute('data-modal-stream-key');
        var item = mk && state.streamTextCache && state.streamTextCache[mk];
        if (!item) return;
        openTextModal(item.title, item.meta, item.text);
      });
    }
  }

  function openTextModal(title, meta, content) {
    var modal = document.getElementById('outputModal');
    document.getElementById('outputTitle').textContent = title || '完整内容';
    document.getElementById('outputMeta').textContent = meta || '';
    document.getElementById('outputContent').textContent = content || '';
    modal.classList.add('open');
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

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function makeStampSuffix() {
    var d = new Date();
    return pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }

  function makeDefaultTaskId() {
    return 'task-' + makeStampSuffix();
  }

  function makeDefaultModelId() {
    return 'model-' + makeStampSuffix();
  }

  function slugToLocalFile(id, fallbackPrefix) {
    var cleaned = String(id || '').trim().replace(/\.local\.json$/i, '').replace(/\.json$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!cleaned) cleaned = fallbackPrefix || 'task';
    return cleaned + '.local.json';
  }

  function resolveTemplateSelection(val) {
    if (!val) return null;
    if (val.indexOf('local:') === 0) {
      var file = val.slice(6);
      var foundTask = (state.configs.tasks || []).find(function (t) { return t.file === file; });
      if (!foundTask) return null;
      return { kind: 'local', file: file, description: '复用已有独立配置 ' + file, task: foundTask.raw };
    }
    var foundTpl = (state.configs.templates || []).find(function (t) { return t.id === val; });
    if (!foundTpl) return null;
    return { kind: 'template', id: foundTpl.id, description: foundTpl.description || '', task: foundTpl.task };
  }

  function syncTemplateDefaults() {
    var sel = document.getElementById('cfgTemplate');
    var picked = resolveTemplateSelection(sel.value);
    var hint = document.getElementById('templateHint');
    if (!picked) {
      if (hint) hint.textContent = '';
      return;
    }
    if (hint) hint.textContent = picked.description || '';
    var t = picked.task || {};
    var sb = t.sandbox || {};
    var bg = t.budget || {};
    var tgt = t.target || {};
    var taskIdEl = document.getElementById('cfgTaskId');
    var saveChk = document.getElementById('cfgSaveTask');
    var saveFileEl = document.getElementById('cfgSaveTaskFile');

    document.getElementById('cfgEndpoints').value = (tgt.endpoints || []).join('\n');
    document.getElementById('cfgObjective').value = t.objective || '';
    document.getElementById('cfgNotes').value = tgt.notes || '';
    document.getElementById('cfgMaxWall').value = bg.maxWallTimeSec != null ? bg.maxWallTimeSec : 900;
    document.getElementById('cfgStepBash').value = bg.stepBashBudget || 15;
    document.getElementById('cfgSandboxImage').value = sb.image || 'drink-kali-slim:latest';
    document.getElementById('cfgCmdTimeout').value = sb.commandTimeoutSec || 90;

    if (picked.kind === 'local') {
      taskIdEl.value = t.taskId || makeDefaultTaskId();
      saveChk.checked = false;
      saveFileEl.value = picked.file;
      saveFileEl.setAttribute('data-manual', '0');
    } else {
      if (!taskIdEl.value.trim()) {
        taskIdEl.value = makeDefaultTaskId();
      }
      saveChk.checked = true;
      if (saveFileEl.getAttribute('data-manual') !== '1') {
        saveFileEl.value = slugToLocalFile(taskIdEl.value, 'task');
      }
    }
    syncLaunchCapabilityBoxes(t.capabilities);
  }

  function syncLaunchCapabilityBoxes(taskCaps) {
    var proj = (state.configs && state.configs.capabilities && state.configs.capabilities.resolved) || {};
    var tc = taskCaps || {};
    var kbOn = (tc.kb && typeof tc.kb.enabled === 'boolean') ? tc.kb.enabled : Boolean(proj.kb && proj.kb.enabled);
    var skOn = (tc.skills && typeof tc.skills.enabled === 'boolean') ? tc.skills.enabled : Boolean(proj.skills && proj.skills.enabled);
    var wfOn = (tc.webFetch && typeof tc.webFetch.enabled === 'boolean') ? tc.webFetch.enabled : Boolean(proj.webFetch && proj.webFetch.enabled);
    var wsOn = (tc.webSearch && typeof tc.webSearch.enabled === 'boolean') ? tc.webSearch.enabled : Boolean(proj.webSearch && proj.webSearch.enabled);
    var elKb = document.getElementById('cfgCapKb');
    var elSk = document.getElementById('cfgCapSkills');
    var elWf = document.getElementById('cfgCapWebFetch');
    var elWs = document.getElementById('cfgCapWebSearch');
    if (elKb) elKb.checked = kbOn;
    if (elSk) elSk.checked = skOn;
    if (elWf) elWf.checked = wfOn;
    if (elWs) elWs.checked = wsOn;
  }

  function syncModelHint() {
    var sel = document.getElementById('cfgModel');
    var m = (state.configs.models || []).find(function (x) { return x.file === sel.value; });
    var hint = document.getElementById('modelKeyHint');
    if (!m) {
      hint.innerHTML = '<span style="color:#e3b341;">暂无可用模型配置，请先点击右侧“去配置模型”</span>';
      return;
    }
    if (!m.apiKeyEnv) {
      hint.innerHTML = '<span style="color:#56d364;">免密钥自定义端点</span> (' + escHtml(m.provider + '/' + m.modelId) + ')';
    } else if (m.apiKeySet) {
      hint.innerHTML = '<span style="color:#56d364;">环境变量已就绪:</span> ' + escHtml(m.apiKeyEnv);
    } else {
      hint.innerHTML = '<span style="color:#e3b341;">未检测到环境变量:</span> ' + escHtml(m.apiKeyEnv) + '（启动前请先设置）';
    }
  }

  function buildTemplateOptionsHtml(data) {
    var tpls = data.templates || [];
    var builtins = tpls.filter(function (t) { return t.builtin; });
    var examples = tpls.filter(function (t) { return !t.builtin; });
    var locals = (data.tasks || []).filter(function (t) { return !t.readonly; });
    var html = '';
    if (builtins.length > 0) {
      html += '<optgroup label="内置模板">';
      for (var i = 0; i < builtins.length; i++) {
        html += '<option value="' + escHtml(builtins[i].id) + '">' + escHtml(builtins[i].name) + '</option>';
      }
      html += '</optgroup>';
    }
    if (examples.length > 0) {
      html += '<optgroup label="仓库示例模板">';
      for (var j = 0; j < examples.length; j++) {
        html += '<option value="' + escHtml(examples[j].id) + '">' + escHtml(examples[j].name) + '</option>';
      }
      html += '</optgroup>';
    }
    if (locals.length > 0) {
      html += '<optgroup label="复用已有独立任务配置">';
      for (var k = 0; k < locals.length; k++) {
        html += '<option value="local:' + escHtml(locals[k].file) + '">' + escHtml(locals[k].file + ' (' + locals[k].taskId + ')') + '</option>';
      }
      html += '</optgroup>';
    }
    return html;
  }

  function openLaunchModal(prefillSnapshot) {
    var isReuse = prefillSnapshot && typeof prefillSnapshot === 'object' && prefillSnapshot.task;
    var errEl = document.getElementById('launchErr');
    errEl.classList.remove('show');
    errEl.textContent = '';
    fetchJson('/api/configs').then(function (data) {
      state.configs = data;
      var tplSel = document.getElementById('cfgTemplate');
      var modelSel = document.getElementById('cfgModel');
      tplSel.innerHTML = buildTemplateOptionsHtml(data);
      modelSel.innerHTML = (data.models || []).map(function (m) {
        return '<option value="' + escHtml(m.file) + '">' + escHtml(m.file + ' (' + m.modelId + ')') + '</option>';
      }).join('');

      var saveFileEl = document.getElementById('cfgSaveTaskFile');
      var saveChk = document.getElementById('cfgSaveTask');
      var taskIdEl = document.getElementById('cfgTaskId');
      saveFileEl.setAttribute('data-manual', '0');
      document.getElementById('cfgRunId').value = '';

      if (isReuse) {
        var st = prefillSnapshot.task;
        var sb = st.sandbox || {};
        var bg = st.budget || {};
        var tgt = st.target || {};
        var nextId = st.taskId ? (st.taskId + '-2') : makeDefaultTaskId();
        taskIdEl.value = nextId;
        document.getElementById('cfgArch').value = prefillSnapshot.arch === 'baseline' ? 'baseline' : 'v1';
        document.getElementById('stepBashField').style.display = document.getElementById('cfgArch').value === 'v1' ? '' : 'none';
        document.getElementById('cfgEndpoints').value = (tgt.endpoints || []).join('\n');
        document.getElementById('cfgObjective').value = st.objective || '';
        document.getElementById('cfgNotes').value = tgt.notes || '';
        document.getElementById('cfgMaxWall').value = bg.maxWallTimeSec != null ? bg.maxWallTimeSec : 900;
        document.getElementById('cfgStepBash').value = bg.stepBashBudget || 15;
        document.getElementById('cfgSandboxImage').value = sb.image || 'drink-kali-slim:latest';
        document.getElementById('cfgCmdTimeout').value = sb.commandTimeoutSec || 90;
        syncLaunchCapabilityBoxes(st.capabilities);
        saveChk.checked = true;
        saveFileEl.value = slugToLocalFile(nextId, 'task');
        document.getElementById('templateHint').textContent = '已从历史运行复用配置，请确认新的任务 ID 与目标端点。';
        if (prefillSnapshot.modelProfile && prefillSnapshot.modelProfile.profileId) {
          var matchedModel = (data.models || []).find(function (m) {
            return m.profileId === prefillSnapshot.modelProfile.profileId;
          });
          if (matchedModel) modelSel.value = matchedModel.file;
        }
      } else {
        if (data.templates && data.templates.length > 0) {
          tplSel.value = data.templates[0].id;
        }
        var freshId = makeDefaultTaskId();
        taskIdEl.value = freshId;
        saveChk.checked = true;
        saveFileEl.value = slugToLocalFile(freshId, 'task');
        document.getElementById('stepBashField').style.display = document.getElementById('cfgArch').value === 'v1' ? '' : 'none';
        syncTemplateDefaults();
      }
      syncModelHint();
      document.getElementById('launchModal').classList.add('open');
    }).catch(function (err) {
      alert('读取配置目录失败: ' + err.message);
    });
  }

  function setMainView(view) {
    state.mainView = view;
    syncMainScrollMode();
    syncHintDock();
    document.getElementById('navRuns').classList.toggle('active', view === 'runs');
    document.getElementById('navConfig').classList.toggle('active', view === 'config');
    if (view === 'config') {
      state.cfgMsg = null;
      Promise.all([
        fetchJson('/api/configs').then(function (data) {
          state.configs = data;
          if (!state.selectedModelFile && data.models && data.models.length > 0) {
            state.selectedModelFile = data.models[0].file;
          }
          if (!state.selectedTaskFile && data.tasks && data.tasks.length > 0) {
            state.selectedTaskFile = data.tasks[0].file;
          }
        }),
        fetchJson('/api/capabilities').then(function (capData) {
          state.capData = capData;
        }).catch(function () {}),
        state.builtinCatalog.providers.length === 0
          ? fetchJson('/api/configs/builtin-catalog').then(function (cat) { state.builtinCatalog = cat; }).catch(function () {})
          : Promise.resolve()
      ]).then(function () {
        renderConfigCenter();
      }).catch(function (err) {
        state.cfgMsg = { kind: 'err', text: '读取配置失败: ' + err.message };
        renderConfigCenter();
      });
    } else {
      state.lastDetailSig = '';
      renderMain();
    }
  }

  function reloadConfigsOnly(after) {
    return fetchJson('/api/configs').then(function (data) {
      state.configs = data;
      if (after) after(data);
    });
  }

  function safeParseOptionalJson(text, label) {
    var trimmed = String(text || '').trim();
    if (!trimmed) return undefined;
    try {
      var parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('必须是 JSON 对象');
      }
      return parsed;
    } catch (err) {
      throw new Error(label + ' JSON 无效: ' + err.message);
    }
  }

  function suggestLocalFilename(base) {
    var cleaned = String(base || 'custom').replace(/\.example\.json$/i, '.local.json').replace(/\.json$/i, '');
    if (!/\.local\.json$/i.test(cleaned)) cleaned = cleaned + '.local.json';
    return cleaned.replace(/[^a-zA-Z0-9._-]+/g, '-');
  }

  function buildBuiltinProviderOptions() {
    var providers = (state.builtinCatalog && state.builtinCatalog.providers) || [];
    return providers.map(function (p) {
      return '<option value="' + escHtml(p.id) + '">' + escHtml(p.name) + '</option>';
    }).join('');
  }

  function buildBuiltinModelOptions(providerId) {
    var providers = (state.builtinCatalog && state.builtinCatalog.providers) || [];
    var found = providers.find(function (p) { return p.id === providerId; });
    if (!found) return '';
    return found.models.map(function (m) {
      return '<option value="' + escHtml(m.id) + '">' + escHtml(m.name) + '</option>';
    }).join('');
  }

  function renderModelsTab() {
    var models = state.configs.models || [];
    var entry = models.find(function (m) { return m.file === state.selectedModelFile; }) || null;
    var isNew = state.selectedModelFile === '__new__';
    var readonly = entry ? entry.readonly : false;
    var draftModelId = state.newDraftModelId || makeDefaultModelId();
    var raw = entry ? entry.raw : {
      profileId: draftModelId,
      mode: 'custom',
      provider: 'my-gateway',
      modelId: '',
      name: '',
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8000/v1',
      apiKeyEnv: '',
      contextWindow: 128000,
      maxTokens: 4096,
      reasoning: false,
      temperature: 0.2
    };
    var fileValue = isNew ? slugToLocalFile(draftModelId, 'model') : (entry ? (readonly ? suggestLocalFilename(entry.file) : entry.file) : slugToLocalFile(draftModelId, 'model'));
    var mode = raw.mode || 'custom';
    var keyBadge = '';
    if (!raw.apiKeyEnv) {
      keyBadge = '<span class="badge ok">免密钥端点</span>';
    } else if (entry && entry.apiKeySet) {
      keyBadge = '<span class="badge ok">已配置 · ' + escHtml(entry.maskedApiKey || '***') + '</span>';
    } else {
      keyBadge = '<span class="badge warn">未配置</span>';
    }

    var html = '<div class="cfg-layout">';
    html += '<div class="panel"><div class="panel-head"><span class="panel-title">模型列表 (' + models.length + ')</span>';
    html += '<button class="btn btn-primary" type="button" id="btnNewModel">+ 新建模型</button></div>';
    html += '<div class="panel-body"><div class="cfg-list">';
    if (!models.length) {
      html += '<div class="muted" style="padding:14px 4px;text-align:center;">暂无模型配置</div>';
    }
    for (var i = 0; i < models.length; i++) {
      var item = models[i];
      html += '<button type="button" class="cfg-item' + (state.selectedModelFile === item.file ? ' active' : '') + '" data-select-model="' + escHtml(item.file) + '">';
      html += '<div class="cfg-item-top"><span class="cfg-item-name" title="' + escHtml(item.file) + '">' + escHtml(item.file) + '</span>';
      html += '<span class="badge ' + (item.readonly ? '' : 'ok') + '">' + (item.readonly ? '模板只读' : '本地') + '</span></div>';
      html += '<div class="stream-note">' + escHtml(item.provider + ' / ' + item.modelId) + '</div>';
      html += '<div class="stream-note">' + escHtml(item.mode) + ' · ' + (item.apiKeyEnv ? (item.apiKeySet ? 'Key 已就绪' : '缺 ' + item.apiKeyEnv) : '免密钥') + '</div>';
      html += '</button>';
    }
    html += '</div></div></div>';

    html += '<div class="panel"><div class="panel-head"><span class="panel-title">' + (isNew ? '新建模型配置' : (entry ? escHtml(entry.file) : '选择模型配置')) + '</span>';
    if (readonly) html += '<span class="badge warn">示例模板只读，修改后请保存为 *.local.json</span>';
    html += '</div><div class="panel-body"><form id="modelCfgForm" style="display:flex;flex-direction:column;gap:10px;">';

    if (state.cfgMsg) {
      html += '<div class="status-banner ' + escHtml(state.cfgMsg.kind) + '">' + escHtml(state.cfgMsg.text) + '</div>';
    }
    if (state.cfgTestResult) {
      var tr = state.cfgTestResult;
      var tInfo = tr.timeoutMs ? (' · timeout=' + tr.timeoutMs + 'ms') : '';
      if (tr.ok) {
        html += '<div class="status-banner ok">连通性测试成功 (' + tr.latencyMs + 'ms' + tInfo + ') · 模型: ' + escHtml(tr.responseModel || raw.modelId) + ' · 回复: ' + escHtml(tr.preview || '') + '</div>';
      } else {
        html += '<div class="status-banner err">连通性测试失败 (' + (tr.latencyMs || 0) + 'ms' + tInfo + '): ' + escHtml(tr.error || '未知错误') + '</div>';
      }
    }

    html += '<div class="form-grid">';
    html += '<div class="field"><label for="mFile">配置文件名（须以 .local.json 结尾）</label><input id="mFile" type="text" value="' + escHtml(fileValue) + '" required /></div>';
    html += '<div class="field"><label for="mProfileId">profileId</label><input id="mProfileId" type="text" value="' + escHtml(raw.profileId || '') + '" required /></div>';
    html += '<div class="field"><label for="mMode">模式（mode）</label><select id="mMode">';
    html += '<option value="custom"' + (mode === 'custom' ? ' selected' : '') + '>custom（自定义 OpenAI/Anthropic 兼容端点）</option>';
    html += '<option value="builtin"' + (mode === 'builtin' ? ' selected' : '') + '>builtin（内置 Provider 目录）</option>';
    html += '</select></div>';
    html += '<div class="field"><label for="mApi">协议（api，custom 必填）</label><select id="mApi">';
    var apis = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai', 'mistral-conversations', 'azure-openai-responses', 'bedrock-converse-stream'];
    for (var ai = 0; ai < apis.length; ai++) {
      html += '<option value="' + apis[ai] + '"' + ((raw.api || 'openai-completions') === apis[ai] ? ' selected' : '') + '>' + apis[ai] + '</option>';
    }
    html += '</select></div>';
    html += '<div class="field"><label for="mProvider">provider</label><input id="mProvider" type="text" list="builtinProvidersList" value="' + escHtml(raw.provider || '') + '" required /><datalist id="builtinProvidersList">' + buildBuiltinProviderOptions() + '</datalist></div>';
    html += '<div class="field"><label for="mModelId">modelId</label><input id="mModelId" type="text" list="builtinModelsList" value="' + escHtml(raw.modelId || '') + '" required /><datalist id="builtinModelsList">' + buildBuiltinModelOptions(raw.provider || '') + '</datalist></div>';
    html += '<div class="field"><label for="mName">显示名称（name，可选）</label><input id="mName" type="text" value="' + escHtml(raw.name || '') + '" /></div>';
    html += '<div class="field"><label for="mBaseUrl">baseUrl' + (mode === 'custom' ? '（必填）' : '（可选覆盖）') + '</label><input id="mBaseUrl" type="text" value="' + escHtml(raw.baseUrl || '') + '" placeholder="https://api.example.com/v1" /></div>';
    html += '<div class="field"><label for="mCtxWin">contextWindow（custom 必填）</label><input id="mCtxWin" type="number" min="1" step="1" value="' + escHtml(raw.contextWindow != null ? raw.contextWindow : 128000) + '" /></div>';
    html += '<div class="field"><label for="mMaxTokens">maxTokens</label><input id="mMaxTokens" type="number" min="1" step="1" value="' + escHtml(raw.maxTokens != null ? raw.maxTokens : 4096) + '" /></div>';
    html += '<div class="field"><label for="mThinking">thinkingLevel（可选）</label><select id="mThinking">';
    var tLevels = ['', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    for (var tli = 0; tli < tLevels.length; tli++) {
      var lv = tLevels[tli];
      html += '<option value="' + lv + '"' + ((raw.thinkingLevel || '') === lv ? ' selected' : '') + '>' + (lv || '默认（不指定）') + '</option>';
    }
    html += '</select></div>';
    html += '<div class="field"><label for="mTemp">temperature（可选）</label><input id="mTemp" type="number" step="0.05" min="0" max="2" value="' + escHtml(raw.temperature != null ? raw.temperature : '') + '" placeholder="例如 0.2" /></div>';
    html += '<div class="field"><label for="mTimeout">请求超时 timeoutMs（毫秒，作用于运行与连通性测试，留空默认 120000）</label><input id="mTimeout" type="number" min="1000" step="1000" value="' + escHtml(raw.timeoutMs != null ? raw.timeoutMs : '') + '" placeholder="120000（后端排队慢时可设 300000）" /></div>';
    html += '<div class="field" style="justify-content:center;padding-top:16px;"><label class="checkbox-line"><input id="mReasoning" type="checkbox"' + (raw.reasoning ? ' checked' : '') + ' /> 启用 reasoning（custom）</label></div>';
    html += '</div>';

    html += '<div class="cfg-section-title">API Key 凭据（安全隔离至 .env.local，绝不写入 JSON）</div>';
    html += '<div class="form-grid">';
    html += '<div class="field"><label for="mApiKeyEnv">环境变量名（apiKeyEnv，留空表示免密钥） ' + keyBadge + '</label><input id="mApiKeyEnv" type="text" value="' + escHtml(raw.apiKeyEnv || '') + '" placeholder="例如 DEEPSEEK_API_KEY" /></div>';
    html += '<div class="field"><label for="mApiKeyVal">设置 / 更新 API Key（留空保持不变）</label><input id="mApiKeyVal" type="password" autocomplete="new-password" placeholder="粘贴新 Key，保存后立即写入 .env.local 并生效" /></div>';
    html += '</div>';

    html += '<details class="cfg-adv"><summary>高级 JSON 字段（headers / compat / cost，可选）</summary>';
    html += '<div class="form-grid" style="margin-top:8px;">';
    html += '<div class="field full"><label for="mHeaders">headers（JSON 对象）</label><textarea id="mHeaders" placeholder=\'{"X-Custom":"value"}\'>' + escHtml(raw.headers ? JSON.stringify(raw.headers, null, 2) : '') + '</textarea></div>';
    html += '<div class="field"><label for="mCompat">compat（JSON 对象）</label><textarea id="mCompat">' + escHtml(raw.compat ? JSON.stringify(raw.compat, null, 2) : '') + '</textarea></div>';
    html += '<div class="field"><label for="mCost">cost（JSON 对象）</label><textarea id="mCost">' + escHtml(raw.cost ? JSON.stringify(raw.cost, null, 2) : '') + '</textarea></div>';
    html += '</div></details>';

    html += '<div class="cfg-actions">';
    html += '<div class="cfg-actions-group">';
    html += '<button class="btn" type="button" id="btnTestModel"' + (state.cfgTesting ? ' disabled' : '') + '>' + (state.cfgTesting ? '测试中...' : '测试连通性') + '</button>';
    if (state.cfgTesting) {
      html += '<button class="btn btn-danger" type="button" id="btnCancelTestModel">取消测试</button>';
    }
    if (entry && !readonly) {
      html += '<button class="btn btn-danger" type="button" id="btnDeleteModel">删除</button>';
    }
    html += '</div>';
    html += '<div class="cfg-actions-group">';
    html += '<button class="btn btn-primary" type="submit">' + (readonly ? '另存为 .local.json 并生效' : '保存并生效') + '</button>';
    html += '</div></div>';

    html += '</form></div></div></div>';
    return html;
  }

  function readModelFormPayload() {
    var file = document.getElementById('mFile').value.trim();
    var mode = document.getElementById('mMode').value;
    var profile = {
      profileId: document.getElementById('mProfileId').value.trim(),
      mode: mode,
      provider: document.getElementById('mProvider').value.trim(),
      modelId: document.getElementById('mModelId').value.trim()
    };
    var nameVal = document.getElementById('mName').value.trim();
    if (nameVal && mode === 'custom') profile.name = nameVal;
    var baseUrl = document.getElementById('mBaseUrl').value.trim();
    if (baseUrl) profile.baseUrl = baseUrl;
    var apiKeyEnv = document.getElementById('mApiKeyEnv').value.trim();
    if (apiKeyEnv) profile.apiKeyEnv = apiKeyEnv;
    var thinking = document.getElementById('mThinking').value;
    if (thinking) profile.thinkingLevel = thinking;
    var tempRaw = document.getElementById('mTemp').value.trim();
    if (tempRaw !== '') profile.temperature = Number(tempRaw);
    var timeoutRaw = document.getElementById('mTimeout').value.trim();
    if (timeoutRaw !== '') profile.timeoutMs = Number(timeoutRaw);
    var maxTokRaw = document.getElementById('mMaxTokens').value.trim();
    if (maxTokRaw !== '') profile.maxTokens = Number(maxTokRaw);

    if (mode === 'custom') {
      profile.api = document.getElementById('mApi').value;
      profile.contextWindow = Number(document.getElementById('mCtxWin').value || 0);
      profile.maxTokens = Number(document.getElementById('mMaxTokens').value || 0);
      profile.reasoning = document.getElementById('mReasoning').checked;
      var costObj = safeParseOptionalJson(document.getElementById('mCost').value, 'cost');
      if (costObj) profile.cost = costObj;
    }
    var headersObj = safeParseOptionalJson(document.getElementById('mHeaders').value, 'headers');
    if (headersObj) profile.headers = headersObj;
    var compatObj = safeParseOptionalJson(document.getElementById('mCompat').value, 'compat');
    if (compatObj) profile.compat = compatObj;

    var apiKeyValue = document.getElementById('mApiKeyVal').value.trim();
    return { file: file, profile: profile, apiKeyValue: apiKeyValue };
  }

  function renderTasksTab() {
    var tasks = state.configs.tasks || [];
    var localTasks = tasks.filter(function (t) { return !t.readonly; });
    var exampleTasks = tasks.filter(function (t) { return t.readonly; });
    var entry = tasks.find(function (t) { return t.file === state.selectedTaskFile; }) || null;
    var isNew = state.selectedTaskFile === '__new__';
    var readonly = entry ? entry.readonly : false;
    var draftId = state.newDraftTaskId || makeDefaultTaskId();
    var baseTpl = (state.taskTplDraft && state.taskTplDraft.task) || (state.configs.templates && state.configs.templates[0] && state.configs.templates[0].task) || {
      taskId: draftId,
      objective: 'Verify target endpoint behavior.',
      target: { name: draftId, endpoints: ['http://host.docker.internal:8080'], notes: '' },
      sandbox: {
        containerMode: 'ephemeral',
        image: 'drink-kali-slim:latest',
        network: 'bridge',
        addHostGateway: true,
        commandTimeoutSec: 90,
        memoryMb: 2048,
        cpus: 2,
        pidsLimit: 256,
        keepContainer: false,
        truncation: { enabled: true, maxLines: 120, headLines: 50, tailLines: 50, maxBytes: 24576 }
      },
      budget: { maxWallTimeSec: 900, stepBashBudget: 15 }
    };
    var raw = entry ? entry.raw : {
      taskId: draftId,
      objective: baseTpl.objective || 'Verify target endpoint behavior.',
      target: {
        name: draftId,
        endpoints: (baseTpl.target && baseTpl.target.endpoints) || ['http://host.docker.internal:8080'],
        notes: (baseTpl.target && baseTpl.target.notes) || ''
      },
      sandbox: baseTpl.sandbox || {
        containerMode: 'ephemeral',
        image: 'drink-kali-slim:latest',
        network: 'bridge',
        addHostGateway: true,
        commandTimeoutSec: 90,
        memoryMb: 2048,
        cpus: 2,
        pidsLimit: 256,
        keepContainer: false,
        truncation: { enabled: true, maxLines: 120, headLines: 50, tailLines: 50, maxBytes: 24576 }
      },
      budget: baseTpl.budget || { maxWallTimeSec: 900, stepBashBudget: 15 }
    };
    var sb = raw.sandbox || {};
    var tr = sb.truncation || {};
    var bg = raw.budget || {};
    var tgt = raw.target || {};
    var fileValue = isNew
      ? slugToLocalFile(draftId, 'task')
      : (entry ? (readonly ? suggestLocalFilename(entry.file) : entry.file) : slugToLocalFile(draftId, 'task'));

    var html = '<div class="cfg-layout">';
    html += '<div class="panel"><div class="panel-head"><span class="panel-title">任务配置 (' + localTasks.length + ')</span>';
    html += '<button class="btn btn-primary" type="button" id="btnNewTask">+ 新建任务</button></div>';
    html += '<div class="panel-body"><div class="cfg-list">';
    html += '<div class="cfg-section-title" style="margin-top:0;">独立任务配置（*.local.json）</div>';
    if (!localTasks.length) {
      html += '<div class="muted" style="padding:10px 4px;text-align:center;font-size:11.5px;">暂无独立任务配置<br/>点击“+ 新建任务”或从“+ 新建运行”自动保存</div>';
    }
    for (var i = 0; i < localTasks.length; i++) {
      var item = localTasks[i];
      html += '<button type="button" class="cfg-item' + (state.selectedTaskFile === item.file ? ' active' : '') + '" data-select-task="' + escHtml(item.file) + '">';
      html += '<div class="cfg-item-top"><span class="cfg-item-name" title="' + escHtml(item.file) + '">' + escHtml(item.file) + '</span>';
      html += '<span class="badge ok">独立</span></div>';
      html += '<div class="stream-note">' + escHtml(item.taskId) + '</div>';
      html += '<div class="stream-note">' + escHtml((item.target && item.target.endpoints ? item.target.endpoints[0] : '') || '') + '</div>';
      html += '</button>';
    }
    if (exampleTasks.length > 0) {
      html += '<div class="cfg-section-title" style="margin-top:10px;">只读示例模板（*.example.json）</div>';
      for (var ei = 0; ei < exampleTasks.length; ei++) {
        var eItem = exampleTasks[ei];
        html += '<button type="button" class="cfg-item' + (state.selectedTaskFile === eItem.file ? ' active' : '') + '" data-select-task="' + escHtml(eItem.file) + '">';
        html += '<div class="cfg-item-top"><span class="cfg-item-name" title="' + escHtml(eItem.file) + '">' + escHtml(eItem.file) + '</span>';
        html += '<span class="badge">模板只读</span></div>';
        html += '<div class="stream-note">' + escHtml(eItem.taskId) + '</div>';
        html += '</button>';
      }
    }
    html += '</div></div></div>';

    html += '<div class="panel"><div class="panel-head"><span class="panel-title">' + (isNew ? '新建独立任务配置' : (entry ? escHtml(entry.file) : '选择任务配置')) + '</span>';
    html += '<div class="tabs">';
    html += '<button type="button" class="tab' + (state.taskEditorMode === 'form' ? ' active' : '') + '" data-task-mode="form">表单模式</button>';
    html += '<button type="button" class="tab' + (state.taskEditorMode === 'json' ? ' active' : '') + '" data-task-mode="json">JSON 模式</button>';
    html += '</div></div><div class="panel-body"><form id="taskCfgForm" style="display:flex;flex-direction:column;gap:10px;">';

    if (isNew && state.configs.templates && state.configs.templates.length > 0) {
      var curTplId = (state.taskTplDraft && state.taskTplDraft.id) || state.configs.templates[0].id;
      html += '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--border);border-radius:7px;background:var(--bg);">';
      html += '<span class="stream-note" style="font-weight:600;color:var(--text-dim);">套用模板预设</span>';
      html += '<select id="tApplyTpl" style="flex:1;min-width:180px;background:var(--bg-elev);border:1px solid var(--border-strong);border-radius:6px;padding:4px 8px;">';
      for (var tpi = 0; tpi < state.configs.templates.length; tpi++) {
        var tp = state.configs.templates[tpi];
        html += '<option value="' + escHtml(tp.id) + '"' + (tp.id === curTplId ? ' selected' : '') + '>' + escHtml(tp.name) + '</option>';
      }
      html += '</select>';
      html += '<button type="button" class="btn" id="btnApplyTaskTpl">应用模板</button>';
      html += '</div>';
    }
    if (readonly) {
      html += '<div class="status-banner info">当前为仓库示例模板（只读）。编辑后点击保存会另存为独立的 *.local.json（已 gitignore）。</div>';
    }
    if (state.cfgMsg) {
      html += '<div class="status-banner ' + escHtml(state.cfgMsg.kind) + '">' + escHtml(state.cfgMsg.text) + '</div>';
    }

    html += '<div class="field"><label for="tFile">独立配置文件名（随 taskId 自动生成，须以 .local.json 结尾）</label><input id="tFile" type="text" value="' + escHtml(fileValue) + '" required /></div>';

    if (state.taskEditorMode === 'json') {
      html += '<div class="field"><label for="tRawJson">完整 TaskConfig JSON</label><textarea id="tRawJson" style="min-height:360px;">' + escHtml(JSON.stringify(raw, null, 2)) + '</textarea></div>';
    } else {
      html += '<div class="cfg-section-title">基础目标</div>';
      html += '<div class="form-grid">';
      html += '<div class="field"><label for="tTaskId">taskId</label><input id="tTaskId" type="text" value="' + escHtml(raw.taskId || '') + '" required /></div>';
      html += '<div class="field"><label for="tTargetName">target.name</label><input id="tTargetName" type="text" value="' + escHtml(tgt.name || '') + '" required /></div>';
      html += '<div class="field full"><label for="tEndpoints">target.endpoints（每行或逗号分隔）</label><textarea id="tEndpoints" required>' + escHtml((tgt.endpoints || []).join('\n')) + '</textarea></div>';
      html += '<div class="field full"><label for="tObjective">objective</label><textarea id="tObjective" required>' + escHtml(raw.objective || '') + '</textarea></div>';
      html += '<div class="field full"><label for="tNotes">target.notes（可选）</label><input id="tNotes" type="text" value="' + escHtml(tgt.notes || '') + '" /></div>';
      html += '<div class="field full"><label for="tTags">tags（可选，逗号分隔）</label><input id="tTags" type="text" value="' + escHtml((raw.tags || []).join(', ')) + '" /></div>';
      html += '</div>';

      html += '<div class="cfg-section-title">预算控制</div>';
      html += '<div class="form-grid">';
      html += '<div class="field"><label for="tMaxWall">maxWallTimeSec（秒，0 = 不限时）</label><input id="tMaxWall" type="number" min="0" value="' + escHtml(bg.maxWallTimeSec != null ? bg.maxWallTimeSec : 900) + '" /></div>';
      html += '<div class="field"><label for="tStepBash">stepBashBudget（V1 每步预算，默认 15）</label><input id="tStepBash" type="number" min="1" value="' + escHtml(bg.stepBashBudget != null ? bg.stepBashBudget : 15) + '" /></div>';
      html += '<div class="field"><label for="tMaxBash">maxTotalBashCalls（留空不限）</label><input id="tMaxBash" type="number" min="1" value="' + escHtml(bg.maxTotalBashCalls != null ? bg.maxTotalBashCalls : '') + '" placeholder="留空不限" /></div>';
      html += '<div class="field"><label for="tMaxRounds">maxOuterRounds（留空不限）</label><input id="tMaxRounds" type="number" min="1" value="' + escHtml(bg.maxOuterRounds != null ? bg.maxOuterRounds : '') + '" placeholder="留空不限" /></div>';
      html += '<div class="field"><label for="tMaxTokens">maxTotalTokens（留空不限）</label><input id="tMaxTokens" type="number" min="1" value="' + escHtml(bg.maxTotalTokens != null ? bg.maxTotalTokens : '') + '" placeholder="留空不限" /></div>';
      html += '</div>';

      html += '<div class="cfg-section-title">Docker 沙箱与输出截断</div>';
      html += '<div class="form-grid">';
      html += '<div class="field"><label for="tImage">sandbox.image</label><input id="tImage" type="text" value="' + escHtml(sb.image || 'drink-kali-slim:latest') + '" /></div>';
      html += '<div class="field"><label for="tContainerMode">containerMode</label><select id="tContainerMode">';
      html += '<option value="ephemeral"' + ((sb.containerMode || 'ephemeral') === 'ephemeral' ? ' selected' : '') + '>ephemeral（每次新建）</option>';
      html += '<option value="attach"' + (sb.containerMode === 'attach' ? ' selected' : '') + '>attach（复用已有容器）</option>';
      html += '</select></div>';
      html += '<div class="field"><label for="tAttach">attachContainer（仅 attach 模式）</label><input id="tAttach" type="text" value="' + escHtml(sb.attachContainer || '') + '" /></div>';
      html += '<div class="field"><label for="tNetwork">network</label><input id="tNetwork" type="text" value="' + escHtml(sb.network || 'bridge') + '" /></div>';
      html += '<div class="field"><label for="tCmdTimeout">commandTimeoutSec</label><input id="tCmdTimeout" type="number" min="1" value="' + escHtml(sb.commandTimeoutSec != null ? sb.commandTimeoutSec : 90) + '" /></div>';
      html += '<div class="field"><label for="tMem">memoryMb</label><input id="tMem" type="number" min="64" value="' + escHtml(sb.memoryMb != null ? sb.memoryMb : 2048) + '" /></div>';
      html += '<div class="field"><label for="tCpus">cpus</label><input id="tCpus" type="number" min="0.1" step="0.5" value="' + escHtml(sb.cpus != null ? sb.cpus : 2) + '" /></div>';
      html += '<div class="field"><label for="tPids">pidsLimit</label><input id="tPids" type="number" min="16" value="' + escHtml(sb.pidsLimit != null ? sb.pidsLimit : 256) + '" /></div>';
      html += '<div class="field"><label for="tMaxLines">截断阈值 maxLines</label><input id="tMaxLines" type="number" min="10" value="' + escHtml(tr.maxLines != null ? tr.maxLines : 120) + '" /></div>';
      html += '<div class="field"><label for="tMaxBytes">截断阈值 maxBytes</label><input id="tMaxBytes" type="number" min="512" value="' + escHtml(tr.maxBytes != null ? tr.maxBytes : 24576) + '" /></div>';
      html += '<div class="field full"><div style="display:flex;gap:16px;flex-wrap:wrap;">';
      html += '<label class="checkbox-line"><input id="tHostGw" type="checkbox"' + (sb.addHostGateway !== false ? ' checked' : '') + ' /> addHostGateway</label>';
      html += '<label class="checkbox-line"><input id="tKeep" type="checkbox"' + (sb.keepContainer ? ' checked' : '') + ' /> keepContainer</label>';
      html += '<label class="checkbox-line"><input id="tTruncEnabled" type="checkbox"' + (tr.enabled !== false ? ' checked' : '') + ' /> 启用长输出截断</label>';
      html += '</div></div></div>';

      var tc = raw.capabilities || {};
      var kbVal = (tc.kb && typeof tc.kb.enabled === 'boolean') ? String(tc.kb.enabled) : 'inherit';
      var skVal = (tc.skills && typeof tc.skills.enabled === 'boolean') ? String(tc.skills.enabled) : 'inherit';
      var wfVal = (tc.webFetch && typeof tc.webFetch.enabled === 'boolean') ? String(tc.webFetch.enabled) : 'inherit';
      var wsVal = (tc.webSearch && typeof tc.webSearch.enabled === 'boolean') ? String(tc.webSearch.enabled) : 'inherit';
      function capTriOpts(v) {
        return '<option value="inherit"' + (v === 'inherit' ? ' selected' : '') + '>继承项目默认</option>'
          + '<option value="true"' + (v === 'true' ? ' selected' : '') + '>启用</option>'
          + '<option value="false"' + (v === 'false' ? ' selected' : '') + '>关闭</option>';
      }
      html += '<div class="cfg-section-title">扩展能力覆盖（KB / Skills / WebFetch / WebSearch）</div>';
      html += '<div class="form-grid">';
      html += '<div class="field"><label for="tCapKb">本地知识库 (KB)</label><select id="tCapKb">' + capTriOpts(kbVal) + '</select></div>';
      html += '<div class="field"><label for="tCapSkills">Skills</label><select id="tCapSkills">' + capTriOpts(skVal) + '</select></div>';
      html += '<div class="field"><label for="tCapWebFetch">WebFetch</label><select id="tCapWebFetch">' + capTriOpts(wfVal) + '</select></div>';
      html += '<div class="field"><label for="tCapWebSearch">WebSearch</label><select id="tCapWebSearch">' + capTriOpts(wsVal) + '</select></div>';
      html += '</div>';
    }

    html += '<div class="cfg-actions">';
    html += '<div class="cfg-actions-group">';
    if (entry && !readonly) {
      html += '<button class="btn btn-danger" type="button" id="btnDeleteTask">删除</button>';
    }
    html += '</div><div class="cfg-actions-group">';
    html += '<button class="btn btn-primary" type="submit">' + (readonly ? '另存为 .local.json 并生效' : '保存并生效') + '</button>';
    html += '</div></div>';
    html += '</form></div></div></div>';
    return html;
  }

  function readTaskFormPayload() {
    var file = document.getElementById('tFile').value.trim();
    if (state.taskEditorMode === 'json') {
      var parsed = safeParseOptionalJson(document.getElementById('tRawJson').value, 'TaskConfig');
      if (!parsed) throw new Error('JSON 不能为空');
      return { file: file, task: parsed };
    }
    var eps = document.getElementById('tEndpoints').value.split(/[\r\n,]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var notes = document.getElementById('tNotes').value.trim();
    var tags = document.getElementById('tTags').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var budget = {
      maxWallTimeSec: document.getElementById('tMaxWall').value !== '' ? Number(document.getElementById('tMaxWall').value) : 900,
      stepBashBudget: Number(document.getElementById('tStepBash').value || 15)
    };
    var maxBash = document.getElementById('tMaxBash').value.trim();
    if (maxBash) budget.maxTotalBashCalls = Number(maxBash);
    var maxRounds = document.getElementById('tMaxRounds').value.trim();
    if (maxRounds) budget.maxOuterRounds = Number(maxRounds);
    var maxTokens = document.getElementById('tMaxTokens').value.trim();
    if (maxTokens) budget.maxTotalTokens = Number(maxTokens);

    var sandbox = {
      containerMode: document.getElementById('tContainerMode').value,
      image: document.getElementById('tImage').value.trim(),
      network: document.getElementById('tNetwork').value.trim() || 'bridge',
      addHostGateway: document.getElementById('tHostGw').checked,
      commandTimeoutSec: Number(document.getElementById('tCmdTimeout').value || 90),
      memoryMb: Number(document.getElementById('tMem').value || 2048),
      cpus: Number(document.getElementById('tCpus').value || 2),
      pidsLimit: Number(document.getElementById('tPids').value || 256),
      keepContainer: document.getElementById('tKeep').checked,
      truncation: {
        enabled: document.getElementById('tTruncEnabled').checked,
        maxLines: Number(document.getElementById('tMaxLines').value || 120),
        headLines: 50,
        tailLines: 50,
        maxBytes: Number(document.getElementById('tMaxBytes').value || 24576)
      }
    };
    var attach = document.getElementById('tAttach').value.trim();
    if (attach) sandbox.attachContainer = attach;

    var task = {
      taskId: document.getElementById('tTaskId').value.trim(),
      objective: document.getElementById('tObjective').value.trim(),
      target: {
        name: document.getElementById('tTargetName').value.trim(),
        endpoints: eps
      },
      sandbox: sandbox,
      budget: budget
    };
    var taskCaps = {};
    var vKb = document.getElementById('tCapKb').value;
    var vSk = document.getElementById('tCapSkills').value;
    var vWf = document.getElementById('tCapWebFetch').value;
    var vWs = document.getElementById('tCapWebSearch').value;
    if (vKb !== 'inherit') taskCaps.kb = { enabled: vKb === 'true' };
    if (vSk !== 'inherit') taskCaps.skills = { enabled: vSk === 'true' };
    if (vWf !== 'inherit') taskCaps.webFetch = { enabled: vWf === 'true' };
    if (vWs !== 'inherit') taskCaps.webSearch = { enabled: vWs === 'true' };
    if (Object.keys(taskCaps).length > 0) task.capabilities = taskCaps;
    if (notes) task.target.notes = notes;
    if (tags.length > 0) task.tags = tags;
    return { file: file, task: task };
  }

  function renderSecretsTab() {
    var secrets = state.configs.secrets || [];
    var html = '<div class="panel"><div class="panel-head"><span class="panel-title">密钥环境变量（实时同步至进程与 .env.local）</span>';
    html += '<span class="stream-note">' + escHtml(state.configs.envFile || '.env.local') + '</span></div>';
    html += '<div class="panel-body" style="display:flex;flex-direction:column;gap:12px;">';
    if (state.cfgMsg) {
      html += '<div class="status-banner ' + escHtml(state.cfgMsg.kind) + '">' + escHtml(state.cfgMsg.text) + '</div>';
    }
    html += '<table class="secret-table"><thead><tr><th>环境变量名</th><th>状态 / 脱敏值</th><th>来源</th><th>更新值</th><th>操作</th></tr></thead><tbody>';
    if (!secrets.length) {
      html += '<tr><td colspan="5" class="muted">当前模型配置未引用任何环境变量密钥</td></tr>';
    }
    for (var i = 0; i < secrets.length; i++) {
      var s = secrets[i];
      var srcText = s.source === 'env_local' ? '.env.local' : (s.source === 'process_env' ? '系统环境变量' : '未设置');
      html += '<tr>';
      html += '<td style="font-family:var(--mono);font-weight:600;">' + escHtml(s.envVar) + '</td>';
      html += '<td>' + (s.isSet ? ('<span class="badge ok">' + escHtml(s.maskedPreview || '***') + '</span>') : '<span class="badge warn">未设置</span>') + '</td>';
      html += '<td class="stream-note">' + escHtml(srcText) + '</td>';
      html += '<td><input class="secret-input" type="password" autocomplete="new-password" data-secret-input="' + escHtml(s.envVar) + '" placeholder="输入新值覆盖" /></td>';
      html += '<td><div style="display:flex;gap:6px;"><button type="button" class="btn btn-primary" data-save-secret="' + escHtml(s.envVar) + '">保存</button>';
      if (s.inEnvLocal || s.isSet) {
        html += '<button type="button" class="btn btn-danger" data-clear-secret="' + escHtml(s.envVar) + '">清除</button>';
      }
      html += '</div></td></tr>';
    }
    html += '<tr>';
    html += '<td><input class="secret-input" type="text" id="newSecretName" placeholder="NEW_API_KEY" /></td>';
    html += '<td colspan="2" class="stream-note">添加新环境变量</td>';
    html += '<td><input class="secret-input" type="password" autocomplete="new-password" id="newSecretVal" placeholder="粘贴密钥值" /></td>';
    html += '<td><button type="button" class="btn btn-primary" id="btnAddSecret">添加</button></td>';
    html += '</tr>';
    html += '</tbody></table></div></div>';
    return html;
  }

  function reloadCapabilities(after) {
    return fetchJson('/api/capabilities').then(function (data) {
      state.capData = data;
      if (state.configs) {
        state.configs.capabilities = {
          project: data.project,
          resolved: data.resolved,
          kbDocsCount: (data.kbDocs || []).length,
          skillsCount: (data.skills || []).length
        };
      }
      if (after) after(data);
    });
  }

  function renderCapabilitiesTab() {
    var cd = state.capData || { project: {}, resolved: {}, kbDocs: [], skills: [] };
    var res = cd.resolved || {};
    var kb = res.kb || { enabled: false, dir: 'knowledge', maxResults: 5 };
    var sk = res.skills || { enabled: false, dir: 'skills', allowed: [] };
    var wf = res.webFetch || { enabled: false, timeoutSec: 20, maxBytes: 262144, allowDomains: [], denyDomains: [], allowPrivateHosts: false };
    var ws = res.webSearch || { enabled: false, provider: 'bing_rss', maxResults: 6, timeoutSec: 20 };
    var kbDocs = cd.kbDocs || [];
    var skills = cd.skills || [];

    var html = '<div style="display:flex;flex-direction:column;gap:12px;">';
    if (state.cfgMsg) {
      html += '<div class="status-banner ' + escHtml(state.cfgMsg.kind) + '">' + escHtml(state.cfgMsg.text) + '</div>';
    }

    // 1. Project defaults form
    html += '<div class="panel"><div class="panel-head"><span class="panel-title">项目默认开关与参数（' + escHtml(cd.file || 'capabilities.local.json') + '）</span>';
    html += '<span class="stream-note">全部默认关闭 · 可在单个任务或新建运行弹窗中独立覆盖</span></div>';
    html += '<div class="panel-body"><form id="capCfgForm" style="display:flex;flex-direction:column;gap:12px;">';
    html += '<div class="form-grid">';

    html += '<div class="field"><label class="checkbox-line"><input id="capKbEnabled" type="checkbox"' + (kb.enabled ? ' checked' : '') + ' /> 启用本地知识库 (KB)</label></div>';
    html += '<div class="field"><label class="checkbox-line"><input id="capSkillsEnabled" type="checkbox"' + (sk.enabled ? ' checked' : '') + ' /> 启用 Skills</label></div>';
    html += '<div class="field"><label for="capKbDir">知识库目录 (kb.dir)</label><input id="capKbDir" type="text" value="' + escHtml(kb.dir || 'knowledge') + '" /></div>';
    html += '<div class="field"><label for="capKbMaxResults">检索返回数 (kb.maxResults)</label><input id="capKbMaxResults" type="number" min="1" max="50" value="' + escHtml(kb.maxResults != null ? kb.maxResults : 5) + '" /></div>';
    html += '<div class="field"><label for="capSkillsDir">Skills 目录 (skills.dir)</label><input id="capSkillsDir" type="text" value="' + escHtml(sk.dir || 'skills') + '" /></div>';
    html += '<div class="field"><label for="capSkillsAllowed">允许的 Skills（逗号分隔，留空=全部）</label><input id="capSkillsAllowed" type="text" value="' + escHtml((sk.allowed || []).join(', ')) + '" placeholder="留空则暴露全部 Skill" /></div>';

    html += '<div class="field"><label class="checkbox-line"><input id="capWfEnabled" type="checkbox"' + (wf.enabled ? ' checked' : '') + ' /> 启用 WebFetch（宿主机抓取 URL）</label></div>';
    html += '<div class="field"><label class="checkbox-line"><input id="capWfPrivate" type="checkbox"' + (wf.allowPrivateHosts ? ' checked' : '') + ' /> 允许内网/回环地址（默认关，防 SSRF）</label></div>';
    html += '<div class="field"><label for="capWfTimeout">WebFetch 超时（秒）</label><input id="capWfTimeout" type="number" min="1" max="180" value="' + escHtml(wf.timeoutSec != null ? wf.timeoutSec : 20) + '" /></div>';
    html += '<div class="field"><label for="capWfMaxBytes">WebFetch 最大字节数</label><input id="capWfMaxBytes" type="number" min="1024" max="5242880" value="' + escHtml(wf.maxBytes != null ? wf.maxBytes : 262144) + '" /></div>';
    html += '<div class="field"><label for="capWfAllow">域名白名单（逗号分隔，留空不限）</label><input id="capWfAllow" type="text" value="' + escHtml((wf.allowDomains || []).join(', ')) + '" /></div>';
    html += '<div class="field"><label for="capWfDeny">域名黑名单（逗号分隔）</label><input id="capWfDeny" type="text" value="' + escHtml((wf.denyDomains || []).join(', ')) + '" /></div>';

    html += '<div class="field"><label class="checkbox-line"><input id="capWsEnabled" type="checkbox"' + (ws.enabled ? ' checked' : '') + ' /> 启用 WebSearch（宿主机检索）</label></div>';
    html += '<div class="field"><label for="capWsProvider">搜索源 (webSearch.provider)</label><select id="capWsProvider">';
    var wsProviders = [['bing_rss', 'Bing RSS (cn.bing.com)'], ['duckduckgo_html', 'DuckDuckGo HTML'], ['github_code', 'GitHub Repositories API'], ['custom_json', '自定义 JSON 接口']];
    for (var wpi = 0; wpi < wsProviders.length; wpi++) {
      var wp = wsProviders[wpi];
      html += '<option value="' + wp[0] + '"' + ((ws.provider || 'bing_rss') === wp[0] ? ' selected' : '') + '>' + wp[1] + '</option>';
    }
    html += '</select></div>';
    html += '<div class="field"><label for="capWsMaxResults">搜索返回数 (maxResults)</label><input id="capWsMaxResults" type="number" min="1" max="25" value="' + escHtml(ws.maxResults != null ? ws.maxResults : 6) + '" /></div>';
    html += '<div class="field"><label for="capWsTimeout">搜索超时（秒）</label><input id="capWsTimeout" type="number" min="1" max="120" value="' + escHtml(ws.timeoutSec != null ? ws.timeoutSec : 20) + '" /></div>';
    html += '<div class="field"><label for="capWsEndpoint">自定义搜索 URL（含 {query}，可选）</label><input id="capWsEndpoint" type="text" value="' + escHtml(ws.customEndpoint || '') + '" placeholder="https://example.com/search?q={query}" /></div>';
    html += '<div class="field"><label for="capWsKeyEnv">可选 Token 环境变量名 (apiKeyEnv)</label><input id="capWsKeyEnv" type="text" value="' + escHtml(ws.apiKeyEnv || '') + '" placeholder="例如：GITHUB_TOKEN" /></div>';

    html += '</div><div class="cfg-actions"><div class="cfg-actions-group"></div><div class="cfg-actions-group">';
    html += '<button class="btn btn-primary" type="submit">保存项目默认配置</button></div></div></form></div></div>';

    // 2. Local KB Manager + Live BM25 Search
    html += '<div class="cfg-layout">';
    html += '<div class="panel"><div class="panel-head"><span class="panel-title">本地知识库文档 (' + kbDocs.length + ')</span>';
    html += '<button class="btn btn-primary" type="button" id="btnNewKbDoc">+ 新建文档</button></div>';
    html += '<div class="panel-body"><div class="cfg-list">';
    if (!kbDocs.length) {
      html += '<div class="muted" style="padding:10px 4px;text-align:center;font-size:11.5px;">暂无 .md / .txt 文档</div>';
    }
    for (var ki = 0; ki < kbDocs.length; ki++) {
      var kd = kbDocs[ki];
      html += '<button type="button" class="cfg-item' + (!state.kbDraftNew && state.selectedKbPath === kd.relPath ? ' active' : '') + '" data-select-kb="' + escHtml(kd.relPath) + '">';
      html += '<div class="cfg-item-top"><span class="cfg-item-name" title="' + escHtml(kd.relPath) + '">' + escHtml(kd.relPath) + '</span><span class="badge">' + kd.lineCount + ' 行</span></div>';
      html += '<div class="stream-note">' + escHtml(kd.title || '') + '</div></button>';
    }
    html += '</div></div></div>';

    html += '<div class="panel"><div class="panel-head"><span class="panel-title">' + (state.kbDraftNew ? '新建知识库文档' : (state.selectedKbPath ? escHtml(state.selectedKbPath) : '选择文档编辑或测试检索')) + '</span></div>';
    html += '<div class="panel-body" style="display:flex;flex-direction:column;gap:10px;">';
    html += '<div style="display:flex;gap:8px;align-items:center;"><input id="kbSearchInput" type="text" style="flex:1;background:var(--bg);border:1px solid var(--border-strong);border-radius:6px;padding:6px 9px;color:var(--text);" placeholder="输入中英文关键词测试本地 BM25 检索..." value="' + escHtml(state.kbSearchQuery || '') + '" />';
    html += '<button class="btn" type="button" id="btnTestKbSearch">检索测试</button></div>';
    if (state.kbSearchHits !== null) {
      html += '<div style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px;display:flex;flex-direction:column;gap:6px;font-size:11.5px;">';
      if (!state.kbSearchHits.length) {
        html += '<div class="muted">无匹配结果</div>';
      } else {
        for (var hi = 0; hi < state.kbSearchHits.length; hi++) {
          var hit = state.kbSearchHits[hi];
          html += '<div><strong>' + (hi + 1) + '. ' + escHtml(hit.relPath) + '</strong> <span class="stream-note">(lines ' + hit.startLine + '-' + hit.endLine + ', score=' + hit.score + ')</span>';
          html += '<div class="stream-note">' + escHtml(hit.heading) + '</div></div>';
        }
      }
      html += '</div>';
    }
    if (state.kbDraftNew || state.selectedKbPath) {
      html += '<form id="kbDocForm" style="display:flex;flex-direction:column;gap:8px;">';
      html += '<div class="field"><label for="kbDocPath">相对路径（须为 .md / .markdown / .txt）</label><input id="kbDocPath" type="text" value="' + escHtml(state.kbDraftNew ? 'notes/new-note.md' : state.selectedKbPath) + '" required /></div>';
      html += '<div class="field"><label for="kbDocContent">文档内容</label><textarea id="kbDocContent" style="min-height:220px;">' + escHtml(state.kbDraftContent || '') + '</textarea></div>';
      html += '<div class="cfg-actions"><div class="cfg-actions-group">';
      if (!state.kbDraftNew && state.selectedKbPath) {
        html += '<button class="btn btn-danger" type="button" id="btnDeleteKbDoc">删除文档</button>';
      }
      html += '</div><div class="cfg-actions-group"><button class="btn btn-primary" type="submit">保存文档</button></div></div></form>';
    }
    html += '</div></div></div>';

    // 3. Local Skills Manager
    html += '<div class="cfg-layout">';
    html += '<div class="panel"><div class="panel-head"><span class="panel-title">本地 Skills (' + skills.length + ')</span>';
    html += '<button class="btn btn-primary" type="button" id="btnNewSkill">+ 新建 Skill</button></div>';
    html += '<div class="panel-body"><div class="cfg-list">';
    if (!skills.length) {
      html += '<div class="muted" style="padding:10px 4px;text-align:center;font-size:11.5px;">暂无 Skill（需包含 SKILL.md）</div>';
    }
    for (var si = 0; si < skills.length; si++) {
      var skItem = skills[si];
      html += '<button type="button" class="cfg-item' + (!state.skillDraftNew && state.selectedSkillName === skItem.name ? ' active' : '') + '" data-select-skill="' + escHtml(skItem.name) + '">';
      html += '<div class="cfg-item-top"><span class="cfg-item-name" title="' + escHtml(skItem.name) + '">' + escHtml(skItem.name) + '</span><span class="badge">' + ((skItem.resourceFiles || []).length) + ' 附件</span></div>';
      html += '<div class="stream-note">' + escHtml(skItem.description || '') + '</div></button>';
    }
    html += '</div></div></div>';

    html += '<div class="panel"><div class="panel-head"><span class="panel-title">' + (state.skillDraftNew ? '新建 Skill' : (state.selectedSkillName ? escHtml(state.selectedSkillName + '/SKILL.md') : '选择 Skill 编辑')) + '</span></div>';
    html += '<div class="panel-body">';
    if (state.skillDraftNew || state.selectedSkillName) {
      html += '<form id="skillForm" style="display:flex;flex-direction:column;gap:8px;">';
      html += '<div class="field"><label for="skillNameInput">Skill 名称（目录名）</label><input id="skillNameInput" type="text" value="' + escHtml(state.skillDraftNew ? 'custom-skill' : state.selectedSkillName) + '" required /></div>';
      html += '<div class="field"><label for="skillContentInput">SKILL.md 内容（含 YAML frontmatter name/description）</label><textarea id="skillContentInput" style="min-height:220px;">' + escHtml(state.skillDraftContent || '') + '</textarea></div>';
      html += '<div class="cfg-actions"><div class="cfg-actions-group">';
      if (!state.skillDraftNew && state.selectedSkillName) {
        html += '<button class="btn btn-danger" type="button" id="btnDeleteSkill">删除 Skill</button>';
      }
      html += '</div><div class="cfg-actions-group"><button class="btn btn-primary" type="submit">保存 Skill</button></div></div></form>';
    } else {
      html += '<div class="muted" style="padding:18px;text-align:center;font-size:12px;">点击左侧任意 Skill 查看或编辑 SKILL.md，或点击“+ 新建 Skill”。</div>';
    }
    html += '</div></div></div>';

    html += '</div>';
    return html;
  }

  function renderConfigCenter() {
    syncMainScrollMode();
    var container = document.getElementById('mainScroll');
    var html = '<div class="cfg-shell">';
    html += '<div class="cfg-head"><div><h1>配置中心</h1><div class="header-sub">所有改动写入 gitignored 的 *.local.json / .env.local，保存后立即对新运行生效，无需重启。</div></div>';
    html += '<div class="tabs">';
    html += '<button type="button" class="tab' + (state.cfgTab === 'models' ? ' active' : '') + '" data-cfg-tab="models">后端模型</button>';
    html += '<button type="button" class="tab' + (state.cfgTab === 'tasks' ? ' active' : '') + '" data-cfg-tab="tasks">任务与沙箱</button>';
    html += '<button type="button" class="tab' + (state.cfgTab === 'capabilities' ? ' active' : '') + '" data-cfg-tab="capabilities">能力与知识库</button>';
    html += '<button type="button" class="tab' + (state.cfgTab === 'secrets' ? ' active' : '') + '" data-cfg-tab="secrets">密钥环境变量</button>';
    html += '</div></div>';

    if (state.cfgTab === 'models') html += renderModelsTab();
    else if (state.cfgTab === 'tasks') html += renderTasksTab();
    else if (state.cfgTab === 'capabilities') html += renderCapabilitiesTab();
    else html += renderSecretsTab();

    html += '</div>';
    container.innerHTML = html;

    var tabBtns = container.querySelectorAll('[data-cfg-tab]');
    for (var i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', function () {
        state.cfgTab = this.getAttribute('data-cfg-tab');
        state.cfgMsg = null;
        state.cfgTestResult = null;
        if (state.cfgTab === 'capabilities' && !state.capData) {
          reloadCapabilities().finally(renderConfigCenter);
          return;
        }
        renderConfigCenter();
      });
    }

    // Model tab bindings
    var btnNewModel = document.getElementById('btnNewModel');
    if (btnNewModel) btnNewModel.addEventListener('click', function () {
      state.selectedModelFile = '__new__';
      state.newDraftModelId = makeDefaultModelId();
      state.draftFileManual = false;
      state.cfgMsg = null;
      state.cfgTestResult = null;
      renderConfigCenter();
    });
    var mProfileIdEl = document.getElementById('mProfileId');
    var mFileEl = document.getElementById('mFile');
    if (state.selectedModelFile === '__new__' && mProfileIdEl && mFileEl) {
      mFileEl.addEventListener('input', function () { state.draftFileManual = true; });
      mProfileIdEl.addEventListener('input', function () {
        state.newDraftModelId = this.value.trim();
        if (!state.draftFileManual) {
          mFileEl.value = slugToLocalFile(this.value, 'model');
        }
      });
    }
    var selModels = container.querySelectorAll('[data-select-model]');
    for (var mi = 0; mi < selModels.length; mi++) {
      selModels[mi].addEventListener('click', function () {
        state.selectedModelFile = this.getAttribute('data-select-model');
        state.cfgMsg = null;
        state.cfgTestResult = null;
        renderConfigCenter();
      });
    }
    var mProviderEl = document.getElementById('mProvider');
    if (mProviderEl) {
      mProviderEl.addEventListener('input', function () {
        var dl = document.getElementById('builtinModelsList');
        if (dl) dl.innerHTML = buildBuiltinModelOptions(this.value.trim());
      });
    }
    var btnCancelTestModel = document.getElementById('btnCancelTestModel');
    if (btnCancelTestModel) {
      btnCancelTestModel.addEventListener('click', function () {
        if (state.cfgTestAbort) {
          state.cfgTestAbort.abort();
        }
      });
    }
    var btnTestModel = document.getElementById('btnTestModel');
    if (btnTestModel) {
      btnTestModel.addEventListener('click', function () {
        try {
          var p = readModelFormPayload();
          if (state.cfgTestAbort) {
            state.cfgTestAbort.abort();
          }
          var ac = new AbortController();
          state.cfgTestAbort = ac;
          state.cfgTesting = true;
          state.cfgMsg = null;
          state.cfgTestResult = null;
          renderConfigCenter();
          fetchJson('/api/configs/models/test', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ profile: p.profile, inlineApiKey: p.apiKeyValue || undefined }),
            signal: ac.signal
          }).then(function (res) {
            if (state.cfgTestAbort === ac) {
              state.cfgTestResult = res;
            }
          }).catch(function (err) {
            if (state.cfgTestAbort !== ac) return;
            if (err && err.name === 'AbortError') {
              state.cfgTestResult = { ok: false, latencyMs: 0, error: '已手动取消连通性测试。' };
            } else {
              state.cfgTestResult = { ok: false, latencyMs: 0, error: err.message };
            }
          }).finally(function () {
            if (state.cfgTestAbort === ac) {
              state.cfgTestAbort = null;
              state.cfgTesting = false;
              renderConfigCenter();
            }
          });
        } catch (err) {
          state.cfgMsg = { kind: 'err', text: err.message };
          renderConfigCenter();
        }
      });
    }
    var btnDeleteModel = document.getElementById('btnDeleteModel');
    if (btnDeleteModel) {
      btnDeleteModel.addEventListener('click', function () {
        if (!state.selectedModelFile || state.selectedModelFile === '__new__') return;
        if (!confirm('确认删除模型配置 ' + state.selectedModelFile + '？')) return;
        fetchJson('/api/configs/models/' + encodeURIComponent(state.selectedModelFile), { method: 'DELETE' })
          .then(function () {
            return reloadConfigsOnly(function (data) {
              state.selectedModelFile = data.models[0] ? data.models[0].file : null;
              state.cfgMsg = { kind: 'ok', text: '已删除并实时生效。' };
            });
          })
          .catch(function (err) { state.cfgMsg = { kind: 'err', text: err.message }; })
          .finally(renderConfigCenter);
      });
    }
    var modelForm = document.getElementById('modelCfgForm');
    if (modelForm) {
      modelForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        try {
          var p = readModelFormPayload();
          fetchJson('/api/configs/models/' + encodeURIComponent(p.file), {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ profile: p.profile, apiKeyValue: p.apiKeyValue || undefined })
          }).then(function (res) {
            return reloadConfigsOnly(function () {
              state.selectedModelFile = res.file;
              state.cfgMsg = { kind: 'ok', text: '已保存 ' + res.file + (res.apiKeyUpdated ? ' 并同步更新 .env.local 密钥，立即生效。' : '，立即生效。') };
            });
          }).catch(function (err) {
            state.cfgMsg = { kind: 'err', text: err.message };
          }).finally(renderConfigCenter);
        } catch (err) {
          state.cfgMsg = { kind: 'err', text: err.message };
          renderConfigCenter();
        }
      });
    }

    // Task tab bindings
    var btnNewTask = document.getElementById('btnNewTask');
    if (btnNewTask) btnNewTask.addEventListener('click', function () {
      state.selectedTaskFile = '__new__';
      state.newDraftTaskId = makeDefaultTaskId();
      state.taskTplDraft = (state.configs.templates && state.configs.templates[0]) || null;
      state.draftFileManual = false;
      state.cfgMsg = null;
      renderConfigCenter();
    });
    var btnApplyTaskTpl = document.getElementById('btnApplyTaskTpl');
    if (btnApplyTaskTpl) {
      btnApplyTaskTpl.addEventListener('click', function () {
        var tplSel = document.getElementById('tApplyTpl');
        var tplId = tplSel ? tplSel.value : '';
        var foundTpl = (state.configs.templates || []).find(function (t) { return t.id === tplId; });
        if (foundTpl) {
          state.taskTplDraft = foundTpl;
          var curTid = document.getElementById('tTaskId');
          if (curTid && curTid.value.trim()) state.newDraftTaskId = curTid.value.trim();
          state.cfgMsg = { kind: 'info', text: '已套用模板“' + foundTpl.name + '”，保留当前任务 ID 与文件名。' };
          renderConfigCenter();
        }
      });
    }
    var tTaskIdEl = document.getElementById('tTaskId');
    var tFileEl = document.getElementById('tFile');
    if (state.selectedTaskFile === '__new__' && tTaskIdEl && tFileEl) {
      tFileEl.addEventListener('input', function () { state.draftFileManual = true; });
      tTaskIdEl.addEventListener('input', function () {
        state.newDraftTaskId = this.value.trim();
        if (!state.draftFileManual) {
          tFileEl.value = slugToLocalFile(this.value, 'task');
        }
      });
    }
    var selTasks = container.querySelectorAll('[data-select-task]');
    for (var ti = 0; ti < selTasks.length; ti++) {
      selTasks[ti].addEventListener('click', function () {
        state.selectedTaskFile = this.getAttribute('data-select-task');
        state.taskTplDraft = null;
        state.draftFileManual = false;
        state.cfgMsg = null;
        renderConfigCenter();
      });
    }
    var modeBtns = container.querySelectorAll('[data-task-mode]');
    for (var tmi = 0; tmi < modeBtns.length; tmi++) {
      modeBtns[tmi].addEventListener('click', function () {
        state.taskEditorMode = this.getAttribute('data-task-mode');
        renderConfigCenter();
      });
    }
    var btnDeleteTask = document.getElementById('btnDeleteTask');
    if (btnDeleteTask) {
      btnDeleteTask.addEventListener('click', function () {
        if (!state.selectedTaskFile || state.selectedTaskFile === '__new__') return;
        if (!confirm('确认删除任务配置 ' + state.selectedTaskFile + '？')) return;
        fetchJson('/api/configs/tasks/' + encodeURIComponent(state.selectedTaskFile), { method: 'DELETE' })
          .then(function () {
            return reloadConfigsOnly(function (data) {
              state.selectedTaskFile = data.tasks[0] ? data.tasks[0].file : null;
              state.cfgMsg = { kind: 'ok', text: '已删除并实时生效。' };
            });
          })
          .catch(function (err) { state.cfgMsg = { kind: 'err', text: err.message }; })
          .finally(renderConfigCenter);
      });
    }
    var taskForm = document.getElementById('taskCfgForm');
    if (taskForm) {
      taskForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        try {
          var p = readTaskFormPayload();
          fetchJson('/api/configs/tasks/' + encodeURIComponent(p.file), {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ task: p.task })
          }).then(function (res) {
            return reloadConfigsOnly(function () {
              state.selectedTaskFile = res.file;
              state.cfgMsg = { kind: 'ok', text: '已保存 ' + res.file + '，立即生效。' };
            });
          }).catch(function (err) {
            state.cfgMsg = { kind: 'err', text: err.message };
          }).finally(renderConfigCenter);
        } catch (err) {
          state.cfgMsg = { kind: 'err', text: err.message };
          renderConfigCenter();
        }
      });
    }

    // Secrets tab bindings
    var saveSecBtns = container.querySelectorAll('[data-save-secret]');
    for (var si = 0; si < saveSecBtns.length; si++) {
      saveSecBtns[si].addEventListener('click', function () {
        var name = this.getAttribute('data-save-secret');
        var inp = container.querySelector('[data-secret-input="' + name + '"]');
        var val = inp ? inp.value.trim() : '';
        if (!val) {
          state.cfgMsg = { kind: 'err', text: '请输入 ' + name + ' 的新值。' };
          renderConfigCenter();
          return;
        }
        fetchJson('/api/secrets', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ envVar: name, value: val })
        }).then(function () {
          return reloadConfigsOnly(function () {
            state.cfgMsg = { kind: 'ok', text: '已更新 ' + name + ' 并实时生效。' };
          });
        }).catch(function (err) {
          state.cfgMsg = { kind: 'err', text: err.message };
        }).finally(renderConfigCenter);
      });
    }
    var clearSecBtns = container.querySelectorAll('[data-clear-secret]');
    for (var ci = 0; ci < clearSecBtns.length; ci++) {
      clearSecBtns[ci].addEventListener('click', function () {
        var name = this.getAttribute('data-clear-secret');
        if (!confirm('确认清除环境变量 ' + name + '？')) return;
        fetchJson('/api/secrets', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ envVar: name, value: null })
        }).then(function () {
          return reloadConfigsOnly(function () {
            state.cfgMsg = { kind: 'ok', text: '已清除 ' + name + '。' };
          });
        }).catch(function (err) {
          state.cfgMsg = { kind: 'err', text: err.message };
        }).finally(renderConfigCenter);
      });
    }
    var btnAddSecret = document.getElementById('btnAddSecret');
    if (btnAddSecret) {
      btnAddSecret.addEventListener('click', function () {
        var name = document.getElementById('newSecretName').value.trim();
        var val = document.getElementById('newSecretVal').value.trim();
        if (!name || !val) {
          state.cfgMsg = { kind: 'err', text: '变量名与值均不能为空。' };
          renderConfigCenter();
          return;
        }
        fetchJson('/api/secrets', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ envVar: name, value: val })
        }).then(function () {
          return reloadConfigsOnly(function () {
            state.cfgMsg = { kind: 'ok', text: '已添加 ' + name + ' 并实时生效。' };
          });
        }).catch(function (err) {
          state.cfgMsg = { kind: 'err', text: err.message };
        }).finally(renderConfigCenter);
      });
    }

    // Capabilities & KB & Skills bindings
    var capCfgForm = document.getElementById('capCfgForm');
    if (capCfgForm) {
      capCfgForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        function splitCsv(id) {
          var el = document.getElementById(id);
          return el ? el.value.split(/[\r\n,]+/).map(function (s) { return s.trim(); }).filter(Boolean) : [];
        }
        var payload = {
          kb: {
            enabled: document.getElementById('capKbEnabled').checked,
            dir: document.getElementById('capKbDir').value.trim() || 'knowledge',
            maxResults: Number(document.getElementById('capKbMaxResults').value || 5)
          },
          skills: {
            enabled: document.getElementById('capSkillsEnabled').checked,
            dir: document.getElementById('capSkillsDir').value.trim() || 'skills',
            allowed: splitCsv('capSkillsAllowed')
          },
          webFetch: {
            enabled: document.getElementById('capWfEnabled').checked,
            allowPrivateHosts: document.getElementById('capWfPrivate').checked,
            timeoutSec: Number(document.getElementById('capWfTimeout').value || 20),
            maxBytes: Number(document.getElementById('capWfMaxBytes').value || 262144),
            allowDomains: splitCsv('capWfAllow'),
            denyDomains: splitCsv('capWfDeny')
          },
          webSearch: {
            enabled: document.getElementById('capWsEnabled').checked,
            provider: document.getElementById('capWsProvider').value,
            maxResults: Number(document.getElementById('capWsMaxResults').value || 6),
            timeoutSec: Number(document.getElementById('capWsTimeout').value || 20),
            customEndpoint: document.getElementById('capWsEndpoint').value.trim() || undefined,
            apiKeyEnv: document.getElementById('capWsKeyEnv').value.trim() || undefined
          }
        };
        fetchJson('/api/capabilities', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload)
        }).then(function (data) {
          state.capData = data;
          state.cfgMsg = { kind: 'ok', text: '项目默认能力配置已保存至 ' + (data.file || 'capabilities.local.json') + ' 并实时生效。' };
          return reloadConfigsOnly();
        }).catch(function (err) {
          state.cfgMsg = { kind: 'err', text: '保存失败: ' + err.message };
        }).finally(renderConfigCenter);
      });
    }

    var btnNewKbDoc = document.getElementById('btnNewKbDoc');
    if (btnNewKbDoc) btnNewKbDoc.addEventListener('click', function () {
      state.kbDraftNew = true;
      state.selectedKbPath = null;
      state.kbDraftContent = '# New Note\n\n## Summary\n\n';
      state.cfgMsg = null;
      renderConfigCenter();
    });

    var kbSelectBtns = container.querySelectorAll('[data-select-kb]');
    for (var ksi = 0; ksi < kbSelectBtns.length; ksi++) {
      kbSelectBtns[ksi].addEventListener('click', function () {
        var relPath = this.getAttribute('data-select-kb');
        fetchJson('/api/kb/docs?path=' + encodeURIComponent(relPath)).then(function (doc) {
          state.kbDraftNew = false;
          state.selectedKbPath = doc.relPath;
          state.kbDraftContent = doc.content;
          state.cfgMsg = null;
          renderConfigCenter();
        }).catch(function (err) {
          state.cfgMsg = { kind: 'err', text: '读取文档失败: ' + err.message };
          renderConfigCenter();
        });
      });
    }

    var btnTestKbSearch = document.getElementById('btnTestKbSearch');
    if (btnTestKbSearch) btnTestKbSearch.addEventListener('click', function () {
      var q = (document.getElementById('kbSearchInput').value || '').trim();
      state.kbSearchQuery = q;
      if (!q) {
        state.kbSearchHits = [];
        renderConfigCenter();
        return;
      }
      fetchJson('/api/kb/search?q=' + encodeURIComponent(q)).then(function (res) {
        state.kbSearchHits = res.hits || [];
        renderConfigCenter();
      }).catch(function (err) {
        state.cfgMsg = { kind: 'err', text: '检索失败: ' + err.message };
        renderConfigCenter();
      });
    });

    var kbDocForm = document.getElementById('kbDocForm');
    if (kbDocForm) kbDocForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var p = document.getElementById('kbDocPath').value.trim();
      var c = document.getElementById('kbDocContent').value;
      fetchJson('/api/kb/docs', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: p, content: c })
      }).then(function (res) {
        state.kbDraftNew = false;
        state.selectedKbPath = res.doc.relPath;
        state.kbDraftContent = c;
        state.cfgMsg = { kind: 'ok', text: '已保存知识库文档: ' + res.doc.relPath };
        return reloadCapabilities();
      }).catch(function (err) {
        state.cfgMsg = { kind: 'err', text: '保存文档失败: ' + err.message };
      }).finally(renderConfigCenter);
    });

    var btnDeleteKbDoc = document.getElementById('btnDeleteKbDoc');
    if (btnDeleteKbDoc) btnDeleteKbDoc.addEventListener('click', function () {
      var p = state.selectedKbPath;
      if (!p) return;
      fetchJson('/api/kb/docs?path=' + encodeURIComponent(p), { method: 'DELETE' }).then(function () {
        state.selectedKbPath = null;
        state.kbDraftNew = false;
        state.kbDraftContent = '';
        state.cfgMsg = { kind: 'ok', text: '已删除文档: ' + p };
        return reloadCapabilities();
      }).catch(function (err) {
        state.cfgMsg = { kind: 'err', text: '删除文档失败: ' + err.message };
      }).finally(renderConfigCenter);
    });

    var btnNewSkill = document.getElementById('btnNewSkill');
    if (btnNewSkill) btnNewSkill.addEventListener('click', function () {
      state.skillDraftNew = true;
      state.selectedSkillName = null;
      state.skillDraftContent = '---\nname: custom-skill\ndescription: Short description of when to use this skill\n---\n\n# Custom Skill\n\n';
      state.cfgMsg = null;
      renderConfigCenter();
    });

    var skillSelectBtns = container.querySelectorAll('[data-select-skill]');
    for (var ssi = 0; ssi < skillSelectBtns.length; ssi++) {
      skillSelectBtns[ssi].addEventListener('click', function () {
        var name = this.getAttribute('data-select-skill');
        fetchJson('/api/skills?name=' + encodeURIComponent(name)).then(function (skRes) {
          state.skillDraftNew = false;
          state.selectedSkillName = skRes.name;
          state.skillDraftContent = skRes.content;
          state.cfgMsg = null;
          renderConfigCenter();
        }).catch(function (err) {
          state.cfgMsg = { kind: 'err', text: '读取 Skill 失败: ' + err.message };
          renderConfigCenter();
        });
      });
    }

    var skillForm = document.getElementById('skillForm');
    if (skillForm) skillForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var name = document.getElementById('skillNameInput').value.trim();
      var content = document.getElementById('skillContentInput').value;
      fetchJson('/api/skills/' + encodeURIComponent(name), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: content })
      }).then(function (res) {
        state.skillDraftNew = false;
        state.selectedSkillName = res.skill.name;
        state.skillDraftContent = content;
        state.cfgMsg = { kind: 'ok', text: '已保存 Skill: ' + res.skill.name };
        return reloadCapabilities();
      }).catch(function (err) {
        state.cfgMsg = { kind: 'err', text: '保存 Skill 失败: ' + err.message };
      }).finally(renderConfigCenter);
    });

    var btnDeleteSkill = document.getElementById('btnDeleteSkill');
    if (btnDeleteSkill) btnDeleteSkill.addEventListener('click', function () {
      var name = state.selectedSkillName;
      if (!name) return;
      fetchJson('/api/skills/' + encodeURIComponent(name), { method: 'DELETE' }).then(function () {
        state.selectedSkillName = null;
        state.skillDraftNew = false;
        state.skillDraftContent = '';
        state.cfgMsg = { kind: 'ok', text: '已删除 Skill: ' + name };
        return reloadCapabilities();
      }).catch(function (err) {
        state.cfgMsg = { kind: 'err', text: '删除 Skill 失败: ' + err.message };
      }).finally(renderConfigCenter);
    });
  }

  function selectRun(runId) {
    if (!runId) return;
    state.selectedRunId = runId;
    state.selectedNodeId = null;
    state.rightTab = null;
    state.dagZoom = 'fit';
    state.lastDetailSig = '';
    state.mainView = 'runs';
    document.getElementById('navRuns').classList.add('active');
    document.getElementById('navConfig').classList.remove('active');
    renderRunList();
    refreshDetail();
  }

  function refreshRuns() {
    return fetchJson('/api/runs').then(function (data) {
      state.runs = data.runs || [];
      var selectedMissing = state.selectedRunId && !state.runs.some(function (r) { return r.runId === state.selectedRunId; });
      if (selectedMissing) {
        state.selectedRunId = state.runs[0] ? state.runs[0].runId : null;
        state.detail = null;
        state.selectedNodeId = null;
        state.rightTab = null;
        state.lastDetailSig = '';
        if (state.mainView === 'runs') {
          renderMain();
        }
      } else if (!state.selectedRunId && state.runs.length > 0) {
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
    if (state.mainView === 'config') {
      scheduleDetailPoll();
      return Promise.resolve();
    }
    if (!state.selectedRunId) {
      renderMain();
      return Promise.resolve();
    }
    var targetId = state.selectedRunId;
    return fetchJson('/api/runs/' + encodeURIComponent(targetId)).then(function (detail) {
      if (state.selectedRunId !== targetId || state.mainView === 'config') return;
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

  // Nav & Modal bindings
  document.getElementById('navRuns').addEventListener('click', function () { setMainView('runs'); });
  document.getElementById('navConfig').addEventListener('click', function () { setMainView('config'); });
  document.getElementById('btnOpenLaunch').addEventListener('click', function () { openLaunchModal(null); });
  document.getElementById('btnCloseLaunch').addEventListener('click', function () {
    document.getElementById('launchModal').classList.remove('open');
  });
  document.getElementById('btnCancelLaunch').addEventListener('click', function () {
    document.getElementById('launchModal').classList.remove('open');
  });
  document.getElementById('btnJumpModelCfg').addEventListener('click', function () {
    document.getElementById('launchModal').classList.remove('open');
    state.cfgTab = 'models';
    setMainView('config');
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
  document.getElementById('cfgTemplate').addEventListener('change', syncTemplateDefaults);
  document.getElementById('cfgModel').addEventListener('change', syncModelHint);
  document.getElementById('cfgSaveTaskFile').addEventListener('input', function () {
    this.setAttribute('data-manual', '1');
  });
  document.getElementById('cfgTaskId').addEventListener('input', function () {
    var saveFileEl = document.getElementById('cfgSaveTaskFile');
    var saveChk = document.getElementById('cfgSaveTask');
    if (saveFileEl.getAttribute('data-manual') !== '1') {
      saveFileEl.value = slugToLocalFile(this.value, 'task');
    }
    var tplVal = document.getElementById('cfgTemplate').value || '';
    if (tplVal.indexOf('local:') === 0 && saveFileEl.value !== tplVal.slice(6)) {
      saveChk.checked = true;
    }
  });
  document.getElementById('cfgArch').addEventListener('change', function () {
    document.getElementById('stepBashField').style.display = this.value === 'v1' ? '' : 'none';
  });

  document.getElementById('launchForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var errEl = document.getElementById('launchErr');
    errEl.classList.remove('show');
    var submitBtn = document.getElementById('btnSubmitLaunch');
    submitBtn.disabled = true;
    var tplVal = document.getElementById('cfgTemplate').value || '';
    var taskIdVal = document.getElementById('cfgTaskId').value.trim();
    var saveChecked = document.getElementById('cfgSaveTask').checked;
    var saveFileVal = document.getElementById('cfgSaveTaskFile').value.trim();
    var body = {
      arch: document.getElementById('cfgArch').value,
      modelFile: document.getElementById('cfgModel').value,
      runId: document.getElementById('cfgRunId').value.trim() || undefined,
      overwrite: document.getElementById('cfgOverwrite').checked,
      keepContainer: document.getElementById('cfgKeepContainer').checked,
      taskOverrides: {
        taskId: taskIdVal || undefined,
        targetName: taskIdVal || undefined,
        endpoints: document.getElementById('cfgEndpoints').value,
        objective: document.getElementById('cfgObjective').value,
        notes: document.getElementById('cfgNotes').value,
        maxWallTimeSec: document.getElementById('cfgMaxWall').value !== '' ? Number(document.getElementById('cfgMaxWall').value) : undefined,
        stepBashBudget: document.getElementById('cfgStepBash').value ? Number(document.getElementById('cfgStepBash').value) : undefined,
        commandTimeoutSec: document.getElementById('cfgCmdTimeout').value ? Number(document.getElementById('cfgCmdTimeout').value) : undefined,
        sandboxImage: document.getElementById('cfgSandboxImage').value.trim() || undefined,
        capabilities: {
          kb: Boolean(document.getElementById('cfgCapKb') && document.getElementById('cfgCapKb').checked),
          skills: Boolean(document.getElementById('cfgCapSkills') && document.getElementById('cfgCapSkills').checked),
          webFetch: Boolean(document.getElementById('cfgCapWebFetch') && document.getElementById('cfgCapWebFetch').checked),
          webSearch: Boolean(document.getElementById('cfgCapWebSearch') && document.getElementById('cfgCapWebSearch').checked)
        }
      }
    };
    if (tplVal.indexOf('local:') === 0) {
      body.taskFile = tplVal.slice(6);
    } else {
      body.templateId = tplVal;
    }
    if (saveChecked && saveFileVal) {
      body.saveTaskAs = saveFileVal;
    }
    fetchJson('/api/runs/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      document.getElementById('launchModal').classList.remove('open');
      state.selectedRunId = res.runId;
      state.selectedNodeId = null;
      state.rightTab = null;
      state.dagZoom = 'fit';
      state.lastDetailSig = '';
      state.mainView = 'runs';
      document.getElementById('navRuns').classList.add('active');
      document.getElementById('navConfig').classList.remove('active');
      reloadConfigsOnly();
      refreshAll();
    }).catch(function (err) {
      errEl.textContent = err.message;
      errEl.classList.add('show');
    }).finally(function () {
      submitBtn.disabled = false;
    });
  });

  document.getElementById('btnDockModeAsk').addEventListener('click', function () {
    state.dockMode = 'ask';
    state.hintFeedback = null;
    state.rightTab = 'chat';
    state.lastDetailSig = computeDetailSig(state.detail);
    renderMain();
    var inputEl = document.getElementById('hintInput');
    if (inputEl) inputEl.focus();
  });
  document.getElementById('btnDockModeHint').addEventListener('click', function () {
    state.dockMode = 'hint';
    state.hintFeedback = null;
    syncHintDock();
    var inputEl = document.getElementById('hintInput');
    if (inputEl) inputEl.focus();
  });
  document.getElementById('btnCloseReport').addEventListener('click', function () {
    document.getElementById('reportModal').classList.remove('open');
  });
  document.getElementById('btnCopyReport').addEventListener('click', function () {
    var txt = state.reportMarkdown || document.getElementById('reportContent').textContent || '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt);
    }
  });
  document.getElementById('btnDownloadReport').addEventListener('click', function () {
    if (!state.reportRunId) return;
    var a = document.createElement('a');
    a.href = '/api/runs/' + encodeURIComponent(state.reportRunId) + '/report?download=1';
    a.download = state.reportFilename || (state.reportRunId + '-report.md');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });

  document.getElementById('hintForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var d = state.detail;
    if (!d) return;
    var inputEl = document.getElementById('hintInput');
    var replanEl = document.getElementById('hintReplanNow');
    var sendBtn = document.getElementById('btnSendHint');
    var text = (inputEl.value || '').trim();
    if (!text) return;
    var canHint = Boolean(d.liveProgress && d.liveProgress.isRunning && d.liveProgress.isManagedByUi);
    var targetRunId = d.runId;
    if (!canHint || state.dockMode !== 'hint') {
      inputEl.value = '';
      sendChatQuestion(targetRunId, text);
      return;
    }
    var replanNow = d.arch === 'v1' && Boolean(replanEl && replanEl.checked);
    sendBtn.disabled = true;
    fetchJson('/api/runs/' + encodeURIComponent(targetRunId) + '/hint', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: text, replanNow: replanNow })
    }).then(function (res) {
      inputEl.value = '';
      if (replanEl) replanEl.checked = false;
      state.hintFeedback = {
        runId: targetRunId,
        kind: 'ok',
        text: '已入队 ' + res.hint.hintId + (res.hint.replanNow ? '（将结束当前探索并切回 Decide 重规划）' : '（将在下一次 LLM 请求前注入）')
      };
      syncHintDock();
      refreshDetail();
    }).catch(function (err) {
      state.hintFeedback = {
        runId: targetRunId,
        kind: 'err',
        text: '发送 Hint 失败: ' + err.message
      };
      syncHintDock();
    }).finally(function () {
      sendBtn.disabled = false;
      if (state.hintDockRunId === targetRunId) {
        inputEl.focus();
      }
    });
  });

  reloadConfigsOnly();
  refreshAll();
  state.runsTimer = setInterval(refreshRuns, 2000);
})();
</script>
</body>
</html>`;
}
