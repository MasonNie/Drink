---
name: artifact-analysis
description: Targeted inspection of large static bundles, logs, and configuration artifacts without overflowing context
---

# Artifact Analysis Workflow

Use this skill whenever encountering large files (minified JS bundles, API schemas, logs, archives, or spilled tool outputs).

## 1. Persist Before Inspecting

- Download or redirect large responses into `/workspace/<name>` rather than printing them directly to stdout.
- Check file size and line count first (`ls -lh`, `wc -l`, `file`).

## 2. Slice Instead of Dumping

- Use `grep -n -oE` with bounded context lengths (for example `.{0,120}`) to locate endpoints, keys, imports, or error strings.
- Inspect spilled `/workspace/.tool_outputs/` files using `sed -n 'START,ENDp'` around matched line numbers.
- Keep notes concise and reference saved `/workspace` file paths for reuse across steps.

## 3. Verify Dynamically

- Treat static clues (client routes, comments, config defaults) as hypotheses until verified against a live response.
- Record the exact source file and excerpt alongside the live observation.
