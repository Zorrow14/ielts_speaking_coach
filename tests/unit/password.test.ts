/**
 * Password hashing: round trip, stored format, bounds, normalisation, and the
 * dummy-hash path. Uses the real parameters once and cheap ones elsewhere.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DUMMY_HASH,
  SCRYPT_PARAMS,
  checkPasswordRules,
  formatHash,
  hashPassword,
  parseHash,
  verifyPassword,
} from "../../lib/auth/password";

const CHEAP = { logN: 10, r: 8, p: 1 } as const;
const SALT16 = "AAAAAAAAAAAAAAAAAAAAAA==";
const KEY32 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("password hashing", () => {
  it("round-trips with the production parameters and records them in the string", async () => {
    const hash = await hashPassword("correct horse battery");
    assert.match(hash, /^scrypt\$16\$8\$2\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    assert.deepEqual(parseHash(hash)?.params, SCRYPT_PARAMS);
    assert.equal(parseHash(hash)?.salt.length, 16);
    assert.equal(parseHash(hash)?.key.length, 64);
    assert.equal(await verifyPassword("correct horse battery", hash), true);
    assert.equal(await verifyPassword("correct horse batterz", hash), false);
    assert.equal(await verifyPassword("", hash), false);
  });

  it("uses a fresh salt each time", async () => {
    const a = await hashPassword("same password twice", CHEAP);
    const b = await hashPassword("same password twice", CHEAP);
    assert.notEqual(a, b);
    assert.equal(await verifyPassword("same password twice", a), true);
    assert.equal(await verifyPassword("same password twice", b), true);
  });

  it("verifies with the parameters stored in the hash, not the current ones", async () => {
    const old = await hashPassword("an older hash here", { logN: 11, r: 8, p: 1 });
    assert.deepEqual(parseHash(old)?.params, { logN: 11, r: 8, p: 1 });
    assert.equal(await verifyPassword("an older hash here", old), true);
  });

  it("normalises with NFKC, so visually identical passwords match", async () => {
    // "e" plus a combining acute folds to the precomposed e-acute; full-width digits fold to ASCII.
    const hash = await hashPassword("café au lait 123", CHEAP);
    assert.equal(await verifyPassword("café au lait 123", hash), true);
    assert.equal(await verifyPassword("café au lait １２３", hash), true);
  });

  it("counts characters, not bytes: 10 to 128 code points", () => {
    assert.equal(checkPasswordRules("123456789"), "too_short");
    assert.equal(checkPasswordRules("1234567890"), "ok");
    assert.equal(checkPasswordRules("a".repeat(128)), "ok");
    assert.equal(checkPasswordRules("a".repeat(129)), "too_long");
    // Ten emoji are ten characters although far more than ten bytes.
    assert.equal(checkPasswordRules("\u{1F600}".repeat(10)), "ok");
    assert.equal(checkPasswordRules("\u{1F600}".repeat(9)), "too_short");
  });

  it("refuses to hash a password that breaks the rules", async () => {
    await assert.rejects(() => hashPassword("short"), RangeError);
  });

  it("returns false, never throws, for a malformed or hostile stored value", async () => {
    for (const bad of [
      "",
      "plain",
      "scrypt$16$8$2$abc",
      `bcrypt$16$8$2$${SALT16}$${KEY32}`,
      `scrypt$99$8$2$${SALT16}$${KEY32}`,
      `scrypt$16$99999$2$${SALT16}$${KEY32}`,
      `scrypt$x$8$2$${SALT16}$${KEY32}`,
    ]) {
      assert.equal(await verifyPassword("anything at all", bad), false, bad);
    }
    assert.equal(parseHash(`scrypt$99$8$2$${SALT16}$${KEY32}`), null);
  });

  it("the dummy hash is well formed, uses the current parameters, and matches nothing", async () => {
    const parsed = parseHash(DUMMY_HASH);
    assert.ok(parsed, "must parse, or the unknown-email path would skip the work");
    assert.deepEqual(parsed?.params, SCRYPT_PARAMS);
    for (const guess of ["", "x", "password", "0123456789abcdef", "ZZZZZZZZZZ"]) {
      assert.equal(await verifyPassword(guess, DUMMY_HASH), false);
    }
  });

  it("formatHash and parseHash agree", () => {
    const salt = Buffer.alloc(16, 1);
    const key = Buffer.alloc(64, 2);
    const parsed = parseHash(formatHash(CHEAP, salt, key));
    assert.deepEqual(parsed?.params, CHEAP);
    assert.ok(parsed?.salt.equals(salt) && parsed?.key.equals(key));
  });
});
