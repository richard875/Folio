import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanArticleTitle, normalizePublished, publishedDateline, updatedDateline } from "./metadata.ts";

describe("metadata cleanArticleTitle", () => {
  it("strips the WallHop service prefix from feed titles", () => {
    assert.equal(
      cleanArticleTitle(" WallHop | Anthropic and OpenAI Lock Down Cryptographic Research "),
      "Anthropic and OpenAI Lock Down Cryptographic Research",
    );
  });

  it("strips the publisher suffix", () => {
    assert.equal(cleanArticleTitle("What I Saw Inside Warren Buffett's World in Omaha  - WSJ "), "What I Saw Inside Warren Buffett's World in Omaha");
    assert.equal(cleanArticleTitle("Ford Reins In Some Quality-Control Vehicles | The Wall Street Journal"), "Ford Reins In Some Quality-Control Vehicles");
  });

  it("leaves a plain title untouched and keeps control characters out", () => {
    assert.equal(cleanArticleTitle("Nvidia Delays Quarterly Report"), "Nvidia Delays Quarterly Report");
    assert.equal(cleanArticleTitle("A\u0007 title"), "A title");
  });

  it("returns an empty string for missing input", () => {
    assert.equal(cleanArticleTitle(undefined), "");
    assert.equal(cleanArticleTitle("   "), "");
  });
});

describe("metadata normalizePublished", () => {
  it("keeps an explicit zone and converts naive values to UTC", () => {
    assert.equal(normalizePublished("2026-12-05T21:28:00+05:30"), "2026-12-05T15:58:00.000Z");
    assert.equal(normalizePublished("2026-12-05 21:28"), "2026-12-05T21:28:00.000Z");
    assert.equal(normalizePublished("2026-12-05 21:28:03"), "2026-12-05T21:28:03.000Z");
  });

  it("accepts a date-only value as midnight UTC", () => {
    assert.equal(normalizePublished("2026-12-05"), "2026-12-05T00:00:00.000Z");
  });

  it("passes an unparseable value through unchanged", () => {
    assert.equal(normalizePublished("2,261 chars"), "2,261 chars");
    assert.equal(normalizePublished(""), "");
  });
});

describe("metadata feed dates and datelines", () => {
  it("converts each feed publishedAt value from the WSJ run", () => {
    assert.equal(normalizePublished("2026-12-05 21:28"), "2026-12-05T21:28:00.000Z");
    assert.equal(normalizePublished("2026-12-05 17:02"), "2026-12-05T17:02:00.000Z");
    assert.equal(normalizePublished("2026-12-05 03:00"), "2026-12-05T03:00:00.000Z");
    assert.equal(normalizePublished("2026-12-05 01:19"), "2026-12-05T01:19:00.000Z");
  });

  it("converts the Eastern datelines, including across midnight", () => {
    assert.equal(publishedDateline("Dec. 5, 4:28 pm ET"), "2026-12-05T21:28:00.000Z");
    assert.equal(publishedDateline("Dec. 5, 12:02 pm"), "2026-12-05T17:02:00.000Z");
    assert.equal(publishedDateline("Dec. 4, 10:00 pm"), "2026-12-05T03:00:00.000Z");
    assert.equal(updatedDateline("Updated Dec. 4, 8:19 pm ET"), "2026-12-05T01:19:00.000Z");
  });

  it("agrees with the feed value for every pattern", () => {
    for (const [feed, dateline] of [
      ["2026-12-05 21:28", "Dec. 5, 4:28 pm"],
      ["2026-12-05 17:02", "Dec. 5, 12:02 pm"],
      ["2026-12-05 03:00", "Dec. 4, 10:00 pm"],
      ["2026-12-05 01:19", "Updated Dec. 4, 8:19 pm"],
    ] as const) {
      const published = dateline.startsWith("Updated") ? updatedDateline(dateline) : publishedDateline(dateline);
      assert.equal(normalizePublished(feed), published);
    }
  });

  it("separates an Updated dateline from the first publication", () => {
    assert.equal(updatedDateline("Updated Dec. 4, 8:19 pm ET"), "2026-12-05T01:19:00.000Z");
    assert.equal(publishedDateline("Updated Dec. 4, 8:19 pm ET"), null);
  });

  it("returns null when no dateline exists", () => {
    assert.equal(publishedDateline("The report was released without a dateline."), null);
    assert.equal(updatedDateline("Published earlier this week."), null);
  });
});

describe("metadata daylight-saving boundaries", () => {
  it("uses Eastern Daylight Time in March and Eastern Standard Time in December", () => {
    assert.equal(publishedDateline("Mar. 15, 2026, 11:00 p.m. ET"), "2026-03-16T03:00:00.000Z");
    assert.equal(publishedDateline("Dec. 15, 2026, 11:00 p.m. ET"), "2026-12-16T04:00:00.000Z");
  });

  it("reads a midday dateline before the spring-forward hour", () => {
    assert.equal(publishedDateline("Mar. 8, 2026, 1:30 a.m. ET"), "2026-03-08T06:30:00.000Z");
  });
});
