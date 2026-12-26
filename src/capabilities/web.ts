import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { ResolvedCapabilitiesConfig, WebSearchProvider } from "../types/config.js";

const MAX_REDIRECTS = 5;
const DEFAULT_USER_AGENT = "drink-agent/0.1 (host-capability)";

export type DnsLookupFn = (hostname: string) => Promise<string[]>;

export interface WebFetchResult {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  text: string;
  bytesRead: number;
  truncatedByBytes: boolean;
}

export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
}

function matchDomainRule(hostname: string, rule: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  const r = rule.toLowerCase().trim().replace(/^\*\./, "").replace(/\.$/, "");
  if (!r) return false;
  return h === r || h.endsWith(`.${r}`);
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0]!.toLowerCase();
  const ver = isIP(clean);
  if (ver === 4) return isPrivateIpv4(clean);
  if (ver === 6) {
    if (clean === "::1" || clean === "::") return true;
    if (clean.startsWith("::ffff:")) {
      const mapped = clean.slice(7);
      if (isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
    const first = clean.split(":")[0] || "0";
    const firstVal = Number.parseInt(first, 16);
    if (!Number.isNaN(firstVal)) {
      if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
      if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
    }
    return false;
  }
  return false;
}

async function defaultDnsLookup(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

export async function assertAllowedWebUrl(
  rawUrl: string,
  cfg: ResolvedCapabilitiesConfig["webFetch"],
  dnsLookup?: DnsLookupFn,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL scheme "${parsed.protocol}". Only http: and https: are allowed.`);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) {
    throw new Error("URL hostname is empty.");
  }

  if (cfg.denyDomains.some((rule) => matchDomainRule(host, rule))) {
    throw new Error(`Host "${host}" is blocked by webFetch.denyDomains.`);
  }
  if (
    cfg.allowDomains.length > 0 &&
    !cfg.allowDomains.some((rule) => matchDomainRule(host, rule))
  ) {
    throw new Error(`Host "${host}" is not in webFetch.allowDomains.`);
  }

  if (!cfg.allowPrivateHosts) {
    if (host === "localhost" || host.endsWith(".localhost")) {
      throw new Error(`Private/loopback host "${host}" is blocked (set allowPrivateHosts=true to override).`);
    }
    if (isIP(host) !== 0) {
      if (isPrivateIp(host)) {
        throw new Error(`Private/loopback IP "${host}" is blocked (set allowPrivateHosts=true to override).`);
      }
    } else {
      const resolveFn = dnsLookup ?? defaultDnsLookup;
      const addrs = await resolveFn(host);
      for (const addr of addrs) {
        if (isPrivateIp(addr)) {
          throw new Error(
            `Host "${host}" resolved to private/loopback IP "${addr}" (blocked by SSRF guard).`,
          );
        }
      }
    }
  }

  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#([0-9]+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

export function htmlToReadableText(html: string): string {
  let text = String(html ?? "");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  text = text.replace(/<h([1-6])\b[^>]*>/gi, (_m, lvl) => `\n\n${"#".repeat(Number(lvl))} `);
  text = text.replace(/<\/h[1-6]>/gi, "\n");
  text = text.replace(/<li\b[^>]*>/gi, "\n- ");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(p|div|section|article|tr|pre|blockquote|header|footer|main)>/gi, "\n");
  text = text.replace(/<(pre|code)\b[^>]*>/gi, "\n");
  text = text.replace(/<[^>]+>/g, "");
  text = decodeHtmlEntities(text);
  text = text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text;
}

async function readBodyLimited(
  res: Response,
  maxBytes: number,
): Promise<{ text: string; bytesRead: number; truncatedByBytes: boolean }> {
  if (!res.body) {
    return { text: "", bytesRead: 0, truncatedByBytes: false };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncatedByBytes = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remain = maxBytes - total;
        if (remain > 0) {
          chunks.push(value.subarray(0, remain));
          total += remain;
        }
        truncatedByBytes = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const buf = Buffer.concat(chunks);
  return {
    text: buf.toString("utf8"),
    bytesRead: total,
    truncatedByBytes,
  };
}

function buildTimeoutSignal(timeoutSec: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(Math.max(1, timeoutSec) * 1000);
  if (!externalSignal) return timeoutSignal;
  return AbortSignal.any([externalSignal, timeoutSignal]);
}

export async function fetchWebPage(
  url: string,
  cfg: ResolvedCapabilitiesConfig["webFetch"],
  opts?: {
    signal?: AbortSignal;
    maxChars?: number;
    fetchImpl?: typeof fetch;
    dnsLookup?: DnsLookupFn;
  },
): Promise<WebFetchResult> {
  const doFetch = opts?.fetchImpl ?? fetch;
  const signal = buildTimeoutSignal(cfg.timeoutSec, opts?.signal);
  let currentUrl = (await assertAllowedWebUrl(url, cfg, opts?.dnsLookup)).toString();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const res = await doFetch(currentUrl, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: {
        "user-agent": DEFAULT_USER_AGENT,
        accept: "text/html,application/xhtml+xml,text/plain,application/json,text/markdown,*/*;q=0.8",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        return {
          url,
          finalUrl: currentUrl,
          status: res.status,
          contentType: res.headers.get("content-type") ?? "",
          text: "",
          bytesRead: 0,
          truncatedByBytes: false,
        };
      }
      if (hop === MAX_REDIRECTS) {
        throw new Error(`Exceeded maximum redirect limit (${MAX_REDIRECTS}).`);
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = (await assertAllowedWebUrl(nextUrl, cfg, opts?.dnsLookup)).toString();
      continue;
    }

    const contentType = res.headers.get("content-type") ?? "";
    const body = await readBodyLimited(res, cfg.maxBytes);
    let text = /html/i.test(contentType) ? htmlToReadableText(body.text) : body.text;
    if (opts?.maxChars && text.length > opts.maxChars) {
      text = `${text.slice(0, opts.maxChars)}\n... [truncated ${text.length - opts.maxChars} chars]`;
    }
    return {
      url,
      finalUrl: currentUrl,
      status: res.status,
      contentType,
      text,
      bytesRead: body.bytesRead,
      truncatedByBytes: body.truncatedByBytes,
    };
  }

  throw new Error("Unexpected redirect loop exit.");
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  if (!m) return "";
  let val = m[1]!.trim();
  const cdata = val.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata) val = cdata[1]!.trim();
  return decodeHtmlEntities(val).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function parseBingRss(xml: string, limit: number): WebSearchHit[] {
  const hits: WebSearchHit[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null && hits.length < limit) {
    const block = m[1]!;
    const title = extractXmlTag(block, "title");
    const url = extractXmlTag(block, "link");
    const snippet = extractXmlTag(block, "description");
    if (title || url) {
      hits.push({ title: title || url, url, snippet });
    }
  }
  return hits;
}

function parseDuckDuckGoHtml(html: string, limit: number): WebSearchHit[] {
  const hits: WebSearchHit[] = [];
  const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippets: string[] = [];
  const snipRe = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = snipRe.exec(html)) !== null) {
    snippets.push(decodeHtmlEntities((sm[1] ?? sm[2] ?? "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim());
  }
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = linkRe.exec(html)) !== null && hits.length < limit) {
    let url = decodeHtmlEntities(m[1]!.trim());
    if (url.includes("uddg=")) {
      try {
        const parsed = new URL(url.startsWith("//") ? `https:${url}` : url);
        const target = parsed.searchParams.get("uddg");
        if (target) url = decodeURIComponent(target);
      } catch {
        // Keep raw URL.
      }
    }
    const title = decodeHtmlEntities(m[2]!.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    hits.push({ title: title || url, url, snippet: snippets[idx] ?? "" });
    idx += 1;
  }
  return hits;
}

function parseCustomJsonHits(payload: unknown, limit: number): WebSearchHit[] {
  let arr: unknown[] = [];
  if (Array.isArray(payload)) {
    arr = payload;
  } else if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.results)) arr = obj.results;
    else if (Array.isArray(obj.items)) arr = obj.items;
    else if (Array.isArray(obj.organic)) arr = obj.organic;
    else if (Array.isArray(obj.data)) arr = obj.data;
  }
  const hits: WebSearchHit[] = [];
  for (const item of arr) {
    if (hits.length >= limit) break;
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const title = String(rec.title ?? rec.name ?? rec.full_name ?? "").trim();
    const url = String(rec.url ?? rec.link ?? rec.html_url ?? "").trim();
    const snippet = String(rec.snippet ?? rec.description ?? rec.content ?? rec.summary ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (title || url) {
      hits.push({ title: title || url, url, snippet });
    }
  }
  return hits;
}

export async function searchWeb(
  query: string,
  cfg: ResolvedCapabilitiesConfig["webSearch"],
  opts?: {
    limit?: number;
    provider?: WebSearchProvider;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  },
): Promise<{ provider: WebSearchProvider; hits: WebSearchHit[] }> {
  const trimmed = String(query ?? "").trim();
  if (!trimmed) {
    throw new Error("Search query cannot be empty.");
  }
  const provider = opts?.provider ?? cfg.provider;
  const limit = Math.max(1, Math.min(25, Math.floor(opts?.limit ?? cfg.maxResults)));
  const doFetch = opts?.fetchImpl ?? fetch;
  const signal = buildTimeoutSignal(cfg.timeoutSec, opts?.signal);
  const encoded = encodeURIComponent(trimmed);
  const token = cfg.apiKeyEnv ? process.env[cfg.apiKeyEnv]?.trim() : undefined;

  if (provider === "bing_rss") {
    const res = await doFetch(`https://cn.bing.com/search?format=rss&q=${encoded}`, {
      method: "GET",
      signal,
      headers: { "user-agent": DEFAULT_USER_AGENT, accept: "application/rss+xml,application/xml,text/xml" },
    });
    if (!res.ok) throw new Error(`bing_rss search failed: HTTP ${res.status}`);
    const body = await readBodyLimited(res, 524_288);
    return { provider, hits: parseBingRss(body.text, limit) };
  }

  if (provider === "duckduckgo_html") {
    const res = await doFetch(`https://html.duckduckgo.com/html/?q=${encoded}`, {
      method: "GET",
      signal,
      headers: { "user-agent": DEFAULT_USER_AGENT, accept: "text/html" },
    });
    if (!res.ok) throw new Error(`duckduckgo_html search failed: HTTP ${res.status}`);
    const body = await readBodyLimited(res, 524_288);
    return { provider, hits: parseDuckDuckGoHtml(body.text, limit) };
  }

  if (provider === "github_code") {
    const headers: Record<string, string> = {
      "user-agent": DEFAULT_USER_AGENT,
      accept: "application/vnd.github+json",
    };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await doFetch(
      `https://api.github.com/search/repositories?q=${encoded}&per_page=${limit}`,
      { method: "GET", signal, headers },
    );
    if (!res.ok) throw new Error(`github_code search failed: HTTP ${res.status}`);
    const data = (await res.json()) as {
      items?: Array<{
        full_name?: string;
        html_url?: string;
        description?: string | null;
        stargazers_count?: number;
      }>;
    };
    const hits: WebSearchHit[] = (data.items ?? []).slice(0, limit).map((item) => ({
      title: `${item.full_name ?? "unknown"}${item.stargazers_count != null ? ` (★${item.stargazers_count})` : ""}`,
      url: item.html_url ?? "",
      snippet: item.description ?? "",
    }));
    return { provider, hits };
  }

  if (provider === "custom_json") {
    if (!cfg.customEndpoint || !cfg.customEndpoint.trim()) {
      throw new Error("webSearch.customEndpoint is required when provider='custom_json'.");
    }
    const endpoint = cfg.customEndpoint.includes("{query}")
      ? cfg.customEndpoint.replaceAll("{query}", encoded)
      : `${cfg.customEndpoint}${cfg.customEndpoint.includes("?") ? "&" : "?"}q=${encoded}`;
    const headers: Record<string, string> = {
      "user-agent": DEFAULT_USER_AGENT,
      accept: "application/json",
    };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await doFetch(endpoint, { method: "GET", signal, headers });
    if (!res.ok) throw new Error(`custom_json search failed: HTTP ${res.status}`);
    const data = await res.json();
    return { provider, hits: parseCustomJsonHits(data, limit) };
  }

  throw new Error(`Unsupported web search provider: ${String(provider)}`);
}
