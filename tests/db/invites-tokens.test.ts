/**
 * Invites and tokens: single use, expiry, and what never comes back.
 * Skips without DATABASE_URL; use a disposable branch only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import {
  checkInvite,
  clearInviteLabel,
  createInvite,
  listInvites,
  revokeInvite,
} from "../../lib/db/invites";
import {
  consumeResetToken,
  consumeSignupToken,
  createResetToken,
  createSignupToken,
  deleteSignupTokensForEmail,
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
    assert.equal(await revokeInvite(revoked.id), true);
    assert.equal(await checkInvite(revoked.codeHash), null);

    const usedUp = await t.invite({ maxUses: 1 });
    await getDb().execute(sql`update invites set used_count = 1 where id = ${usedUp.id}`);
    assert.equal(await checkInvite(usedUp.codeHash), null);
  });

  it("listInvites reports a status and never the code hash; label can be cleared", async () => {
    const inv = await t.invite({ label: "for a friend" });
    const rows = await listInvites();
    const mine = rows.find((r) => r.id === inv.id);
    assert.ok(mine);
    assert.equal(mine.status, "active");
    assert.equal(mine.label, "for a friend");
    assert.ok(!("codeHash" in mine) && !JSON.stringify(rows).includes(inv.codeHash));

    assert.equal(await clearInviteLabel(inv.id), true);
    assert.equal((await listInvites()).find((r) => r.id === inv.id)?.label, null);
    assert.equal(await clearInviteLabel(randomUUID()), false);

    await revokeInvite(inv.id);
    assert.equal((await listInvites()).find((r) => r.id === inv.id)?.status, "revoked");
    assert.equal(await revokeInvite(randomUUID()), false);
  });

  it("the database refuses a label over 60 characters and used_count over max_uses", async () => {
    const admin = await t.user({ label: "admin" });
    await assert.rejects(() =>
      createInvite(admin, {
        codeHash: `test-${randomUUID()}`,
        maxUses: 1,
        expiresAt: inFuture(),
        label: "x".repeat(61),
      }),
    );
    const inv = await t.invite({ maxUses: 1 });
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

  it("an expired token is not consumable, and creating a token prunes expired ones", async () => {
    const invite = await t.invite();
    const stale = `st-${randomUUID()}`;
    await createSignupToken({
      tokenHash: stale,
      email: `stale-${randomUUID()}@example.test`,
      inviteId: invite.id,
      expiresAt: inFuture(-60_000),
    });
    assert.equal(await consumeSignupToken(stale), null, "expired");

    const present = async (hash: string) =>
      Number(
        (
          (await getDb().execute(sql`select count(*)::int n from signup_tokens where token_hash = ${hash}`))
            .rows[0] as { n: number }
        ).n,
      );
    assert.equal(await present(stale), 1, "still stored until something prunes it");

    await createSignupToken({
      tokenHash: `st-${randomUUID()}`,
      email: `fresh-${randomUUID()}@example.test`,
      inviteId: invite.id,
      expiresAt: inFuture(),
    });
    assert.equal(await present(stale), 0, "pruned by the next insert");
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
