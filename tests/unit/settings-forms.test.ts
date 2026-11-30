import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeLinkable,
  confirmEmailMatches,
  parseLinkProvider,
  parseReturnTo,
  runChangePassword,
  type ChangePasswordDeps,
} from "../../lib/auth/settings-forms";
import { firstRunNoticeNeeded } from "../../lib/auth/first-run";
import { NOTICE_MESSAGES, messageFor, settingsMessageFor } from "../../lib/auth/messages";

const BOTH = {
  AUTH_GITHUB_ID: "a",
  AUTH_GITHUB_SECRET: "b",
  AUTH_GOOGLE_ID: "c",
  AUTH_GOOGLE_SECRET: "d",
};

describe("computeLinkable", () => {
  it("needs both env vars per provider", () => {
    assert.deepEqual(computeLinkable([], BOTH), ["github", "google"]);
    assert.deepEqual(computeLinkable([], { AUTH_GITHUB_ID: "a", AUTH_GOOGLE_ID: "c", AUTH_GOOGLE_SECRET: "d" }), ["google"]);
    assert.deepEqual(computeLinkable([], { ...BOTH, AUTH_GOOGLE_SECRET: "  " }), ["github"]);
    assert.deepEqual(computeLinkable([], {}), []);
  });
  it("drops providers that are already linked, credentials changes nothing", () => {
    assert.deepEqual(computeLinkable([{ provider: "google" }, { provider: "credentials" }], BOTH), ["github"]);
    assert.deepEqual(computeLinkable([{ provider: "google" }, { provider: "github" }], BOTH), []);
  });
});

describe("parseLinkProvider", () => {
  it("accepts only a currently linkable provider", () => {
    assert.equal(parseLinkProvider("github", ["github", "google"]), "github");
    assert.equal(parseLinkProvider("google", ["github"]), null);
    for (const bad of ["credentials", "GitHub", "", null, 3, undefined, "github "]) {
      assert.equal(parseLinkProvider(bad, ["github", "google"]), null);
    }
  });
});

describe("parseReturnTo", () => {
  it("allows exactly / and /practice", () => {
    assert.equal(parseReturnTo("/practice"), "/practice");
    assert.equal(parseReturnTo("/"), "/");
    for (const bad of ["//evil.com", "https://evil.com", "/practice/", "/admin", "/practice?x=1", "", null, undefined, 4]) {
      assert.equal(parseReturnTo(bad), "/");
    }
  });
});

describe("confirmEmailMatches", () => {
  it("is trimmed and case-insensitive, and never matches empty", () => {
    assert.ok(confirmEmailMatches("  A@B.com ", "a@b.COM"));
    assert.ok(!confirmEmailMatches("a@b.co", "a@b.com"));
    assert.ok(!confirmEmailMatches("", ""));
    assert.ok(!confirmEmailMatches("   ", "  "));
    assert.ok(!confirmEmailMatches(null, "a@b.com"));
  });
});

function fakeDeps(over: Partial<ChangePasswordDeps> = {}) {
  const calls: string[] = [];
  const deps: ChangePasswordDeps = {
    limitsAllowed: async () => (calls.push("limits"), true),
    getHash: async () => (calls.push("getHash"), "stored"),
    verify: async (p) => (calls.push("verify"), p === "oldpassword1"),
    hash: async () => (calls.push("hash"), "newhash"),
    save: async (expected, next) => (calls.push(`save:${expected}>${next}`), true),
    ...over,
  };
  return { deps, calls };
}
const good = { hasPassword: true, current: "oldpassword1", password: "a-new-password", confirm: "a-new-password" };

describe("runChangePassword", () => {
  it("happy path runs limits, verify, hash, save, in that order, then signs out", async () => {
    const { deps, calls } = fakeDeps();
    const r = await runChangePassword(deps, good);
    assert.deepEqual(r, { to: "/login?error=password_changed", signOut: true });
    assert.deepEqual(calls, ["limits", "getHash", "verify", "hash", "save:stored>newhash"]);
  });
  it("a non-credentials user is invalid_input and nothing runs", async () => {
    const { deps, calls } = fakeDeps();
    assert.equal((await runChangePassword(deps, { ...good, hasPassword: false })).to, "/settings?error=invalid_input");
    assert.equal((await runChangePassword(deps, { ...good, current: "" })).to, "/settings?error=invalid_input");
    assert.deepEqual(calls, []);
  });
  it("rules and mismatch cost nothing: no limit taken, no hash read", async () => {
    const { deps, calls } = fakeDeps();
    assert.equal((await runChangePassword(deps, { ...good, password: "short", confirm: "short" })).to, "/settings?error=password_rules");
    assert.equal((await runChangePassword(deps, { ...good, confirm: "different-one" })).to, "/settings?error=password_mismatch");
    assert.deepEqual(calls, []);
  });
  it("limits are taken before the hash is read or verified: a refusal stops there", async () => {
    const { deps, calls } = fakeDeps({ limitsAllowed: async () => false });
    const r = await runChangePassword(deps, good);
    assert.deepEqual(r, { to: "/settings?error=rate_limited" });
    assert.deepEqual(calls, []);
  });
  it("a wrong current password is password_wrong, nothing saved, no sign-out", async () => {
    const { deps, calls } = fakeDeps();
    const r = await runChangePassword(deps, { ...good, current: "wrong-password" });
    assert.deepEqual(r, { to: "/settings?error=password_wrong" });
    assert.ok(!calls.some((c) => c.startsWith("save")) && !calls.includes("hash"));
  });
  it("saves against the hash that was verified (compare-and-set)", async () => {
    const { deps, calls } = fakeDeps({ getHash: async () => "verified-hash" });
    await runChangePassword(deps, good);
    assert.ok(calls.includes("save:verified-hash>newhash"));
  });
  it("a lost compare-and-set is try_again and does NOT sign out", async () => {
    const { deps } = fakeDeps({ save: async () => false });
    const r = await runChangePassword(deps, good);
    assert.deepEqual(r, { to: "/settings?error=try_again" });
    assert.equal("signOut" in r, false);
  });
  it("no stored hash is invalid_input", async () => {
    const { deps } = fakeDeps({ getHash: async () => null });
    assert.equal((await runChangePassword(deps, good)).to, "/settings?error=invalid_input");
  });
  it("a failing limit check propagates (fails closed), nothing saved", async () => {
    const { deps, calls } = fakeDeps({ limitsAllowed: async () => { throw new Error("db"); } });
    await assert.rejects(runChangePassword(deps, good));
    assert.ok(!calls.some((c) => c.startsWith("save")));
  });
});

describe("settingsMessageFor", () => {
  it("every error code from the contract has text", () => {
    for (const code of ["rate_limited", "password_wrong", "password_rules", "password_mismatch", "confirm_mismatch", "last_admin", "try_again", "invalid_input"]) {
      const m = settingsMessageFor({ error: code });
      assert.equal(m?.kind, "error", code);
      assert.ok(m!.text.length > 10);
    }
  });
  it("link errors and linked", () => {
    assert.equal(settingsMessageFor({ link_error: "elsewhere" })?.kind, "error");
    assert.equal(settingsMessageFor({ link_error: "provider_taken" })?.kind, "error");
    assert.match(settingsMessageFor({ link_error: "elsewhere", linked: "github" })!.text, /GitHub/);
    assert.match(settingsMessageFor({ link_error: "provider_taken", linked: "google" })!.text, /Google/);
    assert.deepEqual(settingsMessageFor({ linked: "google" }), { kind: "notice", text: "Google is now linked to your account." });
    assert.match(settingsMessageFor({ linked: "github" })!.text, /GitHub/);
  });
  it("unknown, empty and inherited names are null", () => {
    for (const p of [{}, { error: "nope" }, { error: "toString" }, { error: "__proto__" }, { link_error: "x" }, { linked: "credentials" }, { linked: "constructor" }, { notice: "x" }, { error: "" }]) {
      assert.equal(settingsMessageFor(p), null, JSON.stringify(p));
    }
  });
  it("account_deleted is a login notice", () => {
    assert.equal(messageFor("notice", "account_deleted"), "Your account and all its data were deleted.");
    assert.ok("account_deleted" in NOTICE_MESSAGES);
  });
});

describe("firstRunNoticeNeeded", () => {
  it("is false for an unknown user or an unreachable database, never throws", async () => {
    assert.equal(await firstRunNoticeNeeded("123e4567-e89b-12d3-a456-426614174000"), false);
  });
});
