import type { AgentTool } from "@earendil-works/pi-agent-core";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import { fetchWebPage, searchWeb, type DnsLookupFn } from "../capabilities/web.js";
import { truncateAndSpillOutput } from "../sandbox/truncation.js";
import type { OutputTruncationConfig, ResolvedCapabilitiesConfig } from "../types/config.js";

const WebFetchSchema = obj({
  url: str({ description: "HTTP or HTTPS URL to fetch from the host network." }),
  maxChars: opt(int({ description: "Optional max characters to inspect (default: 24576).", minimum: 256, maximum: 200_000 })),
});

const WebSearchSchema = obj({
  query: str({ description: "Search query keywords." }),
  limit: opt(int({ description: "Optional max number of results (1-20).", minimum: 1, maximum: 20 })),
});

export interface CreateWebToolsOptions {
  webFetch: ResolvedCapabilitiesConfig["webFetch"];
  webSearch: ResolvedCapabilitiesConfig["webSearch"];
  truncation?: OutputTruncationConfig;
  hostWorkspaceDir?: string;
  containerWorkspaceDir?: string;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
}

export function createWebTools(opts: CreateWebToolsOptions): Array<AgentTool<any, any>> {
  const tools: Array<AgentTool<any, any>> = [];
  let fetchSeq = 0;

  if (opts.webFetch.enabled) {
    const fetchTool: AgentTool<typeof WebFetchSchema, { url: string; finalUrl?: string; status?: number; outputRef?: string }> = {
      name: "web_fetch",
      label: "Web Fetch",
      description:
        "Fetch an external HTTP/HTTPS documentation or reference page from the host network and return readable plain text/Markdown. Long responses are truncated and spilled to /workspace/.tool_outputs/.",
      parameters: WebFetchSchema,
      executionMode: "sequential",
      execute: async (toolCallId, params, signal) => {
        fetchSeq += 1;
        try {
          const res = await fetchWebPage(params.url, opts.webFetch, {
            ...(signal ? { signal } : {}),
            ...(params.maxChars !== undefined ? { maxChars: params.maxChars } : {}),
            ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
            ...(opts.dnsLookup ? { dnsLookup: opts.dnsLookup } : {}),
          });
          const header = `[HTTP ${res.status} | ${res.finalUrl} | ${res.contentType || "unknown"}${res.truncatedByBytes ? " | bytes-capped" : ""}]`;
          let bodyText = res.text || "(empty body)";
          let outputRef: string | undefined;

          if (opts.hostWorkspaceDir && opts.containerWorkspaceDir) {
            const spilled = await truncateAndSpillOutput(bodyText, {
              config: opts.truncation,
              hostWorkspaceDir: opts.hostWorkspaceDir,
              containerWorkspaceDir: opts.containerWorkspaceDir,
              fileBasename: `webfetch_${String(fetchSeq).padStart(4, "0")}_${toolCallId}.txt`,
            });
            bodyText = spilled.displayText;
            outputRef = spilled.meta.outputRef;
          }

          return {
            content: [{ type: "text", text: `${header}\n${bodyText}` }],
            details: {
              url: params.url,
              finalUrl: res.finalUrl,
              status: res.status,
              ...(outputRef ? { outputRef } : {}),
            },
            isError: false,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            content: [{ type: "text", text: `web_fetch error: ${msg}` }],
            details: { url: params.url },
            isError: true,
          };
        }
      },
    };
    tools.push(fetchTool);
  }

  if (opts.webSearch.enabled) {
    const searchTool: AgentTool<typeof WebSearchSchema, { provider: string; hits: number }> = {
      name: "web_search",
      label: "Web Search",
      description:
        "Search public documentation or repositories via the configured host-side search backend. Returns numbered titles, URLs, and snippets.",
      parameters: WebSearchSchema,
      executionMode: "sequential",
      execute: async (_toolCallId, params, signal) => {
        try {
          const res = await searchWeb(params.query, opts.webSearch, {
            ...(params.limit !== undefined ? { limit: params.limit } : {}),
            ...(signal ? { signal } : {}),
            ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
          });
          if (res.hits.length === 0) {
            return {
              content: [{ type: "text", text: `No web search results for "${params.query}" (provider=${res.provider}).` }],
              details: { provider: res.provider, hits: 0 },
              isError: false,
            };
          }
          const lines = res.hits.map(
            (h, i) => `${i + 1}. ${h.title}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ""}`,
          );
          return {
            content: [{ type: "text", text: `[provider=${res.provider}]\n${lines.join("\n\n")}` }],
            details: { provider: res.provider, hits: res.hits.length },
            isError: false,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            content: [{ type: "text", text: `web_search error: ${msg}` }],
            details: { provider: opts.webSearch.provider, hits: 0 },
            isError: true,
          };
        }
      },
    };
    tools.push(searchTool);
  }

  return tools;
}
