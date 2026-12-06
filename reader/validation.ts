/** Challenge-page and empty-content detection for extraction results.
 *
 * Saves must never accept a CAPTCHA, security-check, loading, error,
 * archive-picker or application-shell page as an article. Detection combines
 * signals — known challenge phrases, a title that names a service or host
 * instead of the article, and disagreement with the requested headline — so a
 * real article is never rejected merely for mentioning CAPTCHAs and never for
 * its length alone. A rejected page produces no file at all.
 */

export type ArticleRejectionCode = "challenge_page" | "no_article_content";

/** Rejection carrying the machine-readable code jobs report to clients. */
export class ArticleRejected extends Error {
  readonly code: ArticleRejectionCode;
  constructor(code: ArticleRejectionCode, message: string) {
    super(message);
    this.name = "ArticleRejected";
    this.code = code;
  }
}

/** Phrases that only appear on bot-verification pages, not in article prose. */
const CHALLENGE_PHRASES = [
  "just a moment",
  "checking your browser before accessing",
  "cf-browser-verification",
  "attention required!",
  "complete the security check",
  "one more step",
  "why do i have to complete a captcha",
  "are you a robot",
  "verify you are human",
  "enable javascript and cookies to continue",
  "ddos protection by",
  "ray id:",
  "please enable javascript and try again",
] as const;

/** Titles that name the retrieval service or the host rather than an article. */
const SERVICE_TITLES = [
  /^archive\.(?:is|today|ph|md|li)$/i,
  /^archive(?:\.is)?\s*picker$/i,
  /^web\.archive\.org$/i,
  /^wayback\s*machine$/i,
  /^freedium(?:\s*mirror)?$/i,
  /^12ft(?:\.io)?$/i,
  /^smry(?:\.ai)?$/i,
  /^r\.jina\.ai$/i,
  /^textise$/i,
  /^cloudflare$/i,
  /^(?:just a moment|attention required!?|one more step|security check|browser verification|verification required|access denied|not available|loading|error|403 forbidden|401 unauthorized)$/i,
] as const;

/** Distinct challenge phrases found in the page or extracted text. */
export function challengeSignals(content: string): string[] {
  if (!content) return [];
  const lower = content.toLowerCase();
  return CHALLENGE_PHRASES.filter((phrase) => lower.includes(phrase));
}

/** True when the page carries at least two independent challenge signals. */
export function isChallengeHtml(html: string): boolean {
  return challengeSignals(html).length >= 2;
}

/** True when a title names a service or host rather than an article. */
export function isServiceTitle(title: string): boolean {
  const value = title.trim().replace(/(?:\.\.\.|…)+$/, "").trim();
  if (!value) return false;
  return SERVICE_TITLES.some((pattern) => pattern.test(value));
}

/** True when the title is the host of the page that was actually fetched. */
export function isHostTitle(title: string, sourceUrl?: string): boolean {
  if (!sourceUrl) return false;
  let host: string;
  try {
    host = new URL(sourceUrl).hostname.replace(/^www\./, "");
  } catch {
    return false;
  }
  if (!host) return false;
  const value = title.trim().toLowerCase().replace(/^www\./, "").replace(/[.\s]+$/, "");
  return value === host || value === host.split(".")[0];
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "after", "over", "into", "its",
  "his", "her", "are", "was", "has", "new", "wsj", "wall", "street", "journal", "says",
  "said", "how", "why", "what", "when", "who", "all", "out", "not", "but", "you", "your",
  "our", "can", "may", "will", "about", "say",
]);

function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

/** Do the feed headline and the extracted headline describe the same story? */
export function titlesAgree(feedTitle: string, articleTitle: string): boolean {
  const wanted = titleWords(feedTitle);
  const found = titleWords(articleTitle);
  if (!wanted.length || !found.length) return true;
  const shared = wanted.filter((word) => found.includes(word)).length;
  if (shared >= 2) return true;
  return shared >= 1 && Math.min(wanted.length, found.length) <= 3;
}

/** Feed-supplied headline and extracted headline disagree. */
export function feedTitleMismatch(feedTitle: string | undefined, articleTitle: string): boolean {
  const feed = feedTitle?.trim() || "";
  const article = articleTitle?.trim() || "";
  if (!feed || !article) return false;
  return !titlesAgree(feed, article);
}

export type ArticleValidationInput = {
  title: string;
  text: string;
  feedTitle?: string;
  html?: string;
  sourceUrl?: string;
};

/** Reason this extraction must not be saved, or null when it is an article. */
export function articleRejection(article: ArticleValidationInput): ArticleRejectionCode | null {
  const title = article.title?.trim() || "";
  const text = article.text ?? "";
  if (!text.trim() || text.trim().length < 280) return "no_article_content";

  const phrases = new Set(challengeSignals(text));
  for (const phrase of challengeSignals(article.html || "")) phrases.add(phrase);
  const serviceTitle = isServiceTitle(title);
  const hostTitle = isHostTitle(title, article.sourceUrl);
  const mismatch = feedTitleMismatch(article.feedTitle, title);

  if (serviceTitle || hostTitle) return "challenge_page";
  if (phrases.size >= 2) return "challenge_page";
  if (phrases.size >= 1 && (mismatch || serviceTitle || hostTitle)) return "challenge_page";
  return null;
}

const CHALLENGE_MESSAGE = "Challenge page detected (CAPTCHA or verification required).";
const NO_CONTENT_MESSAGE = "The page did not contain an article to save.";

/** Throw the rejection this article deserves, or return it untouched. */
export function assertSaveableArticle<T extends { title: string; text: string }>(
  article: T & ArticleValidationInput,
): T {
  const code = articleRejection(article);
  if (code) throw new ArticleRejected(code, code === "challenge_page" ? CHALLENGE_MESSAGE : NO_CONTENT_MESSAGE);
  return article;
}

/** Feed-supplied headline text is untrusted; keep it from breaking the file. */
export function safeFeedText(value: string, maxLength: number): string {
  return value
    // eslint-disable-next-line no-control-regex -- strip control bytes that must never reach a file.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}