/** WSJ-specific article text cleanup.
 *
 * Removes clutter that extraction pulls out of WSJ pages but that is not part of
 * the article body: AI summary boxes, ticker widgets, video player error text,
 * chart axis labels, the stray hash after the copyright sentence, author
 * biographies and archive.is image links. Body paragraphs, the dateline, photo
 * credits and "Corrections & Amplifications" sections are preserved; when a
 * rule is uncertain the text is left in place.
 *
 * Every transform is idempotent, and the function runs before character counts,
 * byte counts and hashes are computed, only for wsj.com URLs.
 */

/** Headings that introduce the AI-generated "key points" box. */
const AI_SUMMARY_HEADINGS = [
  "key points",
  "what to know",
  "what you need to know",
  "by the numbers",
  "what's news",
  "the bottom line",
];

/** Lines that end the AI summary box (its own disclaimer and "View more"). */
const AI_SUMMARY_TERMINATORS = [/^this summary was generated with ai/i, /^view more\b/i];

/** Ticker widgets: symbol + quote, with or without the change or arrow glyph. */
const TICKER_WIDGETS = [
  /\s*\b[A-Z]{1,5}\s+[+\-−]?\$?\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*[+-]\s*\d+(?:\.\d+)?\s*\(\s*[+-]?\d+(?:\.\d+)?\s*%\s*\)/g,
  /\s*\b[A-Z]{1,5}\s+[+\-−]?\$?\d{1,3}(?:,\d{3})*(?:\.\d+)?%?\s*(?:increase|decrease)\s*;?\s*(?:up|down)\s+pointing\s+triangle/gi,
  /\s*\b[A-Z]{1,5}\s+[+\-−]?\$?\d{1,3}(?:,\d{3})*(?:\.\d+)?%?\s*;?\s*(?:up|down)\s+pointing\s+triangle/gi,
];

/** Video player placeholders, including the WSJ "error occurred" string. */
const VIDEO_PLAYER_TEXT = [
  /An error occurred\.\s*Please try again later\.?/gi,
  /\bVideo player is loading…?\.?/gi,
  /\b(?:Video unavailable|Video playback error|This video is not available)\b/gi,
];

/** One chart axis label or value: a number with an optional unit, nothing else. */
const AXIS_LABEL_LINE = /^\s*(?:[+\-−]?[$€£]\s?)?\d[\d,]*(?:\.\d+)?\s*(?:%|[MKBkmb])?\s*$/;

/** A stray 32+ character hex string, as written after the copyright sentence. */
const STRAY_HASH = /\b[0-9A-Fa-f]{32,}\b/g;

/** The copyright sentence that precedes the stray hash and author bios. */
const COPYRIGHT_LINE = /©|copyright|all rights reserved/i;

/** Phrases that mark a trailing paragraph as the author's biography. */
const BIO_SIGNATURE =
  /\b(?:is a|are a|had been|has covered|has reported|writes for|joined|covers|formerly|previously|also contributes|reported for|wrote for)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function trimLineEnds(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))
    .join("\n");
}

/** Remove the AI summary block, including its bullets, disclaimer and "View more". */
function removeAiSummaries(text: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  let dropping = false;
  for (const line of lines) {
    if (!dropping) {
      const heading = line.trim().toLowerCase().replace(/:$/, "");
      if (AI_SUMMARY_HEADINGS.includes(heading)) {
        dropping = true;
        continue;
      }
      kept.push(line);
      continue;
    }
    // Inside the box: its lines, then its disclaimer or "View more", are dropped.
    if (AI_SUMMARY_TERMINATORS.some((pattern) => pattern.test(line.trim()))) {
      dropping = false;
      continue;
    }
    if (line.trim() === "") {
      kept.push(line);
      dropping = false;
      continue;
    }
  }
  return kept.join("\n");
}

/** Remove ticker widgets but keep the surrounding sentence and company name. */
function removeTickerWidgets(text: string): string {
  return TICKER_WIDGETS.reduce((result, pattern) => result.replace(pattern, ""), text);
}

/** Remove video player placeholder text. */
function removeVideoPlayerErrors(text: string): string {
  return VIDEO_PLAYER_TEXT.reduce((result, pattern) => result.replace(pattern, ""), text);
}

/** Replace a run of chart axis labels with one omitted-chart marker. */
function replaceChartMarkers(text: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (!AXIS_LABEL_LINE.test(lines[index])) {
      kept.push(lines[index]);
      continue;
    }
    let end = index;
    while (end + 1 < lines.length && AXIS_LABEL_LINE.test(lines[end + 1])) end++;
    if (end === index) {
      // A lone number is ordinary text, not a chart.
      kept.push(lines[index]);
      continue;
    }
    const previous = kept[kept.length - 1]?.trim() ?? "";
    const caption = /:\s*$/.test(previous) ? previous.replace(/\s*:$/, "") : "";
    const source = /^source\s*:/i.test(lines[end + 1] ?? "")
      ? lines[end + 1].replace(/^source\s*:\s*/i, "")
      : "";
    const detail = [caption, source].filter(Boolean).join(" — source: ");
    kept.push(detail ? `[Chart omitted: ${detail}]` : "[Chart omitted]");
    if (source) end++;
    index = end;
  }
  return kept.join("\n");
}

/** Remove the stray hash written after the copyright sentence, keeping it. */
function removeStrayHashes(text: string): string {
  const lines = text.split("\n");
  let seenCopyright = false;
  let window = 0;
  return lines
    .map((line) => {
      if (COPYRIGHT_LINE.test(line)) {
        seenCopyright = true;
        window = 2;
        return line.replace(STRAY_HASH, "").replace(/[ \t]+$/, "");
      }
      if (seenCopyright && window > 0 && line.trim() !== "") {
        window--;
        return line.replace(STRAY_HASH, "").replace(/[ \t]+$/, "");
      }
      if (line.trim() === "") return line;
      seenCopyright = false;
      return line;
    })
    .join("\n");
}

function isBiographyLine(line: string, author: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^(?:photo|photograph|image|illustration|chart|graphic|correction)\b/i.test(trimmed)) return false;
  if (/corrections?\s*(?:&|and)\s*amplifications/i.test(trimmed)) return false;
  if (!new RegExp(escapeRegExp(author), "i").test(trimmed)) return false;
  return BIO_SIGNATURE.test(trimmed);
}

/** Remove author biographies that repeat the author's name in boilerplate. */
function removeAuthorBios(text: string, author: string): string {
  const trimmedAuthor = author?.trim();
  if (!trimmedAuthor) return text;
  const escaped = escapeRegExp(trimmedAuthor);
  const inBody = new RegExp(`(^|\\n)[^\\S\\n]*By\\s+${escaped}\\s+${escaped}\\s[^\\n]*`, "gi");
  const withoutInlineBio = text.replace(inBody, "$1");
  const lines = withoutInlineBio.split("\n");
  let footer = -1;
  for (let index = lines.length - 1; index >= 0; index--) {
    if (COPYRIGHT_LINE.test(lines[index])) {
      footer = index;
      break;
    }
  }
  if (footer < 0) return withoutInlineBio;
  return [...lines.slice(0, footer + 1), ...lines.slice(footer + 1).filter((line) => !isBiographyLine(line, trimmedAuthor))].join(
    "\n",
  );
}

/** Remove archive.is image lists and their subdomain links. */
function removeArchiveImageLists(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^(?:Image|Photo|Picture)\s+\d+\s+of\s+\d+\b/i.test(line.trim()))
    .filter((line) => !/^view larger image\b/i.test(line.trim()))
    .filter((line) => !/^\s*(?:https?:\/\/)?(?:archive|archive\.today|is)\.[a-z]{2,3}\/\S*\s*$/i.test(line))
    .join("\n");
}

function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

/** Apply all WSJ-specific cleanup transforms to extracted article text. */
export function cleanupWsjText(text: string, author: string): string {
  let result = text;
  result = removeAiSummaries(result);
  result = removeTickerWidgets(result);
  result = removeVideoPlayerErrors(result);
  result = replaceChartMarkers(result);
  result = removeStrayHashes(result);
  result = removeAuthorBios(result, author);
  result = removeArchiveImageLists(result);
  result = trimLineEnds(result);
  return collapseBlankLines(result);
}

/** Detect WSJ URLs from the canonical article URL. */
export function isWsjUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host === "wsj.com";
  } catch {
    return false;
  }
}
