import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const ENV_VAR_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

export interface SecretStatusEntry {
  envVar: string;
  isSet: boolean;
  inEnvLocal: boolean;
  source: "env_local" | "process_env" | "unset";
  maskedPreview: string | null;
}

export function isValidEnvVarName(name: string): boolean {
  return ENV_VAR_NAME_RE.test(name);
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "***";
  if (trimmed.length > 8) {
    return `${trimmed.slice(0, 3)}***${trimmed.slice(-4)}`;
  }
  return "***";
}

export function parseEnvContent(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const withoutExport = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = withoutExport.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    if (!key) continue;
    let value = withoutExport.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
      if (trimmed.includes('"') && value.includes('\\"')) {
        value = value.replace(/\\"/g, '"');
      }
      if (value.includes("\\\\")) {
        value = value.replace(/\\\\/g, "\\");
      }
    }
    result[key] = value;
  }
  return result;
}

export async function readEnvFile(filePath: string): Promise<Record<string, string>> {
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) return {};
  try {
    const raw = await readFile(absPath, "utf8");
    return parseEnvContent(raw);
  } catch {
    return {};
  }
}

function formatEnvValue(value: string): string {
  if (/^[A-Za-z0-9._:/+-]+$/.test(value)) {
    return value;
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Loads `.env` then `.env.local` into `process.env` without overriding variables
 * already set in the host shell. `.env.local` takes precedence over `.env`.
 */
export async function loadLocalEnv(cwd = process.cwd()): Promise<void> {
  const shellKeys = new Set(Object.keys(process.env).filter((k) => process.env[k] !== undefined));
  const dotEnv = await readEnvFile(join(cwd, ".env"));
  for (const [k, v] of Object.entries(dotEnv)) {
    if (!shellKeys.has(k) && v.length > 0) {
      process.env[k] = v;
    }
  }
  const dotEnvLocal = await readEnvFile(join(cwd, ".env.local"));
  for (const [k, v] of Object.entries(dotEnvLocal)) {
    if (!shellKeys.has(k) && v.length > 0) {
      process.env[k] = v;
    }
  }
}

/**
 * Loads a single explicit env file into `process.env` for keys not already set.
 */
export async function loadEnvFileIfUnset(envFilePath: string): Promise<void> {
  const entries = await readEnvFile(envFilePath);
  for (const [k, v] of Object.entries(entries)) {
    if (process.env[k] === undefined && v.length > 0) {
      process.env[k] = v;
    }
  }
}

/**
 * Atomically sets or clears a secret in `envFilePath` (mode 0o600) and
 * immediately mirrors the update into `process.env` so changes take effect live.
 */
export async function setLocalEnvSecret(
  envFilePath: string,
  envVar: string,
  value: string | null,
): Promise<void> {
  const key = envVar.trim();
  if (!isValidEnvVarName(key)) {
    throw new Error(
      `Invalid environment variable name "${envVar}". Must match /^[A-Z][A-Z0-9_]{1,63}$/.`,
    );
  }

  const absPath = resolve(envFilePath);
  const existing = await readEnvFile(absPath);

  if (value === null || value.trim() === "") {
    delete existing[key];
    delete process.env[key];
  } else {
    if (value.includes("\r") || value.includes("\n")) {
      throw new Error("Secret value must not contain newline characters.");
    }
    const cleaned = value.trim();
    existing[key] = cleaned;
    process.env[key] = cleaned;
  }

  const lines = Object.keys(existing)
    .sort((a, b) => a.localeCompare(b))
    .map((k) => `${k}=${formatEnvValue(existing[k]!)}`);
  const content = lines.length > 0 ? `${lines.join("\n")}\n` : "";

  await mkdir(dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  await rename(tmpPath, absPath);
}

/**
 * Returns masked readiness statuses for all referenced and locally saved env vars.
 * Never exposes raw secret values.
 */
export async function listSecretStatuses(
  envFilePath: string,
  referencedVars: Iterable<string>,
): Promise<SecretStatusEntry[]> {
  const localMap = await readEnvFile(envFilePath);
  const allKeys = new Set<string>();
  for (const k of Object.keys(localMap)) {
    if (k.trim()) allKeys.add(k.trim());
  }
  for (const k of referencedVars) {
    if (k.trim()) allKeys.add(k.trim());
  }

  const entries: SecretStatusEntry[] = [];
  for (const envVar of [...allKeys].sort((a, b) => a.localeCompare(b))) {
    const localVal = localMap[envVar];
    const inEnvLocal = typeof localVal === "string" && localVal.trim().length > 0;
    const procVal = process.env[envVar];
    const inProc = typeof procVal === "string" && procVal.trim().length > 0;
    const effective = inProc ? procVal!.trim() : inEnvLocal ? localVal!.trim() : "";

    let source: SecretStatusEntry["source"] = "unset";
    if (inEnvLocal && (!inProc || procVal!.trim() === localVal!.trim())) {
      source = "env_local";
    } else if (inProc) {
      source = "process_env";
    }

    entries.push({
      envVar,
      isSet: effective.length > 0,
      inEnvLocal,
      source,
      maskedPreview: effective.length > 0 ? maskSecret(effective) : null,
    });
  }
  return entries;
}
