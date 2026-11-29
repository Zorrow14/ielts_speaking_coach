/**
 * The short error reference: what it shows, and what it refuses to show.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatReference, referenceFrom, REFERENCE_LENGTH } from "../../lib/error-reference";

const UUID = "1A2b3C4d-5e6f-4a1b-8c2d-0123456789ab";

describe("formatReference", () => {
  it("takes the first 8 characters of a request id, lower-cased", () => {
    assert.equal(formatReference(UUID), "1a2b3c4d");
    assert.equal(formatReference(UUID)?.length, REFERENCE_LENGTH);
  });

  it("ignores surrounding whitespace", () => {
    assert.equal(formatReference(`  ${UUID}\n`), "1a2b3c4d");
  });

  it("accepts a Next error digest (a decimal hash)", () => {
    assert.equal(formatReference("3214567890"), "32145678");
  });

  it("skips hyphens rather than counting them", () => {
    assert.equal(formatReference("abcd-ef01-2345"), "abcdef01");
  });

  it("refuses anything that could be user content", () => {
    for (const value of [
      "I normally take the bus",
      "me@example.test",
      "<script>alert(1)</script>",
      "deadbeef zzz",
      "ghijklmnop",
      "-1a2b3c4d5e",
    ]) {
      assert.equal(formatReference(value), null, value);
    }
  });

  it("refuses ids too short to search for, and absurdly long strings", () => {
    assert.equal(formatReference("1a2b3c"), null);
    assert.equal(formatReference("1a2b-3c"), null);
    assert.equal(formatReference("a".repeat(65)), null);
  });

  it("refuses non-strings", () => {
    for (const value of [undefined, null, 12345678, {}, ["1a2b3c4d5e"]]) {
      assert.equal(formatReference(value), null);
    }
  });
});

describe("referenceFrom", () => {
  it("prefers the body's requestId", () => {
    assert.equal(referenceFrom({ requestId: UUID }, "ffffffff-0000-4000-8000-000000000000"), "1a2b3c4d");
  });

  it("falls back to the x-request-id header", () => {
    assert.equal(referenceFrom({ error: "Marking failed." }, UUID), "1a2b3c4d");
    assert.equal(referenceFrom(null, UUID), "1a2b3c4d");
  });

  it("falls back to the header when the body's id is not an opaque id", () => {
    assert.equal(referenceFrom({ requestId: "not an id" }, UUID), "1a2b3c4d");
  });

  it("gives null when neither has one", () => {
    assert.equal(referenceFrom({ error: "x" }, null), null);
    assert.equal(referenceFrom(undefined, undefined), null);
  });

  it("never echoes the error message", () => {
    const body = { error: "deadbeefcafe", requestId: undefined };
    assert.equal(referenceFrom(body, null), null);
  });
});
