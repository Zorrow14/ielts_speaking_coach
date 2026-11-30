import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  expiryFrom,
  parseBoundedInt,
  parseDisabledFlag,
  parseId,
  parseInviteForm,
  parseLabel,
} from "../../lib/auth/admin-forms";
import { adminMessageFor } from "../../lib/auth/messages";

const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const ID = "123e4567-e89b-12d3-a456-426614174000";

describe("admin form parsing", () => {
  it("accepts only uuid-shaped ids", () => {
    assert.equal(parseId(ID), ID);
    for (const bad of ["", "abc", ID + "x", `${ID}'; drop table users`, null, 5, undefined])
      assert.equal(parseId(bad), null);
  });

  it("disabled is exactly 1 or 0", () => {
    assert.equal(parseDisabledFlag("1"), true);
    assert.equal(parseDisabledFlag("0"), false);
    for (const bad of ["", "true", "01", " 1", "2", null, undefined, 1])
      assert.equal(parseDisabledFlag(bad), null);
  });

  it("bounded ints: fallback when absent, null when out of range or malformed", () => {
    const r = { min: 1, max: 50, fallback: 1 };
    assert.equal(parseBoundedInt(null, r), 1);
    assert.equal(parseBoundedInt("", r), 1);
    assert.equal(parseBoundedInt("50", r), 50);
    assert.equal(parseBoundedInt(" 7 ", r), 7);
    for (const bad of ["0", "51", "-1", "1.5", "1e1", "abc", "99999"]) assert.equal(parseBoundedInt(bad, r), null);
  });

  it("label: trimmed, blank is null, 60 chars max, no control characters", () => {
    assert.deepEqual(parseLabel("  Sam  "), { ok: true, label: "Sam" });
    assert.deepEqual(parseLabel("   "), { ok: true, label: null });
    assert.deepEqual(parseLabel("a".repeat(60)), { ok: true, label: "a".repeat(60) });
    assert.deepEqual(parseLabel("a".repeat(61)), { ok: false });
    assert.deepEqual(parseLabel("a\nb"), { ok: false });
    assert.deepEqual(parseLabel(["x"]), { ok: false });
    const invisible = ["\u0000", "\u0007", "\u007f", "\u0085", "\u009f", "\u200b", "\u200d", "\u200f", "\u2028", "\u2029", "\u202e", "\u2066", "\u2069", "\ufeff", "\u061c", "\u2060", "\u2064", "\u00ad", "\u180e", "\u{e0041}", "\u{e007f}"];
    for (const bad of invisible) {
      assert.deepEqual(parseLabel(`a${bad}b`), { ok: false }, `rejects U+${bad.codePointAt(0)!.toString(16)}`);
    }
    assert.deepEqual(parseLabel("Zoë é 日本"), { ok: true, label: "Zoë é 日本" });
  });

  it("invite form: defaults, valid values, and refusals", () => {
    assert.deepEqual(parseInviteForm(form({})), { maxUses: 1, expiresInDays: 7, label: null });
    assert.deepEqual(parseInviteForm(form({ maxUses: "5", expiresInDays: "30", label: " Mum " })), {
      maxUses: 5,
      expiresInDays: 30,
      label: "Mum",
    });
    assert.equal(parseInviteForm(form({ maxUses: "51" })), null);
    assert.equal(parseInviteForm(form({ expiresInDays: "31" })), null);
    assert.equal(parseInviteForm(form({ label: "x".repeat(61) })), null);
  });

  it("expiry adds whole days", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    assert.equal(expiryFrom(now, 7).toISOString(), "2026-01-08T00:00:00.000Z");
  });
});

describe("adminMessageFor", () => {
  it("knows its notices and errors", () => {
    for (const c of ["invite_revoked", "label_cleared", "user_disabled", "user_enabled"])
      assert.ok(adminMessageFor("notice", c));
    for (const c of ["not_found", "invalid_input"]) assert.ok(adminMessageFor("error", c));
  });
  it("returns null for anything else, including a code from the other kind", () => {
    assert.equal(adminMessageFor("notice", "not_found"), null);
    assert.equal(adminMessageFor("error", "user_enabled"), null);
    assert.equal(adminMessageFor("error", "credentials"), null);
    assert.equal(adminMessageFor("notice", "__proto__"), null);
    assert.equal(adminMessageFor("error", "constructor"), null);
    assert.equal(adminMessageFor("error", undefined), null);
    assert.equal(adminMessageFor("notice", ""), null);
  });
});
