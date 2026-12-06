import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanupWsjText, isWsjUrl } from "./wsj-cleanup.ts";

describe("wsj-cleanup host detection", () => {
  it("detects wsj.com URLs", () => {
    assert.equal(isWsjUrl("https://www.wsj.com/articles/foo"), true);
    assert.equal(isWsjUrl("https://wsj.com/articles/foo"), true);
  });

  it("rejects non-WSJ URLs", () => {
    assert.equal(isWsjUrl("https://www.nytimes.com/articles/foo"), false);
    assert.equal(isWsjUrl("https://example.com/foo"), false);
  });
});

describe("wsj-cleanup AI summary box", () => {
  it("removes the whole block including bullets and disclaimer", () => {
    const text = [
      "Key points",
      "- Anthropic and OpenAI restricted some cryptographic research.",
      "- Both companies said publishing the findings could aid misuse.",
      "- This summary was generated with AI and may contain errors.",
      "View more",
      "",
      "Anthropic said the decision followed fresh internal findings.",
    ].join("\n");
    const result = cleanupWsjText(text, "");
    assert.ok(!result.includes("Key points"));
    assert.ok(!result.includes("restricted some cryptographic"));
    assert.ok(!result.includes("This summary was generated with AI"));
    assert.ok(!result.includes("View more"));
    assert.ok(result.includes("Anthropic said the decision followed fresh internal findings."));
  });

  it("keeps an ordinary paragraph that starts with a similar heading word", () => {
    const text = "What to Know About Next Week\n\nThe Fed meets on Tuesday to decide on rates.";
    const result = cleanupWsjText(text, "");
    assert.equal(result, text.trim());
  });
});

describe("wsj-cleanup ticker widgets", () => {
  it("removes the change-percent-plus-arrow widget and keeps the sentence", () => {
    const text = "Shares of Anthropic rose. ANT 4.10%increase; up pointing triangle Nvidia slipped. NVDA -7.81%decrease; down pointing triangle";
    const result = cleanupWsjText(text, "");
    assert.ok(!result.includes("ANT 4.10%"));
    assert.ok(!result.includes("up pointing triangle"));
    assert.ok(!result.includes("NVDA -7.81%"));
    assert.equal(result, "Shares of Anthropic rose. Nvidia slipped.");
  });

  it("removes the quote-and-change-in-parentheses widget", () => {
    const text = "AAPL 192.50 +1.23 (+0.6%) The stock closed higher in New York.";
    const result = cleanupWsjText(text, "");
    assert.ok(!result.includes("AAPL 192.50"));
    assert.equal(result, "The stock closed higher in New York.");
  });
});

describe("wsj-cleanup video player text", () => {
  it("removes the video player error string", () => {
    const text = "Buffett spoke about succession planning. An error occurred. Please try again later.\n\nHe declined to comment further.";
    const result = cleanupWsjText(text, "");
    assert.ok(!result.includes("An error occurred. Please try again later."));
    assert.ok(result.includes("Buffett spoke about succession planning."));
    assert.ok(result.includes("He declined to comment further."));
  });
});

describe("wsj-cleanup chart axis labels", () => {
  it("replaces a chart block with one marker keeping title and source", () => {
    const text = [
      "Ford's repair costs climbed over the period.",
      "Warranty costs per vehicle:",
      "\t120",
      "\t145",
      "\t180",
      "Source: company filings",
      "",
      "The company said the trend should reverse.",
    ].join("\n");
    const result = cleanupWsjText(text, "");
    assert.ok(!result.includes("\t120"));
    assert.ok(!result.includes("\t145"));
    assert.ok(!result.includes("Source: company filings"));
    assert.ok(result.includes("[Chart omitted: Warranty costs per vehicle — source: company filings]"));
    assert.ok(result.includes("The company said the trend should reverse."));
  });

  it("keeps a lone number used as normal prose", () => {
    const text = "Ford recalled 3 vehicles in 2024 because of the defect.";
    const result = cleanupWsjText(text, "");
    assert.equal(result, text);
  });
});

describe("wsj-cleanup stray hash after the copyright sentence", () => {
  it("removes the hash and keeps the copyright sentence", () => {
    const text = [
      "",
      "Copyright © 2026 Dow Jones & Company, Inc. All Rights Reserved. 3f9c1b2a7d4e5f60819a2b3c4d5e6f70",
    ].join("\n");
    const result = cleanupWsjText(text, "");
    assert.ok(!result.includes("3f9c1b2a7d4e5f60819a2b3c4d5e6f70"));
    assert.ok(result.includes("Copyright © 2026 Dow Jones & Company, Inc. All Rights Reserved."));
  });

  it("keeps a hash that is not near the copyright sentence", () => {
    const text = "The ledger identifier 3f9c1b2a7d4e5f60819a2b3c4d5e6f70 links to the same account.";
    const result = cleanupWsjText(text, "");
    assert.equal(result, text);
  });
});

describe("wsj-cleanup author biographies", () => {
  it("removes the biography paragraph written after the footer", () => {
    const text = [
      "Efforts to repair the software began in January.",
      "",
      "Corrections & Amplifications: An earlier version misstated the recall date.",
      "",
      "Copyright © 2026 Dow Jones & Company, Inc. All Rights Reserved.",
      "",
      "Robert McMillan is a reporter covering technology and cryptography. He joined the magazine in 2019.",
      "Photograph by Anna Reed for The Wall Street Journal",
    ].join("\n");
    const result = cleanupWsjText(text, "Robert McMillan");
    assert.ok(!result.includes("He joined the magazine in 2019"));
    assert.ok(result.includes("Corrections & Amplifications"));
    assert.ok(result.includes("Photograph by Anna Reed"));
    assert.ok(result.includes("Efforts to repair the software began in January."));
  });

  it("does not touch biographies when no author is known", () => {
    const text = "Body text.\n\nCopyright © 2026 Dow Jones & Company, Inc. All Rights Reserved.\n\nSomebody Else is a reader who wrote in.";
    const result = cleanupWsjText(text, "");
    assert.equal(result, text.trim());
  });
});

describe("wsj-cleanup archive.is image lists", () => {
  it("omits the image list and its subdomain links", () => {
    const text = [
      "The paper was posted on Sunday.",
      "",
      "Images",
      "Image 1 of 10",
      "View larger image",
      "archive.ph/9f2c",
      "",
      "Officials confirmed the posting.",
    ].join("\n");
    const result = cleanupWsjText(text, "");
    assert.ok(!result.includes("Image 1 of 10"));
    assert.ok(!result.includes("View larger image"));
    assert.ok(!result.includes("archive.ph/9f2c"));
    assert.ok(result.includes("Officials confirmed the posting."));
  });
});

describe("wsj-cleanup preservation", () => {
  it("keeps the dateline, photo credit and body paragraphs unchanged", () => {
    const text = [
      "Dec. 5, 4:28 p.m. ET",
      "Regulators opened the inquiry after the first report.",
      "",
      "Nvidia said the delay would not change its outlook.",
    ].join("\n");
    const result = cleanupWsjText(text, "Krystal Hur");
    assert.equal(result, text);
  });
});

describe("wsj-cleanup idempotency", () => {
  it("produces the same result when run twice over every rule", () => {
    const text = [
      "Key points",
      "- One point",
      "- This summary was generated with AI.",
      "View more",
      "",
      "Anthropic said yes. ANT 4.10%increase; up pointing triangle",
      "An error occurred. Please try again later.",
      "Warranty costs:",
      "120",
      "140",
      "Source: company filings",
      "",
      "Researchers published the paper.",
      "",
      "Copyright © 2026 Dow Jones & Company, Inc. All Rights Reserved. 3f9c1b2a7d4e5f60819a2b3c4d5e6f70",
      "",
      "Ryan Felton is a reporter covering the auto industry. He writes for the paper in Detroit.",
      "",
      "Image 1 of 10",
      "View larger image",
      "archive.ph/9f2c",
      "",
      "The company declined to comment.",
    ].join("\n");
    const once = cleanupWsjText(text, "Ryan Felton");
    const twice = cleanupWsjText(once, "Ryan Felton");
    assert.equal(once, twice);
    assert.ok(once.includes("The company declined to comment."));
  });
});
