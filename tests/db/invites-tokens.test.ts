/**
 * Invites and tokens: single use, expiry, and what never comes back.
 * Skips without DATABASE_URL; use a disposable branch only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { checkInvite, checkInviteById } from "../../lib/db/invites";
import {
  consumeResetToken,
  consumeSignupToken,
  createResetToken,
  createSignupToken,
  deleteSignupTokensForEmail,
  peekResetToken,
  peekSignupToken,
} from "../../lib/db/tokens";
import { createTracker, skip } from "./helpers";

const t = createTracker();
after(async () => {
  await t.cleanup();
});

const inFuture = (ms = 3_600_000) => new Date(Date.now() + ms);

describe("invites", { skip }, () => {
  it("checkInvite is valid only for a live, unused, unrevoked code, and never redeems", async () => {
    const live = await t.invite({ maxUses: 2 });
    assert.deepEqual(await checkInvite(live.codeHash), { inviteId: live.id });
    assert.deepEqual(await checkInvite(live.codeHash), { inviteId: live.id }, "checking twice spends nothing");
    assert.equal(await checkInvite(`nope-${randomUUID()}`), null);

    const expired = await t.invite({ expiresInMs: -1000 });
    assert.equal(await checkInvite(expired.codeHash), null);

    const revoked = await t.invite();
    await getDb().execute(sql`update invites set revoked_at = now() where id = ${revoked.id}`);
    assert.equal(await checkInvite(revoked.codeHash), null);

    const usedUp = await t.invite({ maxUses: 1 });
    await getDb().execute(sql`update invites set used_count = 1 where id = ${usedUp.id}`);
    assert.equal(await checkInvite(usedUp.codeHash), null);
  });

  it("the database refuses a label over 60 characters and used_count over max_uses", async () => {
    const inv = await t.invite({ maxUses: 1 });
    await assert.rejects(() =>
      getDb().execute(sql`update invites set label = ${"x".repeat(61)} where id = ${inv.id}`),
    );
    await assert.rejects(() =>
      getDb().execute(sql`update invites set used_count = 2 where id = ${inv.id}`),
    );
  });
});

describe("signup tokens", { skip }, () => {
  it("are single use: of several parallel consumes exactly one gets the row", async () => {
    const invite = await t.invite();
    const hash = `st-${randomUUID()}`;
    await createSignupToken({
      tokenHash: hash,
      email: "Mixed.Case@Example.test",
      inviteId: invite.id,
      expiresAt: inFuture(),
    });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => consumeSignupToken(hash)),
    );
    const got = results.filter((r) => r !== null);
    assert.equal(got.length, 1);
    assert.deepEqual(got[0], { email: "mixed.case@example.test", inviteId: invite.id });
    assert.equal(await consumeSignupToken(hash), null, "and never again");
  });

  it("an expired token is not consumable, and is gone once any token is created", async () => {
    const invite = await t.invite();
    const stale = `st-${randomUUID()}`;
    await createSignupToken({
      tokenHash: stale,
      email: `stale-${randomUUID()}@example.test`,
      inviteId: invite.id,
      expiresAt: inFuture(-60_000),
    });
    assert.equal(await consumeSignupToken(stale), null, "expired: never consumable");

    await createSignupToken({
      tokenHash: `st-${randomUUID()}`,
      email: `fresh-${randomUUID()}@example.test`,
      inviteId: invite.id,
      expiresAt: inFuture(),
    });
    // Test files run in parallel, and another file's insert may have pruned
    // the stale row first, so "was it still there before" is not asserted -
    // only that it cannot survive an insert. consumeSignupToken above already
    // proves expiry; this proves the row does not linger.
    const left = await getDb().execute(
      sql`select count(*)::int n from signup_tokens where token_hash = ${stale}`,
    );
    assert.equal((left.rows[0] as { n: number }).n, 0, "pruned by a later insert");
  });

  it("deleteSignupTokensForEmail removes every token for that address, any case, and no other", async () => {
    const invite = await t.invite();
    const email = `dup-${randomUUID()}@example.test`;
    const other = `keep-${randomUUID()}@example.test`;
    const hashes = [`st-${randomUUID()}`, `st-${randomUUID()}`, `st-${randomUUID()}`];
    await createSignupToken({ tokenHash: hashes[0], email, inviteId: invite.id, expiresAt: inFuture() });
    await createSignupToken({ tokenHash: hashes[1], email: email.toUpperCase(), inviteId: invite.id, expiresAt: inFuture() });
    await createSignupToken({ tokenHash: hashes[2], email: other, inviteId: invite.id, expiresAt: inFuture() });

    await deleteSignupTokensForEmail(email);
    assert.equal(await consumeSignupToken(hashes[0]), null);
    assert.equal(await consumeSignupToken(hashes[1]), null);
    assert.ok(await consumeSignupToken(hashes[2]), "another address is untouched");
  });
});

describe("password reset tokens", { skip }, () => {
  it("are single use and expire", async () => {
    const user = await t.user({ label: "reset" });
    const hash = `rt-${randomUUID()}`;
    await createResetToken(user, hash, inFuture());
    const results = await Promise.all(
      Array.from({ length: 5 }, () => consumeResetToken(hash)),
    );
    assert.equal(results.filter((r) => r !== null).length, 1);
    assert.deepEqual(results.find((r) => r !== null), { userId: user });
    assert.equal(await consumeResetToken(hash), null);

    const old = `rt-${randomUUID()}`;
    await createResetToken(user, old, inFuture(-60_000));
    assert.equal(await consumeResetToken(old), null, "expired");
  });

  it("issuing a new token deletes the user's older ones, and only theirs", async () => {
    const a = await t.user({ label: "reset-a" });
    const b = await t.user({ label: "reset-b" });
    const [a1, a2, b1] = [`rt-${randomUUID()}`, `rt-${randomUUID()}`, `rt-${randomUUID()}`];
    await createResetToken(a, a1, inFuture());
    await createResetToken(b, b1, inFuture());
    await createResetToken(a, a2, inFuture());

    assert.equal(await consumeResetToken(a1), null, "A's older token is gone");
    assert.deepEqual(await consumeResetToken(b1), { userId: b }, "B's token is untouched");
    assert.deepEqual(await consumeResetToken(a2), { userId: a });
  });
});

describe("peeking at tokens", { skip }, () => {
  it("peekSignupToken: true when live, false when expired or unknown, and it never consumes", async () => {
    const invite = await t.invite();
    const live = `st-${randomUUID()}`;
    const old = `st-${randomUUID()}`;
    const email = `peek-${randomUUID()}@example.test`;
    await createSignupToken({ tokenHash: live, email, inviteId: invite.id, expiresAt: inFuture() });
    await createSignupToken({ tokenHash: old, email, inviteId: invite.id, expiresAt: inFuture(-60_000) });

    assert.equal(await peekSignupToken(live), true);
    assert.equal(await peekSignupToken(live), true, "peeking twice changes nothing");
    assert.equal(await peekSignupToken(old), false);
    assert.equal(await peekSignupToken(`st-${randomUUID()}`), false);

    assert.deepEqual(await consumeSignupToken(live), { email, inviteId: invite.id }, "still consumable once");
    assert.equal(await consumeSignupToken(live), null);
    assert.equal(await peekSignupToken(live), false, "gone after consume");
    await assert.rejects(() => peekSignupToken(""), "an empty hash is rejected");
  });

  it("peekResetToken: true when live, false when expired or unknown, and it never consumes", async () => {
    const user = await t.user({ label: "peek-reset" });
    const live = `rt-${randomUUID()}`;
    await createResetToken(user, live, inFuture());

    assert.equal(await peekResetToken(live), true);
    assert.equal(await peekResetToken(live), true);
    assert.equal(await peekResetToken(`rt-${randomUUID()}`), false);
    assert.deepEqual(await consumeResetToken(live), { userId: user }, "still consumable once");
    assert.equal(await consumeResetToken(live), null);
    assert.equal(await peekResetToken(live), false);

    const expired = `rt-${randomUUID()}`;
    await createResetToken(user, expired, inFuture(-60_000));
    assert.equal(await peekResetToken(expired), false);
    await assert.rejects(() => peekResetToken(""), "an empty hash is rejected");
  });
});

describe("checkInviteById", { skip }, () => {
  it("is true only for a live invite, and never changes used_count", async () => {
    const db = getDb();
    const used = async (id: string) =>
      Number(((await db.execute(sql`select used_count from invites where id = ${id}`)).rows[0] as { used_count: number }).used_count);

    const live = await t.invite({ maxUses: 2 });
    assert.equal(await checkInviteById(live.id), true);
    assert.equal(await checkInviteById(live.id), true);
    assert.equal(await used(live.id), 0, "checking spends nothing");

    const revoked = await t.invite();
    await db.execute(sql`update invites set revoked_at = now() where id = ${revoked.id}`);
    assert.equal(await checkInviteById(revoked.id), false);

    const expired = await t.invite({ expiresInMs: -1000 });
    assert.equal(await checkInviteById(expired.id), false);

    const usedUp = await t.invite({ maxUses: 1 });
    await db.execute(sql`update invites set used_count = 1 where id = ${usedUp.id}`);
    assert.equal(await checkInviteById(usedUp.id), false);

    assert.equal(await checkInviteById(randomUUID()), false, "unknown");
  });

  it("a malformed id returns false instead of throwing", async () => {
    for (const bad of ["", "not-a-uuid", "1' or '1'='1", "00000000-0000-0000-0000-00000000000g"]) {
      assert.equal(await checkInviteById(bad), false);
    }
  });
});
