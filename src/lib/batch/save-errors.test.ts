import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handleSaveBatchRequest, handleSaveBatchStatus } from "./save-batch.ts";
import { JobManager, type SaveBatchJob } from "./jobs.ts";

const TEST_HASH = "batch-errors-key";

/** Poll until the background job leaves "in progress". */
async function finished(manager: JobManager, callId: string): Promise<SaveBatchJob> {
  for (let attempt = 0; attempt < 600; attempt++) {
    const job = await manager.get(callId);
    if (job && String(job.status) !== "in progress" && !manager.isRunning) {
      return job as SaveBatchJob;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Job did not finish");
}

const LONG_TITLE = "Nvidia delays quarterly report";
const LONG_SUMMARY = "Nvidia said it would delay its quarterly report after finding material weaknesses.";

/** W3: every failure reports the code the save API gave it. */
async function runErrorCase(name: string, response: (url: URL) => Response | Promise<Response>) {
  const root = await mkdtemp(join(tmpdir(), "folio-save-errors-"));
  try {
    const manager = new JobManager({
      root,
      wait: async () => {},
      fetchImpl: async (input) => response(new URL(String(input))),
    });
    process.env.ACCESS_HASH = TEST_HASH;
    const started = await handleSaveBatchRequest(
      new Request("http://127.0.0.1/api/save-batch?hash=" + TEST_HASH, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ urls: [{ url: `https://example.com/${encodeURIComponent(name)}` }] }),
      }),
      manager,
    );
    assert.equal(started.status, 202, name);
    const { callId } = await started.json();
    const done = await finished(manager, callId);
    const result = done.results.find((entry) => entry.status === "failed");
    return result;
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

test("save-batch W3: access denied reports access_denied, not timeout", async () => {
  const result = await runErrorCase("access_denied", () => new Response("no", { status: 401 }));
  assert.equal(result?.errorCode, "access_denied");
});

test("save-batch W3: unsupported publisher response reports unsupported", async () => {
  const result = await runErrorCase("unsupported", () => new Response("gone", { status: 404 }));
  assert.equal(result?.errorCode, "unsupported");
});

test("save-batch W3: challenge pages report challenge_page", async () => {
  const result = await runErrorCase(
    "challenge_page",
    () =>
      new Response("Just a moment... Cloudflare", {
        status: 422,
        headers: { "x-error-code": "challenge_page" },
      }),
  );
  assert.equal(result?.errorCode, "challenge_page");
});

test("save-batch W3: challenge wording without a reported code still maps to challenge_page", async () => {
  const result = await runErrorCase("challenge-fallback", () =>
    new Response("Please complete the CAPTCHA to continue.", { status: 422 }),
  );
  assert.equal(result?.errorCode, "challenge_page");
});

test("save-batch W3: rejected extraction reports no_article_content", async () => {
  const result = await runErrorCase(
    "no_article_content",
    () =>
      new Response("Could not extract an article. Please try again later.", {
        status: 422,
        headers: { "x-error-code": "no_article_content" },
      }),
  );
  assert.equal(result?.errorCode, "no_article_content");
});

test("save-batch W3: publisher rate limits report rate_limited", async () => {
  const result = await runErrorCase("rate_limited", () =>
    new Response("slow down", { status: 429, headers: { "retry-after": "1" } }),
  );
  assert.equal(result?.errorCode, "rate_limited");
});

test("save-batch W3: transport timeouts still report timeout", async () => {
  const result = await runErrorCase("timeout", () => {
    throw Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
  });
  assert.equal(result?.errorCode, "timeout");
});

test("save-batch W3: unexpected save failures report internal_error", async () => {
  const result = await runErrorCase("internal_error", () => {
    throw new TypeError("fetch failed");
  });
  assert.equal(result?.errorCode, "internal_error");
  assert.match(result?.error || "", /try again later/i);
});

test("save-batch W3: failures never leak internal details or the access hash", async () => {
  const result = await runErrorCase("leak", () =>
    new Response(`caller at 10.1.2.3 with hash=${TEST_HASH}`, { status: 500 }),
  );
  assert.equal(result?.errorCode, "internal_error");
  assert.doesNotMatch(JSON.stringify(result), new RegExp(TEST_HASH));
  assert.doesNotMatch(JSON.stringify(result), /10\.1\.2\.3/);
});

test("save-batch W4: headline fields are validated and echoed on failed items", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "folio-save-headline-"));
  t.after(() => rm(root, { recursive: true, force: true }).catch(() => {}));
  const manager = new JobManager({
    root,
    wait: async () => {},
    fetchImpl: async () =>
      new Response("Could not extract an article. Please try again later.", {
        status: 422,
        headers: { "x-error-code": "no_article_content" },
      }),
  });
  const oldHash = process.env.ACCESS_HASH;
  process.env.ACCESS_HASH = TEST_HASH;
  t.after(() => {
    if (oldHash === undefined) delete process.env.ACCESS_HASH;
    else process.env.ACCESS_HASH = oldHash;
  });

  const request = (body: unknown) =>
    new Request("http://127.0.0.1/api/save-batch?hash=" + TEST_HASH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const started = await handleSaveBatchRequest(
    request({
      urls: [
        {
          url: "https://example.com/headline",
          title: LONG_TITLE,
          summary: LONG_SUMMARY,
          publishedAt: "2026-12-05T21:28:00.000Z",
        },
      ],
    }),
    manager,
  );
  assert.equal(started.status, 202);
  const { callId } = await started.json();
  const done = await finished(manager, callId);
  assert.equal(done.status, "error");
  assert.equal(done.saved, 0);
  assert.equal(done.failed, 1);
  const result = done.results.find((entry) => entry.status === "failed");
  assert.equal(result?.title, LONG_TITLE);
  assert.equal(result?.summary, LONG_SUMMARY);
  assert.equal(result?.publishedAt, "2026-12-05T21:28:00.000Z");
  assert.equal(result?.evidence, "headline_only");
  assert.ok(!result?.savedFile);

  const overLong = await handleSaveBatchRequest(
    request({ urls: [{ url: "https://example.com/long", title: "x".repeat(501) }] }),
    manager,
  );
  assert.equal(overLong.status, 400);
  assert.match((await overLong.json()).error, /title/);

  const badDate = await handleSaveBatchRequest(
    request({ urls: [{ url: "https://example.com/bad", publishedAt: "last Thursday" }] }),
    manager,
  );
  assert.equal(badDate.status, 400);
  assert.match((await badDate.json()).error, /publishedAt/);

  const longSummary = await handleSaveBatchRequest(
    request({ urls: [{ url: "https://example.com/sum", summary: "x".repeat(5001) }] }),
    manager,
  );
  assert.equal(longSummary.status, 400);
  assert.match((await longSummary.json()).error, /summary/);

  const dateOnly = await handleSaveBatchRequest(
    request({ urls: [{ url: "https://example.com/day", title: LONG_TITLE, publishedAt: "2026-12-05" }] }),
    manager,
  );
  assert.equal(dateOnly.status, 202);
  await finished(manager, (await dateOnly.json()).callId);

  const legacy = await handleSaveBatchRequest(
    request({ urls: ["https://example.com/legacy"] }),
    manager,
  );
  assert.equal(legacy.status, 202);
});

test("save-batch W4: headline data is echoed through the status endpoint, not the article store", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "folio-save-status-"));
  t.after(() => rm(root, { recursive: true, force: true }).catch(() => {}));
  const manager = new JobManager({
    root,
    wait: async () => {},
    fetchImpl: async () => new Response("Could not extract an article.", { status: 422 }),
  });
  const oldHash = process.env.ACCESS_HASH;
  process.env.ACCESS_HASH = TEST_HASH;
  t.after(() => {
    if (oldHash === undefined) delete process.env.ACCESS_HASH;
    else process.env.ACCESS_HASH = oldHash;
  });
  const started = await handleSaveBatchRequest(
    new Request("http://127.0.0.1/api/save-batch?hash=" + TEST_HASH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        urls: [{ url: "https://example.com/status", title: LONG_TITLE, summary: LONG_SUMMARY }],
      }),
    }),
    manager,
  );
  const { callId } = await started.json();
  await finished(manager, callId);
  const status = await handleSaveBatchStatus(
    new Request(`http://127.0.0.1/api/save-batch/status?hash=${TEST_HASH}&callId=${callId}`),
    manager,
  );
  const body = await status.json();
  const failed = body.results.find((entry: { status: string }) => entry.status === "failed");
  assert.equal(failed.evidence, "headline_only");
  assert.equal(failed.title, LONG_TITLE);
  assert.equal(failed.summary, LONG_SUMMARY);
  assert.equal(body.saved, 0);
  assert.equal(body.failed, 1);
});