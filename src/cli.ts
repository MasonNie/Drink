#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  loadProjectCapabilities,
  mergeCapabilitiesConfig,
  resolveCapabilitiesConfig,
} from "./config/capabilities.js";
import { loadLocalEnv } from "./config/env-store.js";
import { loadModelProfile, loadTaskConfig, resolveModelProfile } from "./config/loader.js";
import { runV1 } from "./core/outer-loop.js";
import { readGraphEvents } from "./graph/store.js";
import { formatCompareReport, formatInspectReport } from "./inspect/formatter.js";
import { computeRunMetrics } from "./inspect/metrics.js";
import { runBaseline } from "./modes/baseline.js";
import { readTraceEvents } from "./trace/collector.js";
import type { CapabilitiesConfig } from "./types/config.js";
import { startUiServer } from "./ui/server.js";

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

function printUsage(): void {
  console.log(`Usage:
  drink run-v1       --task <task.json> --model <model_profile.json> [--runs-dir <dir>] [--run-id <id>] [--keep-container] [--overwrite]
                     [--enable-kb] [--enable-skills] [--enable-webfetch] [--enable-websearch] [--disable-capabilities]
  drink run-baseline --task <task.json> --model <model_profile.json> [--runs-dir <dir>] [--run-id <id>] [--keep-container] [--overwrite]
                     [--enable-kb] [--enable-skills] [--enable-webfetch] [--enable-websearch] [--disable-capabilities]
  drink inspect      <runDir>
  drink compare      <v1RunDir> <baselineRunDir>
  drink ui           [--port <port>] [--host <host>] [--runs-dir <dir>] [--configs-dir <dir>]`);
}

async function main(): Promise<void> {
  await loadLocalEnv();
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printUsage();
    return;
  }

  if (cmd === "run-v1" || cmd === "run-baseline") {
    const taskPath = getFlag(args, "--task");
    const modelPath = getFlag(args, "--model");
    if (!taskPath || !modelPath) {
      console.error("Error: --task and --model are required.");
      printUsage();
      process.exitCode = 1;
      return;
    }

    const runsDir = getFlag(args, "--runs-dir");
    const runId = getFlag(args, "--run-id");
    const keepContainer = hasFlag(args, "--keep-container");
    const overwrite = hasFlag(args, "--overwrite");
    const disableAllCaps = hasFlag(args, "--disable-capabilities");
    const enableKb = hasFlag(args, "--enable-kb");
    const enableSkills = hasFlag(args, "--enable-skills");
    const enableWebFetch = hasFlag(args, "--enable-webfetch");
    const enableWebSearch = hasFlag(args, "--enable-websearch");

    const loadedTask = await loadTaskConfig(taskPath);
    const projectCaps = await loadProjectCapabilities("configs");
    let mergedCaps = mergeCapabilitiesConfig(projectCaps, loadedTask.capabilities);
    const cliCapOverride: CapabilitiesConfig = {};
    if (disableAllCaps) {
      cliCapOverride.kb = { enabled: false };
      cliCapOverride.skills = { enabled: false };
      cliCapOverride.webFetch = { enabled: false };
      cliCapOverride.webSearch = { enabled: false };
    } else {
      if (enableKb) cliCapOverride.kb = { enabled: true };
      if (enableSkills) cliCapOverride.skills = { enabled: true };
      if (enableWebFetch) cliCapOverride.webFetch = { enabled: true };
      if (enableWebSearch) cliCapOverride.webSearch = { enabled: true };
    }
    mergedCaps = mergeCapabilitiesConfig(mergedCaps, cliCapOverride);
    const task = {
      ...loadedTask,
      capabilities: resolveCapabilitiesConfig(mergedCaps),
    };

    const profile = await loadModelProfile(modelPath);
    const resolvedModel = resolveModelProfile(profile);

    const controller = new AbortController();
    const onSig = () => controller.abort();
    process.once("SIGINT", onSig);
    process.once("SIGTERM", onSig);

    try {
      const opts = {
        ...(runsDir ? { runsDir } : {}),
        ...(runId ? { runId } : {}),
        ...(keepContainer ? { keepContainer: true } : {}),
        ...(overwrite ? { overwrite: true } : {}),
        signal: controller.signal,
      };
      const result =
        cmd === "run-v1"
          ? await runV1(task, resolvedModel, opts)
          : await runBaseline(task, resolvedModel, opts);

      console.log(JSON.stringify(result, null, 2));
    } finally {
      process.removeListener("SIGINT", onSig);
      process.removeListener("SIGTERM", onSig);
    }
    return;
  }

  if (cmd === "inspect") {
    const runDirArg = args[1];
    if (!runDirArg) {
      console.error("Error: <runDir> is required.");
      printUsage();
      process.exitCode = 1;
      return;
    }
    const runDir = resolve(runDirArg);
    const traceEvents = await readTraceEvents(join(runDir, "trace.jsonl"));
    const graphPath = join(runDir, "graph.jsonl");
    const graphEvents = existsSync(graphPath) ? await readGraphEvents(graphPath) : undefined;
    const metrics = computeRunMetrics(traceEvents, graphEvents);
    console.log(formatInspectReport(runDir, traceEvents, metrics, graphEvents));
    return;
  }

  if (cmd === "compare") {
    const v1DirArg = args[1];
    const baseDirArg = args[2];
    if (!v1DirArg || !baseDirArg) {
      console.error("Error: <v1RunDir> and <baselineRunDir> are required.");
      printUsage();
      process.exitCode = 1;
      return;
    }
    const v1Dir = resolve(v1DirArg);
    const baseDir = resolve(baseDirArg);

    const v1Trace = await readTraceEvents(join(v1Dir, "trace.jsonl"));
    const v1GraphPath = join(v1Dir, "graph.jsonl");
    const v1Graph = existsSync(v1GraphPath) ? await readGraphEvents(v1GraphPath) : undefined;
    const v1Metrics = computeRunMetrics(v1Trace, v1Graph);
    const v1End = [...v1Trace].reverse().find((e) => e.type === "run_end");

    const baseTrace = await readTraceEvents(join(baseDir, "trace.jsonl"));
    const baseGraphPath = join(baseDir, "graph.jsonl");
    const baseGraph = existsSync(baseGraphPath) ? await readGraphEvents(baseGraphPath) : undefined;
    const baseMetrics = computeRunMetrics(baseTrace, baseGraph);
    const baseEnd = [...baseTrace].reverse().find((e) => e.type === "run_end");

    console.log(formatCompareReport(v1Dir, v1Metrics, baseDir, baseMetrics, v1End, baseEnd));
    return;
  }

  if (cmd === "ui") {
    const host = getFlag(args, "--host") ?? "127.0.0.1";
    const portArg = getFlag(args, "--port");
    let port = 3000;
    if (portArg !== undefined) {
      const parsed = Number(portArg);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        console.error(`Error: invalid --port value "${portArg}".`);
        process.exitCode = 1;
        return;
      }
      port = parsed;
    }
    const runsDir = getFlag(args, "--runs-dir") ?? "runs";
    const configsDir = getFlag(args, "--configs-dir") ?? "configs";

    const handle = await startUiServer({ host, port, runsDir, configsDir });
    console.log(`Drink UI running at ${handle.url}`);
    console.log(`  runsDir:    ${resolve(runsDir)}`);
    console.log(`  configsDir: ${resolve(configsDir)}`);
    console.log(`Press Ctrl+C to stop.`);

    await new Promise<void>((resolvePromise) => {
      const shutdown = () => {
        process.removeListener("SIGINT", shutdown);
        process.removeListener("SIGTERM", shutdown);
        handle.close().finally(() => resolvePromise());
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    });
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
