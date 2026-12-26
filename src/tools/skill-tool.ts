import type { AgentTool } from "@earendil-works/pi-agent-core";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import { readSkill } from "../capabilities/skills.js";
import type { ResolvedCapabilitiesConfig } from "../types/config.js";

const ReadSkillSchema = obj({
  name: str({ description: "Skill directory name from the available skills catalog." }),
  file: opt(str({ description: "Optional bundled reference file relative to the skill directory (default: SKILL.md)." })),
  startLine: opt(int({ description: "1-based starting line number (default: 1).", minimum: 1 })),
  endLine: opt(int({ description: "1-based inclusive ending line number (max 250 lines per call).", minimum: 1 })),
});

export function createSkillTool(
  cfg: ResolvedCapabilitiesConfig["skills"],
): AgentTool<typeof ReadSkillSchema, { name: string; file: string; startLine: number; endLine: number }> {
  return {
    name: "read_skill",
    label: "Read Skill",
    description:
      "Read a local SKILL.md workflow guide or one of its bundled reference files (line-bounded, max 12,000 chars / 250 lines per call).",
    parameters: ReadSkillSchema,
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      try {
        const res = await readSkill(cfg.dir, params.name, {
          ...(params.file ? { file: params.file } : {}),
          ...(params.startLine !== undefined ? { startLine: params.startLine } : {}),
          ...(params.endLine !== undefined ? { endLine: params.endLine } : {}),
          allowed: cfg.allowed,
        });
        const header = `[skill=${res.name} file=${res.file} lines ${res.startLine}-${res.endLine} of ${res.totalLines}]`;
        const resources =
          res.resourceFiles.length > 0
            ? `\n[bundled files: ${res.resourceFiles.join(", ")}]`
            : "";
        const footer =
          res.endLine < res.totalLines
            ? `\n\n[More lines available: call read_skill with name="${res.name}", file="${res.file}", startLine=${res.endLine + 1}]`
            : "";
        return {
          content: [{ type: "text", text: `${header}${resources}\n${res.content}${footer}` }],
          details: { name: res.name, file: res.file, startLine: res.startLine, endLine: res.endLine },
          isError: false,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `read_skill error: ${msg}` }],
          details: { name: params.name, file: params.file ?? "SKILL.md", startLine: 0, endLine: 0 },
          isError: true,
        };
      }
    },
  };
}
