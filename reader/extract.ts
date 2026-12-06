import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import type { ArticleImage } from "./types";
import { challengeSignals, isChallengeHtml, isServiceTitle } from "./validation.ts";

// Compatibility exports; retrieval settings now live with the method catalog.
export { userAgentFor, GOOGLEBOT_UA, BINGBOT_UA, FACEBOOK_UA, TWITTER_UA } from "./methods.ts";
export { isChallengeHtml, challengeSignals };

function meta(doc: Document, sel: string): string {
  const el = doc.querySelector(sel);
  return (el?.getAttribute("content") || "").trim();
}

function ldArticle(doc: Document): { body: string; headline: string; author: string; date: string } | null {
  const nodes = [...doc.querySelectorAll('script[type="application/ld+json"]')];
  for (const node of nodes) {
    const raw = node.textContent || "";
    if (!raw.includes("articleBody") && !raw.includes("Article")) continue;
    try {
      const data = JSON.parse(raw) as unknown;
      const list = Array.isArray(data) ? data : [data];
      for (const item of list) {
        const found = findArticleNode(item);
        if (found?.body) return found;
      }
    } catch {
      /* ignore broken json-ld */
    }
  }
  return null;
}

function findArticleNode(node: unknown, depth = 0): { body: string; headline: string; author: string; date: string } | null {
  if (depth > 20) return null;
  if (!node || typeof node !== "object") return null;
  const rec = node as Record<string, unknown>;
  if (typeof rec.articleBody === "string" && rec.articleBody.trim().length > 200) {
    const authorRaw = rec.author;
    let author = "";
    if (typeof authorRaw === "string") author = authorRaw;
    else if (authorRaw && typeof authorRaw === "object" && "name" in authorRaw) {
      author = String((authorRaw as { name?: unknown }).name ?? "");
    } else if (Array.isArray(authorRaw) && authorRaw[0] && typeof authorRaw[0] === "object") {
      author = String((authorRaw[0] as { name?: unknown }).name ?? "");
    }
    return {
      body: rec.articleBody.trim(),
      headline: typeof rec.headline === "string" ? rec.headline : "",
      author,
      date: typeof rec.datePublished === "string" ? rec.datePublished : "",
    };
  }
  if (Array.isArray(rec["@graph"])) {
    for (const child of rec["@graph"]) {
      const hit = findArticleNode(child, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function absUrl(src: string, base: string): string {
  try {
    return new URL(src, base).href;
  } catch {
    return src;
  }
}

function imagesFrom(root: ParentNode, base: string): ArticleImage[] {
  const out: ArticleImage[] = [];
  const seen = new Set<string>();
  for (const img of root.querySelectorAll("img")) {
    const src = img.getAttribute("src") || img.getAttribute("data-src") || "";
    if (!src || src.startsWith("data:")) continue;
    const href = absUrl(src, base);
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({ alt: (img.getAttribute("alt") || "").trim(), src: href });
    if (out.length >= 12) break;
  }
  return out;
}

export type ParsedPage = {
  title: string;
  author: string;
  published: string;
  updated: string;
  text: string;
  images: ArticleImage[];
};

/** DOM textContent does not insert paragraph boundaries (notably in linkedom). */
function readableText(content: string): string {
  const { document } = parseHTML(`<html><body>${content}</body></html>`);
  for (const br of document.querySelectorAll("br")) br.replaceWith(document.createTextNode("\n"));
  for (const block of document.querySelectorAll("p,div,section,article,h1,h2,h3,h4,h5,h6,li,blockquote,pre,figcaption,tr")) {
    block.appendChild(document.createTextNode("\n\n"));
  }
  return document.body.textContent || "";
}

/** True when the document title is a challenge or application-shell title. */
function isChallengeTitle(docTitle: string): boolean {
  const value = docTitle.trim();
  if (!value) return false;
  return isServiceTitle(value) || challengeSignals(value).length > 0;
}

export function parseArticleHtml(html: string, pageUrl: string): ParsedPage | null {
  if (!html || html.length < 400) return null;
  if (isChallengeHtml(html)) return null;

  // Skip non-HTML content (markdown, plain text, JSON from services like Jina AI)
  const trimmed = html.trim();
  if (!trimmed.startsWith("<")) {
    // Not HTML - likely markdown/plain text from text extraction services
    return null;
  }

  const { document } = parseHTML(html);
  if (!document || typeof document.querySelector !== "function") {
    return null;
  }
  const docTitle = (document.querySelector("title")?.textContent || "").trim();
  if (isChallengeTitle(docTitle)) return null;

  const ld = ldArticle(document);
  const readable = new Readability(document, { maxElemsToParse: 50_000 }).parse();

  const title =
    readable?.title?.trim() ||
    ld?.headline ||
    meta(document, 'meta[property="og:title"]') ||
    docTitle ||
    "";
  // Author from structured byline only — no ld+json or meta fallbacks.
  const author = readable?.byline?.trim() || "";
  const published =
    ld?.date ||
    meta(document, 'meta[property="article:published_time"]') ||
    meta(document, 'meta[name="pubdate"]') ||
    meta(document, 'meta[name="date"]') ||
    "";
  const updated =
    meta(document, 'meta[property="article:modified_time"]') ||
    meta(document, 'meta[name="modified_time"]') ||
    "";

  const text = (readable?.content ? readableText(readable.content) : readable?.textContent || ld?.body || "")
    .replace(/\n{3,}/g, "\n\n").trim();
  const images = readable?.content
    ? imagesFrom(parseHTML(readable.content).document, pageUrl)
    : imagesFrom(document, pageUrl);

  if (text.length < 280) return null;
  return { title, author, published, updated, text, images };
}

const SHELL =
  /paste a link and read|no link handy|type removepaywall|12ft ladder|this page is a placeholder|search the archive|wayback machine has not archived|enter a url to remove|article not found|404.{0,20}article|couldn't find the article|we couldn't find|freedium - freedium|enable javascript to view|please enable javascript|access denied|subscription required|subscribe to read|subscribe to continue|sign up to read|create an account to read|this article is for subscribers/i;

export function looksLikeShell(title: string, text: string): boolean {
  return SHELL.test(`${title}\n${text.slice(0, 900)}`);
}

export function isSubstantial(text: string): boolean {
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 40);
  return text.length >= 1400 && paragraphs.length >= 4;
}

export function toMarkdown(input: {
  title: string;
  author: string;
  published: string;
  updated?: string;
  originalUrl: string;
  text: string;
  images: ArticleImage[];
  partial: boolean;
  retrieved?: string;
}): string {
  const lines = [
    "## Article",
    "",
    `**Title:** ${input.title || "Unknown"}`,
    `**Author:** ${input.author || "Unknown"}`,
    `**Published:** ${input.published || "Unknown"}`,
    input.updated ? `**Updated:** ${input.updated}` : "",
    input.retrieved ? `**Retrieved:** ${input.retrieved}` : "",
    `**Original URL:** ${input.originalUrl}`,
    input.partial ? "**Note:** Text looks short or incomplete." : "",
    "",
    input.text,
    "",
    "---",
    "",
    "## Images",
    ...(input.images.length
      ? input.images.map((img) => `- ${img.alt || "image"}: ${img.src}`)
      : ["- none"]),
    "",
  ];
  return lines.filter((line, i, arr) => !(line === "" && arr[i - 1] === "" && i < 8)).join("\n");
}
