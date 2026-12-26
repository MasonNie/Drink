import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

const SKILL_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MAX_SKILL_READ_CHARS = 12_000;
const MAX_SKILL_READ_LINES = 250;
const MAX_RESOURCE_FILES = 20;
const MAX_WRITE_BYTES = 524_288;

export interface SkillSummary {
  name: string;
  description: string;
  relPath: string;
  resourceFiles: string[];
  mtimeMs: number;
}

export interface SkillReadResult {
  name: string;
  file: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  content: string;
  resourceFiles: string[];
}

function validateSkillName(name: string): string {
  const trimmed = String(name ?? "").trim();
  if (!SKILL_NAME_RE.test(trimmed) || trimmed.includes("..")) {
    throw new Error(
      `Invalid skill name "${name}". Use 1-64 characters: letters, digits, '.', '_', '-'.`,
    );
  }
  return trimmed;
}

function toPosixPath(p: string): string {
  return p.split(sep).join("/").replace(/\\/g, "/");
}

function parseFrontmatter(content: string, fallbackName: string): { name: string; description: string } {
  const normalized = content.replace(/\r\n/g, "\n");
  if (normalized.startsWith("---\n")) {
    const endIdx = normalized.indexOf("\n---\n", 4);
    const altEnd = endIdx === -1 && normalized.endsWith("\n---") ? normalized.length - 4 : -1;
    const closeIdx = endIdx !== -1 ? endIdx : altEnd;
    if (closeIdx !== -1) {
      const fmBlock = normalized.slice(4, closeIdx);
      let name = "";
      let description = "";
      for (const rawLine of fmBlock.split("\n")) {
        const m = rawLine.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
        if (!m) continue;
        const key = m[1]!.toLowerCase();
        let val = m[2]!.trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (key === "name" && val) name = val;
        if (key === "description" && val) description = val;
      }
      if (name || description) {
        return {
          name: name || fallbackName,
          description: description || `Skill ${fallbackName}`,
        };
      }
    }
  }

  // Fallback when no YAML frontmatter is present
  for (const line of normalized.split("\n").slice(0, 20)) {
    const trimmed = line.replace(/^#+\s*/, "").trim();
    if (trimmed) {
      return { name: fallbackName, description: trimmed.slice(0, 140) };
    }
  }
  return { name: fallbackName, description: `Skill ${fallbackName}` };
}

async function listResourceFiles(skillDir: string, currentDir: string, out: string[]): Promise<void> {
  if (out.length >= MAX_RESOURCE_FILES) return;
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= MAX_RESOURCE_FILES) return;
    if (entry.name.startsWith(".")) continue;
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await listResourceFiles(skillDir, full, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = toPosixPath(relative(skillDir, full));
    if (rel === "SKILL.md") continue;
    out.push(rel);
  }
}

export async function listSkills(
  skillsDir: string,
  allowed?: readonly string[],
): Promise<SkillSummary[]> {
  const absRoot = resolve(skillsDir);
  if (!existsSync(absRoot)) return [];
  const allowSet =
    allowed && allowed.length > 0 ? new Set(allowed.map((s) => s.trim()).filter(Boolean)) : null;

  let entries;
  try {
    entries = await readdir(absRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: SkillSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    if (!SKILL_NAME_RE.test(entry.name)) continue;
    if (allowSet && !allowSet.has(entry.name)) continue;
    const skillDir = join(absRoot, entry.name);
    const skillMdPath = join(skillDir, "SKILL.md");
    if (!existsSync(skillMdPath)) continue;
    try {
      const st = await stat(skillMdPath);
      if (!st.isFile()) continue;
      const raw = await readFile(skillMdPath, "utf8");
      const meta = parseFrontmatter(raw, entry.name);
      const resourceFiles: string[] = [];
      await listResourceFiles(skillDir, skillDir, resourceFiles);
      out.push({
        name: entry.name,
        description: meta.description,
        relPath: `${entry.name}/SKILL.md`,
        resourceFiles,
        mtimeMs: st.mtimeMs,
      });
    } catch {
      // Skip unreadable skill.
    }
  }

  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export async function readSkill(
  skillsDir: string,
  name: string,
  opts?: { file?: string; startLine?: number; endLine?: number; allowed?: readonly string[] },
): Promise<SkillReadResult> {
  const safeName = validateSkillName(name);
  if (opts?.allowed && opts.allowed.length > 0 && !opts.allowed.includes(safeName)) {
    throw new Error(`Skill "${safeName}" is not in the configured allowlist.`);
  }

  const absRoot = resolve(skillsDir);
  const absSkillDir = resolve(absRoot, safeName);
  if (!absSkillDir.startsWith(absRoot + sep) || !existsSync(absSkillDir)) {
    throw new Error(`Skill not found: ${safeName}`);
  }

  const relFileRaw = opts?.file?.trim() ? opts.file.trim() : "SKILL.md";
  if (
    relFileRaw.includes("\0") ||
    relFileRaw.startsWith("/") ||
    relFileRaw.startsWith("\\") ||
    /^[a-zA-Z]:/.test(relFileRaw)
  ) {
    throw new Error(`Invalid skill file path: ${relFileRaw}`);
  }
  const segments = relFileRaw.replace(/\\/g, "/").split("/").filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === "." || s === "..")) {
    throw new Error(`Invalid skill file path: ${relFileRaw}`);
  }

  const absTarget = resolve(absSkillDir, ...segments);
  if (!absTarget.startsWith(absSkillDir + sep) || !existsSync(absTarget)) {
    throw new Error(`Skill file not found: ${safeName}/${segments.join("/")}`);
  }

  const realSkillDir = await realpath(absSkillDir);
  const realTarget = await realpath(absTarget);
  if (!realTarget.startsWith(realSkillDir + sep)) {
    throw new Error("Skill file symlink escapes the skill directory.");
  }

  const raw = await readFile(absTarget, "utf8");
  const lines = raw.split(/\r?\n/);
  const totalLines = lines.length;
  const start = Math.max(1, Math.min(totalLines, Math.floor(opts?.startLine || 1)));
  const requestedEnd =
    opts?.endLine !== undefined ? Math.floor(opts.endLine) : start + MAX_SKILL_READ_LINES - 1;
  let end = Math.max(start, Math.min(totalLines, requestedEnd, start + MAX_SKILL_READ_LINES - 1));

  const outLines: string[] = [];
  let charCount = 0;
  for (let lineNo = start; lineNo <= end; lineNo += 1) {
    const formatted = `${lineNo}: ${lines[lineNo - 1] ?? ""}`;
    if (outLines.length > 0 && charCount + formatted.length + 1 > MAX_SKILL_READ_CHARS) {
      end = lineNo - 1;
      break;
    }
    outLines.push(formatted);
    charCount += formatted.length + 1;
  }

  const resourceFiles: string[] = [];
  await listResourceFiles(absSkillDir, absSkillDir, resourceFiles);

  return {
    name: safeName,
    file: segments.join("/"),
    totalLines,
    startLine: start,
    endLine: end,
    content: outLines.join("\n"),
    resourceFiles,
  };
}

export async function readSkillRaw(
  skillsDir: string,
  name: string,
): Promise<{ name: string; content: string; resourceFiles: string[] }> {
  const safeName = validateSkillName(name);
  const absRoot = resolve(skillsDir);
  const absSkillDir = resolve(absRoot, safeName);
  const skillMdPath = join(absSkillDir, "SKILL.md");
  if (!absSkillDir.startsWith(absRoot + sep) || !existsSync(skillMdPath)) {
    throw new Error(`Skill not found: ${safeName}`);
  }
  const content = await readFile(skillMdPath, "utf8");
  const resourceFiles: string[] = [];
  await listResourceFiles(absSkillDir, absSkillDir, resourceFiles);
  return { name: safeName, content, resourceFiles };
}

export async function saveSkillDocument(
  skillsDir: string,
  name: string,
  content: string,
): Promise<SkillSummary> {
  const safeName = validateSkillName(name);
  const text = typeof content === "string" ? content : String(content ?? "");
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_WRITE_BYTES) {
    throw new Error(`Skill content exceeds ${MAX_WRITE_BYTES} bytes.`);
  }
  const absRoot = resolve(skillsDir);
  const absSkillDir = resolve(absRoot, safeName);
  if (!absSkillDir.startsWith(absRoot + sep)) {
    throw new Error("Skill path escapes skills directory.");
  }
  const skillMdPath = join(absSkillDir, "SKILL.md");
  await mkdir(dirname(skillMdPath), { recursive: true });
  const tmpPath = `${skillMdPath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, text, "utf8");
  await rename(tmpPath, skillMdPath);
  const st = await stat(skillMdPath);
  const meta = parseFrontmatter(text, safeName);
  const resourceFiles: string[] = [];
  await listResourceFiles(absSkillDir, absSkillDir, resourceFiles);
  return {
    name: safeName,
    description: meta.description,
    relPath: `${safeName}/SKILL.md`,
    resourceFiles,
    mtimeMs: st.mtimeMs,
  };
}

export async function deleteSkill(skillsDir: string, name: string): Promise<void> {
  const safeName = validateSkillName(name);
  const absRoot = resolve(skillsDir);
  const absSkillDir = resolve(absRoot, safeName);
  if (!absSkillDir.startsWith(absRoot + sep) || !existsSync(absSkillDir)) {
    throw new Error(`Skill not found: ${safeName}`);
  }
  await rm(absSkillDir, { recursive: true, force: true });
}
