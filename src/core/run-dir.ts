import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * Ensures a run directory never silently concatenates logs onto an earlier run.
 * Throws unless `overwrite` is explicitly enabled.
 */
export async function prepareRunDir(runDir: string, overwrite?: boolean): Promise<string> {
  const hasLogs =
    existsSync(join(runDir, "trace.jsonl")) || existsSync(join(runDir, "graph.jsonl"));
  if (hasLogs) {
    if (!overwrite) {
      throw new Error(
        `Run directory already contains logs: ${runDir}. Use a new --run-id or pass --overwrite to replace it.`,
      );
    }
    await rm(runDir, { recursive: true, force: true });
  }
  const workspaceDir = join(runDir, "workspace");
  await mkdir(workspaceDir, { recursive: true });
  return workspaceDir;
}
