import type { AgentTool } from "@earendil-works/pi-agent-core";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import { readKbDocument, searchKb } from "../capabilities/kb.js";
import type { ResolvedCapabilitiesConfig } from "../types/config.js";

const KbSearchSchema = obj({
  query: str({ description: "Keyword, identifier, or question to search in the local knowledge base." }),
  limit: opt(int({ description: "Optional max number of results (1-20).", minimum: 1, maximum: 20 })),
});

const KbReadSchema = obj({
  path: str({ description: "Relative document path returned by kb_search (e.g., 'http-diagnostics-guide.md')." }),
  startLine: opt(int({ description: "1-based starting line number (default: 1).", minimum: 1 })),
  endLine: opt(int({ description: "1-based inclusive ending line number (max 200 lines per call).", minimum: 1 })),
});

export function createKbTools(
  cfg: ResolvedCapabilitiesConfig["kb"],
): Array<AgentTool<any, any>> {
  const searchTool: AgentTool<typeof KbSearchSchema, { hits: number }> = {
    name: "kb_search",
    label: "KB Search",
    description:
      "Search the local offline Markdown/text knowledge base using bilingual BM25 ranking. Returns top matching sections with file paths, line ranges, and snippets.",
    parameters: KbSearchSchema,
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      const limit = params.limit ?? cfg.maxResults;
      const hits = await searchKb(cfg.dir, params.query, limit);
      if (hits.length === 0) {
        return {
          content: [{ type: "text", text: `No knowledge base matches found for "${params.query}".` }],
          details: { hits: 0 },
          isError: false,
        };
      }
      const lines = hits.map(
        (h, i) =>
          `${i + 1}. ${h.relPath} (lines ${h.startLine}-${h.endLine}, score=${h.score})\n   Heading: ${h.heading}\n   ${h.snippet.replace(/\n/g, "\n   ")}`,
      );
      return {
        content: [{ type: "text", text: lines.join("\n\n") }],
        details: { hits: hits.length },
        isError: false,
      };
    },
  };

  const readTool: AgentTool<typeof KbReadSchema, { relPath: string; startLine: number; endLine: number }> = {
    name: "kb_read",
    label: "KB Read",
    description:
      "Read a line-bounded slice (up to 200 lines per call) of a local knowledge base document returned by `kb_search`.",
    parameters: KbReadSchema,
    executionMode: "sequential",
    execute: async (_toolCallId, params) => {
      try {
        const res = await readKbDocument(cfg.dir, params.path, params.startLine ?? 1, params.endLine);
        const header = `[${res.relPath} lines ${res.startLine}-${res.endLine} of ${res.totalLines}]`;
        const footer =
          res.endLine < res.totalLines
            ? `\n\n[More lines available: call kb_read with startLine=${res.endLine + 1}]`
            : "";
        return {
          content: [{ type: "text", text: `${header}\n${res.content}${footer}` }],
          details: { relPath: res.relPath, startLine: res.startLine, endLine: res.endLine },
          isError: false,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `kb_read error: ${msg}` }],
          details: { relPath: params.path, startLine: params.startLine ?? 1, endLine: params.endLine ?? 0 },
          isError: true,
        };
      }
    },
  };

  return [searchTool, readTool];
}
