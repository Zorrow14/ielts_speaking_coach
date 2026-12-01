/**
 * Admins skip the per-user daily request cap, and only that (1 Dec 2026).
 * The offline half: the pure client marker, the shape of the check in
 * lib/rate-limit.ts, the three routes' replies and the practice screen's
 * label. The behaviour against a real database is tests/db/admin-daily-exempt.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { clientUsage } from "../../lib/rate-limit";
import { resolveRawSession } from "../../lib/auth/resolve-session";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, ...rel.split("/")), "utf8");

/** Comments blanked (same length, so indices line up); strings kept. */
function noComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1: string) => p1 + " ".repeat(m.length - p1.length));
}

/** [open, close] of the brace block that starts at or after `from`. */
function blockAt(code: string, from: number): [number, number] {
  const open = code.indexOf("{", from);
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === "{") depth += 1;
    else if (code[i] === "}") {
      depth -= 1;
      if (depth === 0) return [open, i];
    }
  }
  throw new Error("unbalanced braces");
}

describe("clientUsage", () => {
  it("an admin's allowance becomes the marker, with no numbers", () => {
    assert.deepEqual(clientUsage({ allowed: true, dailyCapSkipped: true }), { dailyCapSkipped: true });
  });

  it("a normal allowance keeps used and cap, and no marker", () => {
    assert.deepEqual(
      clientUsage({ allowed: true, dailyCapSkipped: false, used: 12, cap: 40 }),
      { used: 12, cap: 40 },
    );
  });
});

describe("lib/rate-limit.ts: the admin exemption", () => {
  const code = noComments(read("lib/rate-limit.ts"));

  it("admin means the role is exactly \"admin\", compared strictly", () => {
    assert.match(code, /const admin = opts\.role === "admin";/);
    assert.doesNotMatch(code, /role\s*==\s*"admin"|toLowerCase\(\)\s*===\s*"admin"|includes\("admin"\)/);
  });

  it("the daily consume is inside `if (!admin)`; the burst consume is not inside any admin branch", () => {
    const guard = code.indexOf("if (!admin) {");
    assert.ok(guard >= 0, "no `if (!admin)` block");
    const [open, close] = blockAt(code, guard);
    const day = code.indexOf('consume(userId, "day", dayStart, daily)');
    assert.ok(day > open && day < close, "the daily consume must sit inside `if (!admin)`");

    const minute = code.indexOf('const minuteUsed = await consume(userId, "minute", minuteStart, burst)');
    assert.ok(minute > close, "the burst consume must come after the daily block");
    // No admin condition wraps the burst consume.
    for (const m of code.matchAll(/if \((!?admin|countsEval)\) \{/g)) {
      const [o, c] = blockAt(code, m.index);
      assert.ok(!(minute > o && minute < c), `the burst consume is inside \`${m[0]}\``);
    }
  });

  it("the global caps are claimed only for non-admins", () => {
    assert.match(code, /const countsEval = !admin && route === "evaluate";/);
    const g = code.indexOf('consumeLimitAt("global_requests"');
    const guard = code.lastIndexOf("if (!admin) {", g);
    const [o, c] = blockAt(code, guard);
    assert.ok(g > o && g < c, "global_requests must be claimed inside `if (!admin)`");
  });
});

describe("routes reply with the marker, never a raw used/cap", () => {
  for (const file of [
    "app/api/question/route.ts",
    "app/api/evaluate/route.ts",
    "app/api/model-answer/route.ts",
  ]) {
    it(file, () => {
      const code = noComments(read(file));
      assert.match(code, /usage:\s*clientUsage\(allowance\)/);
      assert.doesNotMatch(code, /allowance\.(used|cap)\b/, "read the allowance through clientUsage");
    });
  }
});

describe("the practice screen", () => {
  it("shows \"No daily limit (admin)\" for the marker and the count otherwise", () => {
    const code = noComments(read("components/PracticeSession.tsx"));
    assert.match(code, /"dailyCapSkipped" in usage\s*\?\s*"No daily limit \(admin\)"/);
    assert.match(code, /practice requests used today/);
  });
});

describe("a disabled admin gets nothing", () => {
  it("a disabled session keeps no user and no role, whatever role it last carried", () => {
    const resolved = resolveRawSession({ state: "disabled", user: { id: "u", role: "admin", email: "" } });
    assert.deepEqual(resolved, { kind: "state", state: "disabled" });
  });
});
