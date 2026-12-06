/** Normalisation for headline and publication metadata taken from feeds.
 *
 * A publisher headliner supplies the headline and the publication time for each
 * article. These fields come from external feeds, so this module strips the
 * decorations readers do not want (`WallHop | `, ` - WSJ `), converts the
 * publication time to a single ISO-8601 UTC form, and resolves the `Updated`
 * datelines WSJ prints into update times. Nothing here turns a capture or
 * retrieval time into a publication time.
 */

/** Decorations readers must never see in a saved headline. */
const TITLE_PREFIXES = [
  /^wallhop\s*\|\s*/i,
  /^folio\s*\|\s*/i,
  /^reader\s*\|\s*/i,
  /^freedium\s*\|\s*/i,
  /^r\.jina\.ai\s*\|\s*/i,
  /^12ft\.io\s*\|\s*/i,
  /^textise\s*\|\s*/i,
  /^archive\.(?:is|today|ph|md|li)\s*\|\s*/i,
] as const;

const TITLE_SUFFIXES = [
  /\s*[-|]\s*oficial\s*\|\s*wsj$/i,
  /\s*[-|]\s*wsj$/i,
  /\s*[-|]\s*the\s+wall\s+street\s+journal$/i,
  /\s*[-|]\s*financial\s+news$/i,
] as const;

/** Decorate a feed headline: trim, strip services, drop publisher endings. */
export function cleanArticleTitle(value: string | undefined): string {
  // eslint-disable-next-line no-control-regex -- strip C0/C1 control bytes, not matching text.
  let title = (value || "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  let changed = true;
  while (changed && title) {
    changed = false;
    for (const pattern of TITLE_PREFIXES) {
      const next = title.replace(pattern, "");
      if (next !== title) {
        title = next.trim();
        changed = true;
      }
    }
    for (const pattern of TITLE_SUFFIXES) {
      const next = title.replace(pattern, "");
      if (next !== title) {
        title = next.trim();
        changed = true;
      }
    }
  }
  title = title.replace(/\s+$/, "");
  return title;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

/** A `Dec. 5, 4:28 pm` style date. These values are US Eastern. */
const EASTERN_RE =
  /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s*(?:(\d{4})\s*,?\s*)?(\d{1,2}):(\d{2})\s*([ap])\.?m\.?(?:\s*(?:et|est|edt|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt))?$/i;

const OFFSET_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Milliseconds that America/New_York is ahead of UTC at this instant. */
function easternOffsetMs(utcMs: number): number {
  const parts = OFFSET_FORMATTER.formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value || 0);
  const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return local - utcMs;
}

/** Convert Eastern wall-clock components to an ISO-8601 UTC instant. */
function easternToUtc(year: number, month: number, day: number, hour: number, minute: number): string {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offset = easternOffsetMs(guess);
  const refined = easternOffsetMs(guess - offset);
  const utc = refined === offset ? guess - offset : guess - refined;
  return new Date(utc).toISOString();
}

/** Parse a `Dec. 5, 4:28 pm` (no year: sit in the same year) dateline. */
function parseEastern(value: string, referenceYear?: number): string | null {
  const match = EASTERN_RE.exec(value.trim());
  if (!match) return null;
  const month = MONTHS.findIndex((abbr) => match[1].slice(0, 3).toLowerCase() === abbr);
  if (month < 0) return null;
  let hour = Number(match[4]);
  const minute = Number(match[5]);
  const ampm = match[6].toLowerCase();
  if (ampm === "p" && hour < 12) hour += 12;
  if (ampm === "a" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const year = match[3] ? Number(match[3]) : referenceYear || new Date().getUTCFullYear();
  return easternToUtc(year, month + 1, Number(match[2]), hour, minute);
}

/** Convert a publication date to one ISO-8601 UTC instant, or keep it as-is. */
export function normalizePublished(value: string | undefined): string {
  const raw = (value || "").trim();
  if (!raw) return "";
  const trimmed = raw.replace(/\s+/, " ");
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.test(trimmed)) {
    const iso = trimmed.replace(" ", "T");
    const withZone = /[Zz]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`;
    const parsed = new Date(withZone);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : raw;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : raw;
  }
  const eastern = parseEastern(trimmed);
  if (eastern) return eastern;
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : raw;
}

/** Find the `Updated Dec. 4, 8:19 pm` dateline in the article body. */
export function updatedDateline(text: string): string | null {
  const match = /^\s*(Updated|Revised)\s+((?:[A-Za-z]{3,9})\.?\s+\d{1,2}(?:,?\s*20\d{2})?,?\s*[^.\n]*?[ap]\.?m\.?)(?:\s*(?:et|est|edt|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt)\b)?\s*$/im.exec(text);
  return match ? parseEastern(match[2]) : null;
}

/** Find a plain `Dec. 4, 10:00 pm` dateline in the article body. */
export function publishedDateline(text: string): string | null {
  const match = /(?:^|\n)\s*((?:[A-Za-z]{3,9})\.?\s+\d{1,2}(?:,?\s*20\d{2})?,?\s*[^.\n]*?[ap]\.?m\.?)(?:\s*(?:et|est|edt|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt)\b)?\s*$/im.exec(text);
  return match ? parseEastern(match[1]) : null;
}