import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";

const ALLOWED_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "runs"]);
const MAX_INDEX_FILE_BYTES = 1_048_576; // 1 MiB
const MAX_WRITE_BYTES = 524_288; // 512 KiB
const DEFAULT_READ_LINES = 120;
const MAX_READ_LINES = 200;

export interface KbDocumentSummary {
  relPath: string;
  title: string;
  lineCount: number;
  sizeBytes: number;
  mtimeMs: number;
}

export interface KbSection {
  relPath: string;
  title: string;
  heading: string;
  startLine: number;
  endLine: number;
  text: string;
}

export interface KbSearchHit {
  relPath: string;
  title: string;
  heading: string;
  startLine: number;
  endLine: number;
  score: number;
  snippet: string;
}

export interface KbReadResult {
  relPath: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  content: string;
}

function toPosixPath(p: string): string {
  return p.split(sep).join("/").replace(/\\/g, "/");
}

export async function resolveKbDocPath(
  kbDir: string,
  relPath: string,
  opts?: { mustExist?: boolean },
): Promise<{ absPath: string; relPath: string }> {
  if (typeof relPath !== "string" || !relPath.trim()) {
    throw new Error("KB document path must be a non-empty string.");
  }
  const raw = relPath.trim();
  if (raw.includes("\0")) {
    throw new Error("KB document path must not contain null bytes.");
  }
  if (raw.startsWith("/") || raw.startsWith("\\") || /^[a-zA-Z]:/.test(raw)) {
    throw new Error("KB document path must be relative to the knowledge directory.");
  }
  const normalized = raw.replace(/\\/g, "/");
  const segments = normalized.split("/").filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === "." || s === "..")) {
    throw new Error(`Invalid KB document path: ${relPath}`);
  }
  const ext = extname(segments[segments.length - 1]!).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported KB file extension "${ext}". Allowed: ${[...ALLOWED_EXTENSIONS].join(", ")}`,
    );
  }

  const absRoot = resolve(kbDir);
  const absTarget = resolve(absRoot, ...segments);
  if (!absTarget.startsWith(absRoot + sep)) {
    throw new Error("KB document path escapes the knowledge directory.");
  }

  if (opts?.mustExist && !existsSync(absTarget)) {
    throw new Error(`KB document not found: ${segments.join("/")}`);
  }

  if (existsSync(absRoot) && existsSync(absTarget)) {
    const realRoot = await realpath(absRoot);
    const realTarget = await realpath(absTarget);
    if (!realTarget.startsWith(realRoot + sep)) {
      throw new Error("KB document symlink escapes the knowledge directory.");
    }
  }

  return { absPath: absTarget, relPath: segments.join("/") };
}

function extractTitle(relPath: string, content: string): string {
  const lines = content.split(/\r?\n/);
  for (const line of lines.slice(0, 30)) {
    const m = line.match(/^#\s+(.+)$/);
    if (m && m[1]?.trim()) return m[1].trim();
  }
  for (const line of lines.slice(0, 10)) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("---")) return trimmed.slice(0, 100);
  }
  return relPath;
}

async function collectKbFiles(
  rootDir: string,
  currentDir: string,
  out: Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }>,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await collectKbFiles(rootDir, join(currentDir, entry.name), out);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = extname(entry.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) continue;
    const absPath = join(currentDir, entry.name);
    try {
      const st = await stat(absPath);
      if (!st.isFile() || st.size > MAX_INDEX_FILE_BYTES) continue;
      out.push({
        absPath,
        relPath: toPosixPath(relative(rootDir, absPath)),
        sizeBytes: st.size,
        mtimeMs: st.mtimeMs,
      });
    } catch {
      // Skip unreadable file.
    }
  }
}

export async function listKbDocuments(kbDir: string): Promise<KbDocumentSummary[]> {
  const absRoot = resolve(kbDir);
  if (!existsSync(absRoot)) return [];
  const files: Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }> = [];
  await collectKbFiles(absRoot, absRoot, files);
  const docs: KbDocumentSummary[] = [];
  for (const f of files) {
    try {
      const raw = await readFile(f.absPath, "utf8");
      const lines = raw.split(/\r?\n/);
      docs.push({
        relPath: f.relPath,
        title: extractTitle(f.relPath, raw),
        lineCount: lines.length,
        sizeBytes: f.sizeBytes,
        mtimeMs: f.mtimeMs,
      });
    } catch {
      // Skip unreadable file.
    }
  }
  docs.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return docs;
}

/**
 * Bilingual zero-dependency tokenizer:
 * - Lowercased ASCII words/identifiers (and split parts on `.`, `_`, `-` so compound IDs match partially or fully)
 * - CJK unigrams + adjacent bigrams for accurate Chinese keyword retrieval
 */
export function tokenizeQueryAndDoc(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  const asciiRe = /[a-z0-9][a-z0-9._-]*/g;
  let m: RegExpExecArray | null;
  while ((m = asciiRe.exec(lower)) !== null) {
    const whole = m[0];
    tokens.push(whole);
    if (/[._-]/.test(whole)) {
      const parts = whole.split(/[._-]+/).filter((p) => p.length > 0);
      if (parts.length > 1) {
        for (const p of parts) {
          tokens.push(p);
        }
      }
    }
  }

  const cjkRe = /[\u4e00-\u9fff]+/g;
  while ((m = cjkRe.exec(lower)) !== null) {
    const run = m[0];
    for (let i = 0; i < run.length; i += 1) {
      tokens.push(run[i]!);
      if (i + 1 < run.length) {
        tokens.push(run.slice(i, i + 2));
      }
    }
  }

  return tokens;
}

function splitMarkdownSections(relPath: string, title: string, content: string): KbSection[] {
  const lines = content.split(/\r?\n/);
  const sections: KbSection[] = [];
  let heading = title;
  let startLine = 1;
  let buffer: string[] = [];

  const flush = (endLine: number) => {
    const text = buffer.join("\n").trim();
    if (text.length > 0) {
      sections.push({ relPath, title, heading, startLine, endLine, text });
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch && buffer.length > 0) {
      flush(i);
      heading = hMatch[2]!.trim();
      startLine = i + 1;
      buffer = [line];
    } else {
      if (hMatch && buffer.length === 0) {
        heading = hMatch[2]!.trim();
        startLine = i + 1;
      }
      buffer.push(line);
    }
  }
  flush(lines.length);
  return sections;
}

function buildSnippet(text: string, maxChars = 420): string {
  const compact = text.replace(/\r?\n/g, "\n").trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars - 3)}...`;
}

export async function searchKb(
  kbDir: string,
  query: string,
  limit = 5,
): Promise<KbSearchHit[]> {
  const trimmedQuery = String(query ?? "").trim();
  if (!trimmedQuery) return [];
  const absRoot = resolve(kbDir);
  if (!existsSync(absRoot)) return [];

  const queryTokens = tokenizeQueryAndDoc(trimmedQuery);
  if (queryTokens.length === 0) return [];
  const uniqueQueryTokens = [...new Set(queryTokens)];
  const queryLower = trimmedQuery.toLowerCase();

  const files: Array<{ absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }> = [];
  await collectKbFiles(absRoot, absRoot, files);
  const sections: KbSection[] = [];
  for (const f of files) {
    try {
      const raw = await readFile(f.absPath, "utf8");
      const title = extractTitle(f.relPath, raw);
      sections.push(...splitMarkdownSections(f.relPath, title, raw));
    } catch {
      // Skip unreadable file.
    }
  }
  if (sections.length === 0) return [];

  // Tokenize sections and compute document frequencies for BM25.
  const k1 = 1.5;
  const b = 0.75;
  const docTermCounts: Array<Map<string, number>> = [];
  const metaTermSets: Array<Set<string>> = [];
  const docLengths: number[] = [];
  const df = new Map<string, number>();

  let totalLen = 0;
  for (const sec of sections) {
    const bodyTokens = tokenizeQueryAndDoc(sec.text);
    const metaTokens = tokenizeQueryAndDoc(`${sec.relPath} ${sec.title} ${sec.heading}`);
    const tf = new Map<string, number>();
    for (const tok of bodyTokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    const metaSet = new Set(metaTokens);
    for (const tok of metaSet) {
      if (!tf.has(tok)) tf.set(tok, 1);
    }
    const docLen = Math.max(1, bodyTokens.length);
    docTermCounts.push(tf);
    metaTermSets.push(metaSet);
    docLengths.push(docLen);
    totalLen += docLen;
    for (const tok of tf.keys()) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }

  const N = sections.length;
  const avgdl = totalLen / N;
  const scored: KbSearchHit[] = [];

  for (let i = 0; i < N; i += 1) {
    const sec = sections[i]!;
    const tf = docTermCounts[i]!;
    const metaSet = metaTermSets[i]!;
    const dl = docLengths[i]!;
    let score = 0;
    let matchedTerms = 0;

    for (const term of uniqueQueryTokens) {
      const freq = tf.get(term);
      if (!freq) continue;
      matchedTerms += 1;
      const docFreq = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const boost = metaSet.has(term) ? 2.5 : 1.0;
      const termScore =
        idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * dl) / avgdl)));
      score += termScore * boost;
    }

    if (matchedTerms === 0) continue;

    // Exact phrase/identifier bonus
    const combinedLower = `${sec.relPath} ${sec.title} ${sec.heading} ${sec.text}`.toLowerCase();
    if (queryLower.length >= 2 && combinedLower.includes(queryLower)) {
      score += 3.0;
    }

    scored.push({
      relPath: sec.relPath,
      title: sec.title,
      heading: sec.heading,
      startLine: sec.startLine,
      endLine: sec.endLine,
      score: Math.round(score * 1000) / 1000,
      snippet: buildSnippet(sec.text),
    });
  }

  scored.sort((a, b) => b.score - a.score || a.relPath.localeCompare(b.relPath));
  const maxHits = Math.max(1, Math.min(50, Math.floor(limit)));
  return scored.slice(0, maxHits);
}

export async function readKbDocument(
  kbDir: string,
  relPath: string,
  startLine = 1,
  endLine?: number,
): Promise<KbReadResult> {
  const resolved = await resolveKbDocPath(kbDir, relPath, { mustExist: true });
  const raw = await readFile(resolved.absPath, "utf8");
  const lines = raw.split(/\r?\n/);
  const totalLines = lines.length;
  const start = Math.max(1, Math.min(totalLines, Math.floor(startLine || 1)));
  const requestedEnd =
    endLine !== undefined ? Math.floor(endLine) : start + DEFAULT_READ_LINES - 1;
  const end = Math.max(start, Math.min(totalLines, requestedEnd, start + MAX_READ_LINES - 1));
  const slice = lines.slice(start - 1, end);
  const content = slice.map((line, idx) => `${start + idx}: ${line}`).join("\n");
  return {
    relPath: resolved.relPath,
    totalLines,
    startLine: start,
    endLine: end,
    content,
  };
}

export async function readKbDocumentRaw(
  kbDir: string,
  relPath: string,
): Promise<{ relPath: string; content: string; sizeBytes: number; lineCount: number }> {
  const resolved = await resolveKbDocPath(kbDir, relPath, { mustExist: true });
  const st = await stat(resolved.absPath);
  if (st.size > MAX_WRITE_BYTES) {
    throw new Error(`KB document exceeds editable limit (${MAX_WRITE_BYTES} bytes).`);
  }
  const content = await readFile(resolved.absPath, "utf8");
  return {
    relPath: resolved.relPath,
    content,
    sizeBytes: st.size,
    lineCount: content.split(/\r?\n/).length,
  };
}

export async function writeKbDocument(
  kbDir: string,
  relPath: string,
  content: string,
): Promise<KbDocumentSummary> {
  const resolved = await resolveKbDocPath(kbDir, relPath, { mustExist: false });
  const text = typeof content === "string" ? content : String(content ?? "");
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_WRITE_BYTES) {
    throw new Error(`KB document content exceeds ${MAX_WRITE_BYTES} bytes.`);
  }
  await mkdir(dirname(resolved.absPath), { recursive: true });
  const tmpPath = `${resolved.absPath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, text, "utf8");
  await rename(tmpPath, resolved.absPath);
  const st = await stat(resolved.absPath);
  return {
    relPath: resolved.relPath,
    title: extractTitle(resolved.relPath, text),
    lineCount: text.split(/\r?\n/).length,
    sizeBytes: st.size,
    mtimeMs: st.mtimeMs,
  };
}

export async function deleteKbDocument(kbDir: string, relPath: string): Promise<void> {
  const resolved = await resolveKbDocPath(kbDir, relPath, { mustExist: true });
  await unlink(resolved.absPath);
}
