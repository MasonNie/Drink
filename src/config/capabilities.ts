import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  CapabilitiesConfig,
  ResolvedCapabilitiesConfig,
  WebSearchProvider,
} from "../types/config.js";

export const PROJECT_CAPABILITIES_FILE = "capabilities.local.json";

const VALID_WEB_SEARCH_PROVIDERS: readonly WebSearchProvider[] = [
  "bing_rss",
  "duckduckgo_html",
  "github_code",
  "custom_json",
];

export const DEFAULT_CAPABILITIES_CONFIG: ResolvedCapabilitiesConfig = {
  kb: {
    enabled: false,
    dir: "knowledge",
    maxResults: 5,
  },
  skills: {
    enabled: false,
    dir: "skills",
    allowed: [],
  },
  webFetch: {
    enabled: false,
    timeoutSec: 20,
    maxBytes: 262_144,
    allowDomains: [],
    denyDomains: [],
    allowPrivateHosts: false,
  },
  webSearch: {
    enabled: false,
    provider: "bing_rss",
    maxResults: 6,
    timeoutSec: 20,
  },
};

function assertPlainObject(val: unknown, label: string): Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new Error(`Invalid ${label}: expected JSON object`);
  }
  return val as Record<string, unknown>;
}

function assertOptionalBool(val: unknown, label: string): boolean | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "boolean") {
    throw new Error(`Invalid ${label}: must be a boolean`);
  }
  return val;
}

function assertOptionalDir(val: unknown, label: string): string | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(`Invalid ${label}: must be a non-empty string`);
  }
  if (val.includes("\0")) {
    throw new Error(`Invalid ${label}: must not contain null bytes`);
  }
  return val.trim();
}

function assertOptionalPosInt(
  val: unknown,
  label: string,
  min = 1,
  max = 10_000_000,
): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isFinite(val) || val < min || val > max) {
    throw new Error(`Invalid ${label}: must be a number between ${min} and ${max}`);
  }
  return Math.floor(val);
}

function assertOptionalStringArray(val: unknown, label: string): string[] | undefined {
  if (val === undefined) return undefined;
  if (!Array.isArray(val)) {
    throw new Error(`Invalid ${label}: must be a string array`);
  }
  const out: string[] = [];
  for (const item of val) {
    if (typeof item !== "string") {
      throw new Error(`Invalid ${label}: every entry must be a string`);
    }
    const trimmed = item.trim();
    if (trimmed) {
      if (trimmed.includes("\0")) {
        throw new Error(`Invalid ${label}: entry must not contain null bytes`);
      }
      out.push(trimmed);
    }
  }
  return out;
}

export function validateCapabilitiesConfig(raw: unknown): CapabilitiesConfig {
  const obj = assertPlainObject(raw, "capabilities");
  const out: CapabilitiesConfig = {};

  if (obj.kb !== undefined) {
    const kb = assertPlainObject(obj.kb, "capabilities.kb");
    const enabled = assertOptionalBool(kb.enabled, "capabilities.kb.enabled");
    const dir = assertOptionalDir(kb.dir, "capabilities.kb.dir");
    const maxResults = assertOptionalPosInt(kb.maxResults, "capabilities.kb.maxResults", 1, 50);
    out.kb = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(dir !== undefined ? { dir } : {}),
      ...(maxResults !== undefined ? { maxResults } : {}),
    };
  }

  if (obj.skills !== undefined) {
    const skills = assertPlainObject(obj.skills, "capabilities.skills");
    const enabled = assertOptionalBool(skills.enabled, "capabilities.skills.enabled");
    const dir = assertOptionalDir(skills.dir, "capabilities.skills.dir");
    const allowed = assertOptionalStringArray(skills.allowed, "capabilities.skills.allowed");
    out.skills = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(dir !== undefined ? { dir } : {}),
      ...(allowed !== undefined ? { allowed } : {}),
    };
  }

  if (obj.webFetch !== undefined) {
    const wf = assertPlainObject(obj.webFetch, "capabilities.webFetch");
    const enabled = assertOptionalBool(wf.enabled, "capabilities.webFetch.enabled");
    const timeoutSec = assertOptionalPosInt(wf.timeoutSec, "capabilities.webFetch.timeoutSec", 1, 180);
    const maxBytes = assertOptionalPosInt(wf.maxBytes, "capabilities.webFetch.maxBytes", 1024, 5_242_880);
    const allowDomains = assertOptionalStringArray(wf.allowDomains, "capabilities.webFetch.allowDomains");
    const denyDomains = assertOptionalStringArray(wf.denyDomains, "capabilities.webFetch.denyDomains");
    const allowPrivateHosts = assertOptionalBool(wf.allowPrivateHosts, "capabilities.webFetch.allowPrivateHosts");
    out.webFetch = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(timeoutSec !== undefined ? { timeoutSec } : {}),
      ...(maxBytes !== undefined ? { maxBytes } : {}),
      ...(allowDomains !== undefined ? { allowDomains } : {}),
      ...(denyDomains !== undefined ? { denyDomains } : {}),
      ...(allowPrivateHosts !== undefined ? { allowPrivateHosts } : {}),
    };
  }

  if (obj.webSearch !== undefined) {
    const ws = assertPlainObject(obj.webSearch, "capabilities.webSearch");
    const enabled = assertOptionalBool(ws.enabled, "capabilities.webSearch.enabled");
    let provider: WebSearchProvider | undefined;
    if (ws.provider !== undefined) {
      if (
        typeof ws.provider !== "string" ||
        !VALID_WEB_SEARCH_PROVIDERS.includes(ws.provider as WebSearchProvider)
      ) {
        throw new Error(
          `Invalid capabilities.webSearch.provider: expected one of ${VALID_WEB_SEARCH_PROVIDERS.join(", ")}`,
        );
      }
      provider = ws.provider as WebSearchProvider;
    }
    const maxResults = assertOptionalPosInt(ws.maxResults, "capabilities.webSearch.maxResults", 1, 25);
    const timeoutSec = assertOptionalPosInt(ws.timeoutSec, "capabilities.webSearch.timeoutSec", 1, 120);
    let customEndpoint: string | undefined;
    if (ws.customEndpoint !== undefined && ws.customEndpoint !== "") {
      if (typeof ws.customEndpoint !== "string" || !ws.customEndpoint.trim()) {
        throw new Error("Invalid capabilities.webSearch.customEndpoint: must be a non-empty URL string");
      }
      customEndpoint = ws.customEndpoint.trim();
    }
    let apiKeyEnv: string | undefined;
    if (ws.apiKeyEnv !== undefined && ws.apiKeyEnv !== "") {
      if (typeof ws.apiKeyEnv !== "string" || !ws.apiKeyEnv.trim()) {
        throw new Error("Invalid capabilities.webSearch.apiKeyEnv: must be a non-empty string");
      }
      apiKeyEnv = ws.apiKeyEnv.trim();
    }
    out.webSearch = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(provider !== undefined ? { provider } : {}),
      ...(maxResults !== undefined ? { maxResults } : {}),
      ...(timeoutSec !== undefined ? { timeoutSec } : {}),
      ...(customEndpoint !== undefined ? { customEndpoint } : {}),
      ...(apiKeyEnv !== undefined ? { apiKeyEnv } : {}),
    };
  }

  return out;
}

export function mergeCapabilitiesConfig(
  base?: CapabilitiesConfig,
  override?: CapabilitiesConfig,
): CapabilitiesConfig {
  const out: CapabilitiesConfig = {};
  if (base?.kb || override?.kb) {
    out.kb = { ...(base?.kb ?? {}), ...(override?.kb ?? {}) };
  }
  if (base?.skills || override?.skills) {
    out.skills = { ...(base?.skills ?? {}), ...(override?.skills ?? {}) };
  }
  if (base?.webFetch || override?.webFetch) {
    out.webFetch = { ...(base?.webFetch ?? {}), ...(override?.webFetch ?? {}) };
  }
  if (base?.webSearch || override?.webSearch) {
    out.webSearch = { ...(base?.webSearch ?? {}), ...(override?.webSearch ?? {}) };
  }
  return out;
}

export function resolveCapabilitiesConfig(
  taskCaps?: CapabilitiesConfig,
  projectCaps?: CapabilitiesConfig,
): ResolvedCapabilitiesConfig {
  const merged = mergeCapabilitiesConfig(projectCaps, taskCaps);
  return {
    kb: {
      enabled: merged.kb?.enabled ?? DEFAULT_CAPABILITIES_CONFIG.kb.enabled,
      dir: merged.kb?.dir ?? DEFAULT_CAPABILITIES_CONFIG.kb.dir,
      maxResults: merged.kb?.maxResults ?? DEFAULT_CAPABILITIES_CONFIG.kb.maxResults,
    },
    skills: {
      enabled: merged.skills?.enabled ?? DEFAULT_CAPABILITIES_CONFIG.skills.enabled,
      dir: merged.skills?.dir ?? DEFAULT_CAPABILITIES_CONFIG.skills.dir,
      allowed: [...(merged.skills?.allowed ?? DEFAULT_CAPABILITIES_CONFIG.skills.allowed)],
    },
    webFetch: {
      enabled: merged.webFetch?.enabled ?? DEFAULT_CAPABILITIES_CONFIG.webFetch.enabled,
      timeoutSec: merged.webFetch?.timeoutSec ?? DEFAULT_CAPABILITIES_CONFIG.webFetch.timeoutSec,
      maxBytes: merged.webFetch?.maxBytes ?? DEFAULT_CAPABILITIES_CONFIG.webFetch.maxBytes,
      allowDomains: [
        ...(merged.webFetch?.allowDomains ?? DEFAULT_CAPABILITIES_CONFIG.webFetch.allowDomains),
      ],
      denyDomains: [
        ...(merged.webFetch?.denyDomains ?? DEFAULT_CAPABILITIES_CONFIG.webFetch.denyDomains),
      ],
      allowPrivateHosts:
        merged.webFetch?.allowPrivateHosts ?? DEFAULT_CAPABILITIES_CONFIG.webFetch.allowPrivateHosts,
    },
    webSearch: {
      enabled: merged.webSearch?.enabled ?? DEFAULT_CAPABILITIES_CONFIG.webSearch.enabled,
      provider: merged.webSearch?.provider ?? DEFAULT_CAPABILITIES_CONFIG.webSearch.provider,
      maxResults: merged.webSearch?.maxResults ?? DEFAULT_CAPABILITIES_CONFIG.webSearch.maxResults,
      timeoutSec: merged.webSearch?.timeoutSec ?? DEFAULT_CAPABILITIES_CONFIG.webSearch.timeoutSec,
      ...(merged.webSearch?.customEndpoint
        ? { customEndpoint: merged.webSearch.customEndpoint }
        : {}),
      ...(merged.webSearch?.apiKeyEnv ? { apiKeyEnv: merged.webSearch.apiKeyEnv } : {}),
    },
  };
}

export function hasAnyCapabilityEnabled(caps: ResolvedCapabilitiesConfig): boolean {
  return caps.kb.enabled || caps.skills.enabled || caps.webFetch.enabled || caps.webSearch.enabled;
}

export function toCapabilityFlags(caps: ResolvedCapabilitiesConfig): {
  kb: boolean;
  skills: boolean;
  webFetch: boolean;
  webSearch: boolean;
} {
  return {
    kb: caps.kb.enabled,
    skills: caps.skills.enabled,
    webFetch: caps.webFetch.enabled,
    webSearch: caps.webSearch.enabled,
  };
}

export async function loadProjectCapabilities(configsDir: string): Promise<CapabilitiesConfig> {
  const filePath = join(resolve(configsDir), PROJECT_CAPABILITIES_FILE);
  if (!existsSync(filePath)) return {};
  const raw = await readFile(filePath, "utf8");
  return validateCapabilitiesConfig(JSON.parse(raw));
}

export async function saveProjectCapabilities(
  configsDir: string,
  raw: CapabilitiesConfig,
): Promise<CapabilitiesConfig> {
  const validated = validateCapabilitiesConfig(raw);
  const filePath = join(resolve(configsDir), PROJECT_CAPABILITIES_FILE);
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  await rename(tmpPath, filePath);
  return validated;
}
