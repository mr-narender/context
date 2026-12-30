/** Download the plain-text pages a vendor lists in llms.txt, a sitemap or an Apple framework index. */
import { setTimeout as delay } from "node:timers/promises";
import type { IngestionDiagnostic } from "@neuledge/context";
import pRetry, { AbortError } from "p-retry";
import type { PageListSource } from "./definition.js";
import { compileGlob } from "./glob.js";
import { ingestionErrorReason } from "./ingestion.js";

const MAX_PAGE_CHARS = 10 * 1024 * 1024;
/** The sitemap standard allows files of 50 MB. */
const MAX_SITEMAP_CHARS = 50 * 1024 * 1024;
/** Indexes usually list a few dead pages; more than this share means something is wrong. */
const MAX_FAILED_SHARE = 0.05;
/** Apple's page for a type already lists these with their summaries. */
const APPLE_MEMBERS = new Set(["property", "method", "init", "case", "op"]);

interface AppleNode {
  path?: string;
  type?: string;
  children?: AppleNode[];
}

/** AWS answers 403 to everything for a while after some thousand quick requests. */
const AWS_HOST = "docs.aws.amazon.com";
const requestGap = (host: string) => (host === AWS_HOST ? 60 : 15);
const nextRequest = new Map<string, number>();

/** Space requests per host, across all packages built in this run. */
async function waitForTurn(url: string): Promise<void> {
  const { host } = new URL(url);
  const at = Math.max(Date.now(), nextRequest.get(host) ?? 0);
  nextRequest.set(host, at + requestGap(host));
  await delay(at - Date.now());
}

async function fetchText(url: string): Promise<string> {
  return pRetry(
    async () => {
      await waitForTurn(url);
      const response = await fetch(url, {
        signal: AbortSignal.timeout(60_000),
        headers: {
          "User-Agent":
            "context-registry/1.0 (+https://github.com/neuledge/context)",
        },
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}: ${url}`);
        if (response.status === 429 || response.status >= 500) throw error;
        throw new AbortError(error);
      }
      const text = await response.text();
      const limit = url.endsWith(".xml") ? MAX_SITEMAP_CHARS : MAX_PAGE_CHARS;
      if (text.length > limit) throw new AbortError(`Too large: ${url}`);
      return text;
    },
    { retries: 3, minTimeout: 1000 },
  );
}

function appleLinks(nodes: AppleNode[]): string[] {
  return nodes.flatMap((node) => [
    ...(node.path && !APPLE_MEMBERS.has(node.type ?? "") ? [node.path] : []),
    ...appleLinks(node.children ?? []),
  ]);
}

const sitemaps = new Map<string, Promise<string[]>>();

/** One sitemap serves several packages and can be very large, so read it once per run. */
function readIndex(url: string): Promise<string[]> {
  if (!url.endsWith(".xml")) return parseIndex(url);
  let links = sitemaps.get(url);
  if (!links) {
    links = parseIndex(url);
    sitemaps.set(url, links);
    links.catch(() => sitemaps.delete(url));
  }
  return links;
}

async function parseIndex(url: string): Promise<string[]> {
  const text = await fetchText(url);
  if (text.startsWith("{")) {
    const { swift, data } = JSON.parse(text).interfaceLanguages ?? {};
    return appleLinks(swift?.length ? swift : (data ?? []));
  }
  // Translated twins ("?hl=de") are dropped here: they are most of a large sitemap.
  const sitemap = [...text.matchAll(/<loc>\s*([^<\s?]+)\s*</g)].map(
    (m) => m[1] as string,
  );
  if (!sitemap.length && !text.includes("<urlset"))
    return [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] as string);
  const nested = sitemap.filter((link) => link.endsWith(".xml"));
  if (!nested.length) return sitemap;
  const links: string[] = [];
  const missing: string[] = [];
  const worker = async () => {
    for (let child = nested.pop(); child; child = nested.pop()) {
      try {
        for (const link of await parseIndex(child)) links.push(link);
      } catch (error) {
        // Android lists a last part that does not exist.
        if (!String(error).includes("HTTP 404") || missing.push(child) > 1)
          throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return links;
}

/** Same host only. Without a suffix, only links that already are Markdown count. */
function selectPages(links: string[], source: PageListSource): string[] {
  const root = new URL(source.url);
  const include = source.include_paths?.map(compileGlob);
  const exclude = source.exclude_paths?.map(compileGlob) ?? [];
  const pages = new Set<string>();
  for (const link of links) {
    if (!URL.canParse(link, root)) continue;
    const url = new URL(link, root);
    if (url.origin !== root.origin || url.search) continue;
    const path = url.pathname.replace(/^\/|\/$/g, "");
    if (!path || (!source.suffix && !/\.md(\.txt)?$/.test(path))) continue;
    if (include && !include.some((glob) => glob.test(path))) continue;
    if (exclude.some((glob) => glob.test(path))) continue;
    pages.add(`${root.origin}/${path}${source.suffix ?? ""}`);
  }
  return [...pages].sort();
}

export async function downloadPageList(
  source: PageListSource,
  diagnostics: IngestionDiagnostic[] = [],
): Promise<Array<{ path: string; content: string }>> {
  const urls = selectPages(await readIndex(source.url), source);
  if (!urls.length) throw new Error(`No pages listed in ${source.url}`);
  if (urls.length > source.max_pages)
    throw new Error(
      `${source.url} lists ${urls.length} pages, more than max_pages (${source.max_pages})`,
    );
  const files: Array<{ path: string; content: string }> = [];
  let failed = 0;
  let lastError: unknown;
  let cursor = 0;
  const worker = async () => {
    for (let url = urls[cursor++]; url; url = urls[cursor++]) {
      const path = decodeURIComponent(new URL(url).pathname.slice(1)).replace(
        /(\.md)?(\.txt)?$/,
        ".md",
      );
      try {
        const content = await fetchText(url);
        // A site that answers with its web page instead of Markdown.
        if (/^\s*<(!doctype|html)/i.test(content))
          throw new Error(`Expected Markdown, received HTML: ${url}`);
        files.push({ path, content });
      } catch (error) {
        failed++;
        lastError = error;
        diagnostics.push({
          path,
          kind: "file",
          outcome: "read-error",
          reason: ingestionErrorReason(error),
        });
        if (failed > urls.length * MAX_FAILED_SHARE) {
          cursor = urls.length;
          return;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: source.concurrency }, worker));
  if (failed > urls.length * MAX_FAILED_SHARE)
    throw new Error(
      `Too many failed pages from ${source.url}: ${ingestionErrorReason(lastError)}`,
    );
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}
