import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverFeeds, createFeedCatalog, FeedRequestError } from "./discovery.ts";

const INVENTORY = [
  { site: "Reuters", section: "Main feed", url: "https://www.reuters.com/rss/world", ordering: "newest", format: "rss" },
  { site: "Reuters", section: "Business", url: "https://www.reuters.com/rss/business", ordering: "newest", format: "rss" },
  { site: "WSJ", section: "Main feed", url: "https://feeds.a.dj.com/rss/RSSWorldNews.xml", ordering: "editorial", format: "rss" },
  { site: "Bloomberg", section: "Main feed", url: "https://feeds.bloomberg.com/markets/news.rss", ordering: "editorial", format: "rss" },
];
const catalog = createFeedCatalog(INVENTORY);
const call = (search: string) => discoverFeeds(new URL(`https://folio.example/api/feed-catalog?${search}`), catalog);

function catch400(search: string): FeedRequestError {
  try {
    call(search);
  } catch (error) {
    assert.ok(error instanceof FeedRequestError, `Expected FeedRequestError, got ${String(error)}`);
    assert.equal(error.status, 400);
    return error;
  }
  throw new Error("Expected the catalog query to fail with 400");
}

test("unknown publisher values are rejected with a message naming the bad value", () => {
  const error = catch400("publisher=The%20Wall%20Street%20Journal");
  assert.match(error.message, /^Unknown publisher "The Wall Street Journal"/);
  assert.match(error.message, /Did you mean "WSJ"\?/);
  assert.match(catch400("publisher=Reuterss").message, /Did you mean "Reuters"\?/);
  assert.doesNotMatch(catch400("publisher=Zzzzqqqunknown").message, /Did you mean/);
  assert.match(catch400("publisher=Nope1&publisher=Nope2").message,
    /Unknown publisher "Nope1"\. Unknown publisher "Nope2"/);
});

test("empty, oversized and too many publisher values stay invalid parameter errors", () => {
  assert.match(catch400("publisher=%20").message, /nonempty publisher/);
  assert.match(catch400(`publisher=${"x".repeat(81)}`).message, /up to 80 characters/);
  assert.match(catch400("publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=WSJ&publisher=Extra").message, /at most 10 nonempty publisher/);
});

test("valid filters and unfiltered catalog queries behave as before", () => {
  const all = call("");
  assert.equal(all.schemaVersion, 1);
  assert.equal(all.matchMode, "OR");
  assert.equal(all.inventoryCount, catalog.records.length);
  assert.equal(all.totalMatched, catalog.records.length);
  assert.deepEqual(all.items.map((item) => item.feedId), catalog.records.map((record) => record.feedId));

  const one = call("publisher=Reuters");
  assert.equal(one.totalMatched, 2);
  assert.ok(one.items.every((item) => item.publisher === "Reuters"));
  assert.deepEqual(one.keywords, []);
  assert.deepEqual(one.publishers.map(({ name }) => name), ["Bloomberg", "Reuters", "WSJ"]);
  assert.equal(one.publishers.find(({ name }) => name === "Reuters")?.feedCount, 2);

  const or = call("q=business");
  assert.ok(or.items.length > 0);
  assert.ok(or.items.every((item) => item.matchedKeywords.includes("business")));
  assert.equal(or.totalMatched, or.items.length);
});

test("catalog pagination round-trips through nextUrl", () => {
  const seen = new Set<string>();
  let nextUrl: string | null = "limit=2";
  for (let page = 0; nextUrl; page += 1) {
    const response = call(nextUrl);
    assert.equal(response.items.length, Math.min(2, response.totalMatched - page * 2));
    for (const item of response.items) seen.add(item.feedId);
    assert.ok(response.nextUrl === null || response.nextUrl.includes("cursor="));
    nextUrl = response.nextUrl?.replace(/^.*\?/, "") ?? null;
  }
  assert.equal(seen.size, catalog.records.length);
});
