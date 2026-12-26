import { createHash } from "node:crypto";

/**
 * Canonicalize a bash command string for zero-cost repeat detection.
 * Drops blank lines and pure `#` comment lines (while preserving shebangs `#!`),
 * trims each line, collapses horizontal whitespace, and joins with "; ".
 */
export function normalizeBashCommand(cmd: string): string {
  const lines = cmd
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (line.startsWith("#") && !line.startsWith("#!")) return false;
      return true;
    })
    .map((line) => line.replace(/[ \t]+/g, " "));
  return lines.join("; ");
}

/** Stable short signature for a normalized bash action (used only for `repeat` tagging). */
export function computeBashSignature(cmd: string): string {
  const normalized = normalizeBashCommand(cmd);
  const digest = createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
  return `bash:${digest}`;
}

/** Single-line compact preview of a bash command for logs and Decide graph projections. */
export function commandPreview(cmd: string, maxLen = 120): string {
  const singleLine = cmd.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, Math.max(0, maxLen - 3))}...`;
}
