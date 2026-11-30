/**
 * Derived keys, keyed hashes and sealed cookies.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { deriveKey, keyHash, open, seal } from "../../lib/auth/keys";

const original = process.env.AUTH_SECRET;
beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-0001";
});
afterEach(() => {
  if (original === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = original;
});

const NOW = 1_800_000_000_000;

describe("deriveKey / keyHash", () => {
  it("derives a different key for each label, and the same key twice", () => {
    assert.ok(deriveKey("limit-key-v1").equals(deriveKey("limit-key-v1")));
    assert.ok(!deriveKey("limit-key-v1").equals(deriveKey("cookie-invite-v1")));
    assert.ok(!deriveKey("cookie-invite-v1").equals(deriveKey("cookie-link-v1")));
  });

  it("keyHash is deterministic, scoped, and keyed by the secret", () => {
    const a = keyHash("login_ip", "203.0.113.9");
    assert.equal(a, keyHash("login_ip", "203.0.113.9"));
    assert.notEqual(a, keyHash("signup_ip", "203.0.113.9"), "scope separates identical values");
    assert.notEqual(a, keyHash("login_ip", "203.0.113.10"));
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.ok(!a.includes("203"), "the raw value is not recoverable from the output");
    process.env.AUTH_SECRET = "a-different-secret-a-different-secret-02";
    assert.notEqual(a, keyHash("login_ip", "203.0.113.9"), "a different secret gives different hashes");
  });

  it("throws without AUTH_SECRET rather than hashing with an empty key", () => {
    delete process.env.AUTH_SECRET;
    assert.throws(() => keyHash("login_ip", "x"), /AUTH_SECRET/);
    assert.throws(() => seal("invite", { inviteId: "x" }), /AUTH_SECRET/);
  });
});

describe("seal / open", () => {
  it("round-trips the payload and strips purpose and exp", () => {
    const sealed = seal("invite", { inviteId: "abc" }, { now: NOW });
    assert.deepEqual(open("invite", sealed, NOW + 1000), { inviteId: "abc" });
  });

  it("refuses a value sealed for another purpose", () => {
    const sealed = seal("invite", { inviteId: "abc" }, { now: NOW });
    assert.equal(open("link", sealed, NOW + 1000), null);
    const link = seal("link", { userId: "u", provider: "github" }, { now: NOW });
    assert.equal(open("invite", link, NOW + 1000), null);
  });

  it("refuses a tampered payload or a tampered tag", () => {
    const sealed = seal("invite", { inviteId: "abc" }, { now: NOW });
    const [body, tag] = sealed.split(".");
    const forged = Buffer.from(
      JSON.stringify({ inviteId: "evil", purpose: "invite", exp: Math.floor(NOW / 1000) + 9999 }),
    ).toString("base64url");
    assert.equal(open("invite", `${forged}.${tag}`, NOW), null);
    assert.equal(open("invite", `${body}.${tag.slice(0, -2)}AA`, NOW), null);
    assert.equal(open("invite", `${body}.`, NOW), null);
    assert.equal(open("invite", body, NOW), null);
  });

  it("refuses an expired value, and honours the exact boundary", () => {
    const sealed = seal("invite", { inviteId: "abc" }, { now: NOW, ttlSeconds: 60 });
    assert.ok(open("invite", sealed, NOW + 59_000));
    assert.equal(open("invite", sealed, NOW + 60_000), null);
    assert.equal(open("invite", sealed, NOW + 3_600_000), null);
  });

  it("default lifetimes: invite 15 minutes, link 10 minutes", () => {
    const invite = seal("invite", { inviteId: "a" }, { now: NOW });
    const link = seal("link", { userId: "u", provider: "github" }, { now: NOW });
    assert.ok(open("invite", invite, NOW + 14 * 60_000));
    assert.equal(open("invite", invite, NOW + 15 * 60_000), null);
    assert.ok(open("link", link, NOW + 9 * 60_000));
    assert.equal(open("link", link, NOW + 10 * 60_000), null);
  });

  it("a value sealed under another secret does not open", () => {
    const sealed = seal("invite", { inviteId: "abc" }, { now: NOW });
    process.env.AUTH_SECRET = "a-different-secret-a-different-secret-02";
    assert.equal(open("invite", sealed, NOW + 1000), null);
  });

  it("returns null for junk of every shape, never throws", () => {
    for (const junk of [undefined, null, "", ".", "..", "a.b.c", "!!.!!", "x".repeat(5000), "e30.AAAA"]) {
      assert.equal(open("invite", junk as string | undefined, NOW), null);
    }
  });

  it("will not let a payload set its own purpose or exp", () => {
    assert.throws(() => seal("invite", { purpose: "link" } as never), /purpose or exp/);
    assert.throws(() => seal("invite", { exp: 1 } as never), /purpose or exp/);
  });
});
