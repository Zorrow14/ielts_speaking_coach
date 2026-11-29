/**
 * Every place that shows an API failure (or the error boundary) shows the
 * short reference under it, so a failure on a phone can be traced to its log
 * line. The formatting itself is pinned in tests/unit/error-reference.test.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();

const API_ERROR_SITES = [
  ["components", "PracticeSession.tsx"],
  ["components", "RetryComparison.tsx"],
  ["components", "ModelAnswer.tsx"],
  ["components", "SaveToNotebook.tsx"],
] as const;

describe("error references are shown where API errors are", () => {
  for (const parts of API_ERROR_SITES) {
    it(`${parts.join("/")} renders the reference from the response`, () => {
      const source = readFileSync(join(ROOT, ...parts), "utf8");
      assert.match(source, /import ErrorReference from "\.\/ErrorReference";/);
      assert.match(source, /<ErrorReference reference=\{/);
      assert.match(source, /referenceFrom\(\w+, response\.headers\.get\("x-request-id"\)\)/);
    });
  }

  it("app/error.tsx shows the digest through the same formatter", () => {
    const source = readFileSync(join(ROOT, "app", "error.tsx"), "utf8");
    assert.match(source, /<ErrorReference reference=\{formatReference\(error\.digest\)\} \/>/);
    assert.doesNotMatch(source, /\{error\.message\}/, "the error message must never be shown");
  });

  it("the reference component renders only what it is given, as a copy button", () => {
    const source = readFileSync(join(ROOT, "components", "ErrorReference.tsx"), "utf8");
    assert.match(source, /if \(!reference\) return null;/);
    assert.match(source, /navigator\.clipboard\.writeText\(value\)/);
    assert.match(source, /aria-label=\{`Copy reference \$\{reference\}`\}/);
  });
});
