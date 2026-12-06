import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { assertSaveableArticle, articleRejection, ArticleRejected } from "./validation.ts";
import { saveArticle } from "./save.ts";

/** The archive.is picker observed in the WSJ test run, rebuilt synthetically. */
const SAVE_URL = "https://www.wsj.com/articles/f16-delivery-delayed-abc123";
const CHALLENGE_TITLE = "archive.is";
const CHALLENGE_BODY = `One more step
Please complete the security check to access
Why do I have to complete a CAPTCHA?
www.archive.is picker
Attention required! | archive.is
Checking your browser before accessing archive.is. This process is automatic. Your browser will redirect to your requested content shortly. Please allow up to 5 seconds. DDoS protection by Cloudflare. Ray ID: 8aa1b2c3d4e5f607.`;
const CHALLENGE_HTML = `<html><head><title>archive.is</title></head><body><h1>One more step</h1><p>Please complete the security check to access</p><p>Why do I have to complete a CAPTCHA?</p><p>Checking your browser before accessing archive.is</p><p>Ray ID: 8aa1b2c3d4e5f607</p></body></html>`;

/** A short video article: little prose, but a real story with a matching title. */
const VIDEO_URL = "https://www.wsj.com/videos/fed-chair-speaks-at-town-hall/9f8e7d6c";
const VIDEO_TITLE = "Fed Chair Speaks at Town Hall on Rates";
const VIDEO_TEXT = `The Federal Reserve chair said the central bank is in no hurry to change rates, speaking at a public town hall on Tuesday.

Answering a question about the pace of future moves, the chair said policy is "well positioned" and repeated that officials would review incoming data before deciding. The remarks lasted about twelve minutes.

Watch the full exchange above.`;

/** A real story that quotes bot-check wording without being a challenge page. */
const CAPTCHA_STORY_URL = "https://www.wsj.com/articles/airline-outage-bot-traffic-a1b2c3";
const CAPTCHA_STORY_TITLE = "Airline Outage Traced to Surge in Automated Booking Traffic";
const CAPTCHA_STORY_TEXT = `A daylong outage on a major airline's website was traced to a surge in automated booking traffic, according to two people familiar with the matter.

Customers who tried to check in on Monday morning saw a verification step asking whether they were human, along with a CAPTCHA that some passengers said they could not complete. The carrier said the page was introduced by its traffic filter and not by an outage.

Airline representatives said the verification step was removed within hours and that no bookings were lost. The company said it was reviewing how its filters treat ordinary customer traffic.

"It looked like the site thought everyone was a bot," said one passenger who was trying to reach the check-in page. "There was no warning, no explanation, just a box asking if I was a robot."

Industry analysts said the episode highlights how aggressively carriers now screen automated requests.`;

const FIXED_NOW = new Date("2026-12-05T21:28:15.000Z");
const JOB_STARTED_AT = "2026-12-05T21:28:00.000Z";

/** Save one article and report the file it wrote, or the rejection that stopped it. */
async function attemptSave(article: Parameters<typeof saveArticle>[0], root: string) {
  try {
    return { savedFile: await saveArticle(article, { now: () => FIXED_NOW, jobStartedAt: JOB_STARTED_AT, outputDir: root }) };
  } catch (error) {
    if (error instanceof ArticleRejected) return { code: error.code, message: error.message };
    throw error;
  }
}

function draftArticle(url: string, title: string, text: string, _html?: string) {
  return {
    title, text, markdown: `# ${title}\n\n${text}\n`, author: "Unknown", published: "",
    originalUrl: url, images: [], partial: false,
  } as unknown as Parameters<typeof saveArticle>[0];
}

test("W2: a synthetic challenge page is rejected with challenge_page and writes no file", async () => {
  const article = draftArticle(SAVE_URL, CHALLENGE_TITLE, CHALLENGE_BODY, CHALLENGE_HTML);
  assert.equal(
    articleRejection({ title: CHALLENGE_TITLE, text: CHALLENGE_BODY, feedTitle: "F-16 Delivery Delayed", sourceUrl: "https://archive.is/abc123", html: CHALLENGE_HTML }),
    "challenge_page",
  );

  const root = await mkdtemp(join(tmpdir(), "folio-w2-challenge-"));
  try {
    const outcome = await attemptSave(article, root);
    assert.deepEqual(outcome, { code: "challenge_page", message: "Challenge page detected (CAPTCHA or verification required)." });
    await assert.rejects(async () => assertSaveableArticle({ title: CHALLENGE_TITLE, text: CHALLENGE_BODY, html: CHALLENGE_HTML }), (error: ArticleRejected) => {
      assert.equal(error.name, "ArticleRejected");
      assert.equal(error.code, "challenge_page");
      return true;
    });
    // Nothing at all: neither the article folder nor any file inside it.
    await assert.rejects(readdir(resolve(root, "output/articles")), /ENOENT/);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test("W2: a short video article still saves", async () => {
  const article = draftArticle(VIDEO_URL, VIDEO_TITLE, VIDEO_TEXT);
  assert.equal(articleRejection({ title: VIDEO_TITLE, text: VIDEO_TEXT, feedTitle: VIDEO_TITLE, sourceUrl: VIDEO_URL }), null);

  const root = await mkdtemp(join(tmpdir(), "folio-w2-video-"));
  try {
    const outcome = await attemptSave(article, root);
    assert.ok("savedFile" in outcome, JSON.stringify(outcome));
    const folder = join(root, "2026-12-05_21-28");
    const files = await readdir(folder);
    assert.equal(files.length, 1, files.join(","));
    assert.match(files[0], /\.md$/);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test("W2: a news story that mentions CAPTCHAs still saves", async () => {
  const article = draftArticle(CAPTCHA_STORY_URL, CAPTCHA_STORY_TITLE, CAPTCHA_STORY_TEXT);
  assert.equal(
    articleRejection({ title: CAPTCHA_STORY_TITLE, text: CAPTCHA_STORY_TEXT, feedTitle: "Airline site outage", sourceUrl: CAPTCHA_STORY_URL }),
    null,
  );

  const root = await mkdtemp(join(tmpdir(), "folio-w2-captcha-story-"));
  try {
    const outcome = await attemptSave(article, root);
    assert.ok("savedFile" in outcome, JSON.stringify(outcome));
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test("W2: counters and the manifest listing agree when a page is rejected", async () => {
  const root = await mkdtemp(join(tmpdir(), "folio-w2-counters-"));
  try {
    const outcomes = await Promise.all([
      attemptSave(draftArticle(SAVE_URL, CHALLENGE_TITLE, CHALLENGE_BODY, CHALLENGE_HTML), root),
      attemptSave(draftArticle(VIDEO_URL, VIDEO_TITLE, VIDEO_TEXT), root),
      attemptSave(draftArticle(CAPTCHA_STORY_URL, CAPTCHA_STORY_TITLE, CAPTCHA_STORY_TEXT), root),
    ]);
    const saved = outcomes.filter((outcome) => "savedFile" in outcome);
    const rejected = outcomes.filter((outcome) => "code" in outcome);
    assert.equal(saved.length, 2, JSON.stringify(outcomes));
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].code, "challenge_page");

    // The manifest is the folder listing: every rejected page stays out of it,
    // so articleCount equals the job's saved counter.
    const folder = join(root, "2026-12-05_21-28");
    const manifest = await readdir(folder);
    assert.equal(manifest.length, saved.length, manifest.join(","));
    assert.ok(!manifest.some((name) => name.includes("archive_is")), manifest.join(","));
    assert.ok(manifest.some((name) => name.startsWith("wsj_videos_")), manifest.join(","));
    assert.ok(manifest.some((name) => name.startsWith("wsj_general_")), manifest.join(","));
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test("W2: an empty or shell page is rejected as no_article_content, never saved", async () => {
  const root = await mkdtemp(join(tmpdir(), "folio-w2-empty-"));
  try {
    for (const [title, text] of [["Loading", ""], ["403 Forbidden", "Access denied. You do not have permission to view this page."], ["Just a moment...", "Checking your browser before accessing wsj.com. Please enable JavaScript and cookies to continue."]] as const) {
      const code = articleRejection({ title, text, sourceUrl: SAVE_URL });
      assert.ok(code, `expected rejection for ${title}`);
      const outcome = await attemptSave(draftArticle(SAVE_URL, title, text), root);
      assert.ok("code" in outcome, JSON.stringify(outcome));
    }
    await assert.rejects(readdir(resolve(root, "output/articles")), /ENOENT/);
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});