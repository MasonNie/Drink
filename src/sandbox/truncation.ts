import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { OutputTruncationConfig } from "../types/config.js";
import type { TruncatedBashOutput } from "../types/runtime.js";
import { DEFAULT_TRUNCATION_CONFIG } from "../config/loader.js";

export interface TruncateAndSpillOptions {
  config?: OutputTruncationConfig;
  hostWorkspaceDir: string;
  containerWorkspaceDir: string;
  fileBasename: string;
}

const MAX_LINE_CHARS = 400;

function clipLine(line: string, maxChars = MAX_LINE_CHARS): string {
  if (line.length <= maxChars) return line;
  const keep = Math.max(40, Math.floor((maxChars - 24) / 2));
  const omitted = line.length - keep * 2;
  return `${line.slice(0, keep)} ...[${omitted} chars omitted]... ${line.slice(line.length - keep)}`;
}

function sanitizeBasename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 96) || "output.log";
}

function sliceUtf8Head(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  // Walk back to avoid splitting a multi-byte UTF-8 sequence.
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString("utf8");
}

function sliceUtf8Tail(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start]! & 0xc0) === 0x80) start += 1;
  return buf.subarray(start).toString("utf8");
}

/**
 * Day 1 Defense #2: Long-output truncation with full-output spill to `workspace/.tool_outputs/`.
 * Triggers when `rawLines > maxLines` OR `rawBytes > maxBytes` (handles minified single-line payloads).
 */
export async function truncateAndSpillOutput(
  rawOutput: string,
  opts: TruncateAndSpillOptions,
): Promise<TruncatedBashOutput> {
  const enabled = opts.config?.enabled ?? DEFAULT_TRUNCATION_CONFIG.enabled;
  const maxLines = opts.config?.maxLines ?? DEFAULT_TRUNCATION_CONFIG.maxLines;
  const headLines = opts.config?.headLines ?? DEFAULT_TRUNCATION_CONFIG.headLines;
  const tailLines = opts.config?.tailLines ?? DEFAULT_TRUNCATION_CONFIG.tailLines;
  const maxBytes = opts.config?.maxBytes ?? DEFAULT_TRUNCATION_CONFIG.maxBytes;

  const rawBytes = Buffer.byteLength(rawOutput, "utf8");
  const lines = rawOutput.length === 0 ? [] : rawOutput.replace(/\r\n/g, "\n").split("\n");
  // Exclude trailing empty element caused by a final newline when counting lines.
  const rawLines =
    lines.length > 0 && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;

  const shouldTruncate = enabled && (rawLines > maxLines || rawBytes > maxBytes);
  if (!shouldTruncate) {
    return {
      displayText: rawOutput,
      meta: {
        truncated: false,
        rawLines,
        rawBytes,
        keptLines: rawLines,
      },
    };
  }

  const safeName = sanitizeBasename(opts.fileBasename);
  const hostOutputDir = join(opts.hostWorkspaceDir, ".tool_outputs");
  await mkdir(hostOutputDir, { recursive: true });
  const hostOutputPath = join(hostOutputDir, safeName);
  await writeFile(hostOutputPath, rawOutput, "utf8");

  const outputRef = `${opts.containerWorkspaceDir.replace(/\/+$/, "")}/.tool_outputs/${safeName}`;
  const contentLines = rawLines < lines.length ? lines.slice(0, rawLines) : lines;

  let headText: string;
  let tailText: string;
  let keptLines: number;

  const noticeTemplate = (omittedInfo: string) =>
    `\n... [OUTPUT TRUNCATED: ${omittedInfo} | total=${rawLines} lines, ${rawBytes} bytes | full output saved to ${outputRef} | inspect with: sed -n 'START,ENDp' ${outputRef} or grep -n PATTERN ${outputRef}] ...\n`;

  if (contentLines.length > headLines + tailLines) {
    const head = contentLines.slice(0, headLines).map((l) => clipLine(l));
    const tail = contentLines.slice(contentLines.length - tailLines).map((l) => clipLine(l));
    const omitted = contentLines.length - headLines - tailLines;
    headText = head.join("\n");
    tailText = tail.join("\n");
    keptLines = head.length + tail.length;
    let displayText = `${headText}${noticeTemplate(`${omitted} lines omitted`)}${tailText}`;
    if (Buffer.byteLength(displayText, "utf8") > maxBytes) {
      const notice = noticeTemplate(`${omitted} lines omitted, preview byte-capped`);
      const budget = Math.max(256, maxBytes - Buffer.byteLength(notice, "utf8"));
      const half = Math.floor(budget / 2);
      displayText = `${sliceUtf8Head(headText, half)}${notice}${sliceUtf8Tail(tailText, budget - half)}`;
    }
    return {
      displayText,
      hostOutputPath,
      meta: {
        truncated: true,
        rawLines,
        rawBytes,
        keptLines,
        outputRef,
      },
    };
  }

  // Few lines (possibly 1 huge minified line), exceeded maxBytes.
  const notice = noticeTemplate("exceeded byte limit");
  const budget = Math.max(256, maxBytes - Buffer.byteLength(notice, "utf8"));
  const half = Math.floor(budget / 2);
  headText = sliceUtf8Head(rawOutput, half);
  tailText = sliceUtf8Tail(rawOutput, budget - half);
  const displayText = `${headText}${notice}${tailText}`;
  keptLines = contentLines.length;

  return {
    displayText,
    hostOutputPath,
    meta: {
      truncated: true,
      rawLines,
      rawBytes,
      keptLines,
      outputRef,
    },
  };
}
