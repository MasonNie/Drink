import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  hasAnyCapabilityEnabled,
  resolveCapabilitiesConfig,
  toCapabilityFlags,
} from "../config/capabilities.js";
import { createKbTools } from "../tools/kb-tools.js";
import { createSkillTool } from "../tools/skill-tool.js";
import { createWebTools } from "../tools/web-tools.js";
import type {
  CapabilitiesConfig,
  OutputTruncationConfig,
  ResolvedCapabilitiesConfig,
} from "../types/config.js";
import { listSkills } from "./skills.js";
import type { DnsLookupFn } from "./web.js";

export interface CapabilityBundle {
  config: ResolvedCapabilitiesConfig;
  flags: {
    kb: boolean;
    skills: boolean;
    webFetch: boolean;
    webSearch: boolean;
  };
  tools: Array<AgentTool<any, any>>;
  decideSummaryLines: string[];
  executePromptSection: string;
}

export async function prepareCapabilityBundle(
  taskCaps: CapabilitiesConfig | undefined,
  opts: {
    hostWorkspaceDir: string;
    containerWorkspaceDir: string;
    truncation?: OutputTruncationConfig;
    fetchImpl?: typeof fetch;
    dnsLookup?: DnsLookupFn;
  },
): Promise<CapabilityBundle> {
  // Pure resolution against DEFAULT_CAPABILITIES_CONFIG only (no implicit filesystem reads).
  const config = resolveCapabilitiesConfig(taskCaps);
  const flags = toCapabilityFlags(config);

  if (!hasAnyCapabilityEnabled(config)) {
    return {
      config,
      flags,
      tools: [],
      decideSummaryLines: [],
      executePromptSection: "",
    };
  }

  const tools: Array<AgentTool<any, any>> = [];
  const enabledToolNames: string[] = [];
  const decideSummaryLines: string[] = [];
  const execLines: string[] = ["", "Enabled extension capabilities:"];

  if (config.kb.enabled) {
    tools.push(...createKbTools(config.kb));
    enabledToolNames.push("kb_search", "kb_read");
    execLines.push(
      "- Local KB (`kb_search`, `kb_read`): search offline Markdown/text notes first when looking up protocols, diagnostics, or known patterns; read only targeted line slices.",
    );
  }

  let skillCatalogLines: string[] = [];
  if (config.skills.enabled) {
    tools.push(createSkillTool(config.skills));
    enabledToolNames.push("read_skill");
    const skills = await listSkills(config.skills.dir, config.skills.allowed);
    if (skills.length > 0) {
      skillCatalogLines = skills.map((s) => `  - ${s.name}: ${s.description}`);
      execLines.push(
        "- Local Skills (`read_skill`): load a matching workflow skill before diving into complex steps:",
        ...skillCatalogLines,
      );
    } else {
      execLines.push("- Local Skills (`read_skill`): enabled (no skills currently found in directory).");
    }
  }

  if (config.webFetch.enabled || config.webSearch.enabled) {
    tools.push(
      ...createWebTools({
        webFetch: config.webFetch,
        webSearch: config.webSearch,
        ...(opts.truncation ? { truncation: opts.truncation } : {}),
        hostWorkspaceDir: opts.hostWorkspaceDir,
        containerWorkspaceDir: opts.containerWorkspaceDir,
        ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
        ...(opts.dnsLookup ? { dnsLookup: opts.dnsLookup } : {}),
      }),
    );
    if (config.webSearch.enabled) {
      enabledToolNames.push("web_search");
      execLines.push(
        `- Web Search (\`web_search\`, provider=${config.webSearch.provider}): search public documentation or repositories when local knowledge is insufficient.`,
      );
    }
    if (config.webFetch.enabled) {
      enabledToolNames.push("web_fetch");
      execLines.push(
        "- Web Fetch (`web_fetch`): fetch external HTTP/HTTPS reference docs as readable text (long pages spill to `/workspace/.tool_outputs/`).",
      );
    }
  }

  decideSummaryLines.push(`- executeTools: ${enabledToolNames.join(", ")}`);
  if (config.skills.enabled && skillCatalogLines.length > 0) {
    decideSummaryLines.push("- skillsCatalog:");
    decideSummaryLines.push(...skillCatalogLines);
  }

  return {
    config,
    flags,
    tools,
    decideSummaryLines,
    executePromptSection: execLines.join("\n"),
  };
}
