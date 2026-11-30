/**
 * Account deletion (the last-admin guard, cascade coverage) and
 * setUserDisabled and the admin-gated invite functions. Skips without
 * DATABASE_URL; disposable branch only.
 *
 * Every test that needs an ENABLED ADMIN lives in this file, because tests in
 * one file run in sequence while files run in parallel: an admin made in
 * another file would change what the last-admin guard answers here.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { is, sql } from "drizzle-orm";
import { PgTable as PgTableClass } from "drizzle-orm/pg-core";
import { getDb } from "../../lib/db";
import * as schema from "../../lib/db/schema";
import { deleteAccount, AccountDeleteContention } from "../../lib/db/account";
import { countUsers, listUsersForAdmin, setUserDisabled } from "../../lib/db/admin";
import { clearInviteLabel, createInvite, listInvites, revokeInvite } from "../../lib/db/invites";
import { loadSessionUser } from "../../lib/db/identity";
import { createResetToken, createSignupToken } from "../../lib/db/tokens";
import { addVocab } from "../../lib/db/vocab";
import { consumeDailyAllowance } from "../../lib/rate-limit";
import { createTracker, seedAnswer, skip } from "./helpers";

const t = createTracker();
after(async () => {
  await t.cleanup();
});

/**
 * Demotes the admins earlier tests left behind (ours only), then counts enabled
 * admins that are not ours. Their existence changes the guard's answer.
 */
async function foreignAdmins(): Promise<number> {
  const ours = t.userIds.length > 0 ? t.userIds : [randomUUID()];
  const list = sql.raw(`array[${ours.map((i) => `'${i}'::uuid`).join(",")}]`);
  await getDb().execute(sql`update users set role = 'user' where id = any(${list})`);
  const r = await getDb().execute(sql`
    select count(*)::int n from users
    where role = 'admin' and disabled_at is null
      and id <> all(${list})
  `);
  return Number((r.rows[0] as { n: number }).n);
}

/**
 * The last-admin tests cannot be staged while an enabled admin exists that the
 * tests did not create (for example from a link-owner-account --apply
 * rehearsal). That must be loud: a silent skip would let the coverage vanish.
 * ALLOW_FOREIGN_ADMINS=1 opts out explicitly, and then the skip says why.
 * Returns true when the test was skipped.
 */
async function refuseForeignAdmins(ctx: { skip: (reason: string) => void }): Promise<boolean> {
  const foreign = await foreignAdmins();
  if (foreign === 0) return false;
  if (process.env.ALLOW_FOREIGN_ADMINS === "1") {
    ctx.skip(`ALLOW_FOREIGN_ADMINS=1: ${foreign} enabled admin(s) on this branch were not created by the tests`);
    return true;
  }
  assert.fail(
    `${foreign} enabled admin(s) exist on this database that these tests did not create ` +
      "(for example from a link-owner-account --apply rehearsal), so the last-admin guard " +
      "cannot be tested. Demote or remove them, or set ALLOW_FOREIGN_ADMINS=1 to skip these tests knowingly.",
  );
}

const exists = async (id: string) =>
  Number(
    ((await getDb().execute(sql`select count(*)::int n from users where id = ${id}`)).rows[0] as {
      n: number;
    }).n,
  ) === 1;

describe("deleteAccount", { skip }, () => {
  it("deletes an ordinary user, and reports an already-deleted user as deleted", async () => {
    const u = await t.user({ label: "del" });
    assert.equal(await deleteAccount(u), "deleted");
    assert.equal(await exists(u), false);
    assert.equal(await deleteAccount(u), "deleted", "idempotent");
    assert.equal(await deleteAccount(randomUUID()), "deleted");
  });

  it("deleting one user leaves another user's data alone", async () => {
    const a = await t.user({ label: "keep-a" });
    const b = await t.user({ label: "gone-b" });
    await seedAnswer(a);
    await seedAnswer(b);
    await addVocab(a, { phrase: "mine" });

    assert.equal(await deleteAccount(b), "deleted");
    const left = await getDb().execute(sql`
      select (select count(*) from answers where user_id = ${a})::int as answers,
             (select count(*) from vocab_notebook where user_id = ${a})::int as vocab,
             (select count(*) from answers where user_id = ${b})::int as theirs
    `);
    assert.deepEqual(left.rows[0], { answers: 1, vocab: 1, theirs: 0 });
  });

  it("the last enabled admin cannot delete themselves; a second admin changes that", async (ctx) => {
    if (await refuseForeignAdmins(ctx)) return;
    const a1 = await t.user({ label: "admin1", role: "admin" });
    assert.equal(await deleteAccount(a1), "last_admin");
    assert.ok(await exists(a1), "the row is still there");

    const a2 = await t.user({ label: "admin2", role: "admin" });
    assert.equal(await deleteAccount(a1), "deleted", "another admin exists");
    assert.equal(await deleteAccount(a2), "last_admin", "and now a2 is the last");
    assert.ok(await exists(a2));
  });

  it("a disabled admin does not count as another admin", async (ctx) => {
    if (await refuseForeignAdmins(ctx)) return;
    const a1 = await t.user({ label: "admin-a", role: "admin" });
    const a2 = await t.user({ label: "admin-b", role: "admin" });
    await getDb().execute(sql`update users set disabled_at = now() where id = ${a2}`);
    assert.equal(await deleteAccount(a1), "last_admin");
    assert.ok(await exists(a1));
  });

  it("two admins deleting themselves at once never leave zero admins", async (ctx) => {
    if (await refuseForeignAdmins(ctx)) return;
    const a1 = await t.user({ label: "race-a", role: "admin" });
    const a2 = await t.user({ label: "race-b", role: "admin" });
    const settled = await Promise.allSettled([deleteAccount(a1), deleteAccount(a2)]);

    for (const s of settled) {
      if (s.status === "rejected") {
        assert.ok(
          s.reason instanceof AccountDeleteContention,
          "a deadlock is surfaced as retryable, never as a success",
        );
        assert.equal(s.reason.code, "40P01");
      }
    }
    const deleted = settled.filter((s) => s.status === "fulfilled" && s.value === "deleted");
    assert.ok(deleted.length <= 1, "at most one admin may be deleted");
    assert.ok((await exists(a1)) || (await exists(a2)), "an admin remains");
  });

  it("removes signup tokens for a VERIFIED email only, and sets invites.created_by to null", async () => {
    const verifiedEmail = `v-${randomUUID()}@example.test`;
    const unverifiedEmail = `u-${randomUUID()}@example.test`;
    const verified = await t.user({ email: verifiedEmail, verified: true });
    const unverified = await t.user({ email: unverifiedEmail, verified: false });
    const invite = await t.invite();
    const tokenCount = async (email: string) =>
      Number(
        (
          (await getDb().execute(sql`select count(*)::int n from signup_tokens where lower(email) = ${email}`))
            .rows[0] as { n: number }
        ).n,
      );
    for (const email of [verifiedEmail, unverifiedEmail]) {
      await createSignupToken({
        tokenHash: `st-${randomUUID()}`,
        email,
        inviteId: invite.id,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
    }

    assert.equal(await deleteAccount(verified), "deleted");
    assert.equal(await tokenCount(verifiedEmail), 0, "verified: pending sign-ups go");
    assert.equal(await deleteAccount(unverified), "deleted");
    assert.equal(
      await tokenCount(unverifiedEmail),
      1,
      "unverified: the address may be someone else's pending sign-up, so it stays",
    );

    const maker = await t.user({ label: "maker" });
    const own = (
      (await getDb().execute(sql`
        insert into invites (code_hash, created_by, max_uses, expires_at)
        values (${`test-${randomUUID()}`}, ${maker}::uuid, 1, now() + interval '1 hour')
        returning id
      `)).rows[0] as { id: string }
    ).id;
    t.inviteIds.push(own);
    assert.equal(await deleteAccount(maker), "deleted");
    const row = await getDb().execute(sql`select created_by from invites where id = ${own}`);
    assert.deepEqual(row.rows[0], { created_by: null }, "the invite outlives its creator");
  });

  it("leaves no row anywhere: a row in every user table (two users), delete one, count zero; the other is untouched", async () => {
    const email = `ev-${randomUUID()}@example.test`;
    const userId = await t.user({ label: "everything", email, verified: true });
    const otherId = await t.user({ label: "bystander", verified: true });
    const invite = await t.invite();

    const fill = async (id: string, withEmail?: string) => {
      await seedAnswer(id);
      await addVocab(id, { phrase: "x" });
      await createResetToken(id, `rt-${randomUUID()}`, new Date(Date.now() + 3_600_000));
      process.env.BURST_REQUEST_CAP = "1000";
      // api_requests + rate_buckets; the role is a parameter, so the shared global counters stay untouched.
      await consumeDailyAllowance(id, "question", { role: "admin" });
      delete process.env.BURST_REQUEST_CAP;
      await getDb().execute(sql`
        insert into accounts (user_id, provider, provider_account_id)
        values (${id}, 'github', ${`gh-${randomUUID()}`})
      `);
      if (withEmail) {
        await createSignupToken({
          tokenHash: `st-${randomUUID()}`,
          email: withEmail,
          inviteId: invite.id,
          expiresAt: new Date(Date.now() + 3_600_000),
        });
      }
    };
    await fill(userId, email);
    await fill(otherId);

    // Every table with a user_id column, discovered from the schema itself.
    const tables = (Object.values(schema) as unknown[])
      .filter((value): value is PgTable => is(value, PgTableClass))
      .map((table) => getTableConfig(table))
      .filter((cfg) => cfg.columns.some((c) => c.name === "user_id"));
    assert.ok(tables.length >= 9, `found only ${tables.length} user tables`);

    const countAll = async (id: string) => {
      let total = 0;
      const perTable: Record<string, number> = {};
      for (const cfg of tables) {
        const r = await getDb().execute(
          sql.raw(`select count(*)::int n from "${cfg.name}" where user_id = '${id}'`),
        );
        perTable[cfg.name] = Number((r.rows[0] as { n: number }).n);
        total += perTable[cfg.name];
      }
      return { total, perTable };
    };
    const tokens = async () =>
      Number(
        (
          (await getDb().execute(sql`select count(*)::int n from signup_tokens where lower(email) = ${email}`))
            .rows[0] as { n: number }
        ).n,
      );
    const before = await countAll(userId);
    const otherBefore = await countAll(otherId);
    for (const cfg of tables) {
      assert.ok(before.perTable[cfg.name] > 0, `the test must put a row in ${cfg.name}`);
      assert.ok(otherBefore.perTable[cfg.name] > 0, `the bystander needs a row in ${cfg.name}`);
    }
    assert.equal(await tokens(), 1);

    assert.equal(await deleteAccount(userId), "deleted");
    const after = await countAll(userId);
    assert.equal(after.total, 0, JSON.stringify(after.perTable));
    assert.equal(await tokens(), 0, "the pending sign-up for the verified email is gone");
    assert.deepEqual(await countAll(otherId), otherBefore, "the other user is untouched");
  });
});

describe("setUserDisabled", { skip }, () => {
  it("disables a target, bumps session_version, and enabling bumps it again", async () => {
    const admin = await t.user({ label: "adm", role: "admin" });
    const target = await t.user({ label: "tgt" });

    assert.equal(await setUserDisabled(admin, target, true), true);
    const off = await loadSessionUser(target);
    assert.ok(off?.disabledAt);
    assert.equal(off.sessionVersion, 1);

    assert.equal(await setUserDisabled(admin, target, false), true);
    const on = await loadSessionUser(target);
    assert.equal(on?.disabledAt, null);
    assert.equal(on?.sessionVersion, 2, "re-enabling does not revive old sessions");
  });

  it("refuses the acting admin, changing nothing", async () => {
    const admin = await t.user({ label: "self", role: "admin" });
    assert.equal(await setUserDisabled(admin, admin, true), false);
    const after = await loadSessionUser(admin);
    assert.equal(after?.disabledAt, null);
    assert.equal(after?.sessionVersion, 0);
  });

  it("refuses an actor who is not an enabled admin, and a missing target", async () => {
    const plain = await t.user({ label: "plain" });
    const target = await t.user({ label: "victim" });
    assert.equal(await setUserDisabled(plain, target, true), false);
    assert.equal((await loadSessionUser(target))?.disabledAt, null);

    const admin = await t.user({ label: "adm2", role: "admin" });
    assert.equal(await setUserDisabled(admin, randomUUID(), true), false);

    const other = await t.user({ label: "adm3", role: "admin" });
    await getDb().execute(sql`update users set disabled_at = now() where id = ${other}`);
    assert.equal(await setUserDisabled(other, target, true), false, "a disabled admin cannot act");
  });
});

describe("setUserDisabled when the state already matches", { skip }, () => {
  it("a no-op changes nothing and does not bump session_version", async () => {
    const admin = await t.user({ label: "noop-adm", role: "admin" });
    const target = await t.user({ label: "noop-tgt" });

    assert.equal(await setUserDisabled(admin, target, false), false, "enabling an enabled user");
    assert.equal((await loadSessionUser(target))?.sessionVersion, 0);

    assert.equal(await setUserDisabled(admin, target, true), true);
    const off = await loadSessionUser(target);
    assert.equal(off?.sessionVersion, 1);

    assert.equal(await setUserDisabled(admin, target, true), false, "disabling a disabled user");
    const again = await loadSessionUser(target);
    assert.equal(again?.sessionVersion, 1);
    assert.equal(again?.disabledAt?.getTime(), off?.disabledAt?.getTime(), "disabled_at is not rewritten");
  });
});

describe("setUserDisabled and admin targets", { skip }, () => {
  it("an admin can never disable another admin, whichever way round", async () => {
    const a1 = await t.user({ label: "peer-a", role: "admin" });
    const a2 = await t.user({ label: "peer-b", role: "admin" });
    assert.equal(await setUserDisabled(a1, a2, true), false);
    assert.equal(await setUserDisabled(a2, a1, true), false);
    for (const id of [a1, a2]) {
      const u = await loadSessionUser(id);
      assert.equal(u?.disabledAt, null);
      assert.equal(u?.sessionVersion, 0, "nothing was bumped either");
    }
  });
});

describe("admin-gated invites", { skip }, () => {
  const spec = () => ({
    codeHash: `test-${randomUUID()}`,
    maxUses: 2,
    expiresAt: new Date(Date.now() + 3_600_000),
    label: "for a friend" as string | null,
  });

  it("an enabled admin can create, list, clear a label and revoke", async () => {
    const admin = await t.user({ label: "inv-admin", role: "admin" });
    const made = await createInvite(admin, spec());
    assert.ok(made);
    t.inviteIds.push(made.id);

    const rows = await listInvites(admin);
    const mine = rows.find((r) => r.id === made.id);
    assert.ok(mine);
    assert.equal(mine.status, "active");
    assert.equal(mine.label, "for a friend");
    assert.ok(!JSON.stringify(rows).includes("test-"), "no code hash is ever listed");

    assert.equal(await clearInviteLabel(admin, made.id), true);
    assert.equal((await listInvites(admin)).find((r) => r.id === made.id)?.label, null);
    assert.equal(await clearInviteLabel(admin, randomUUID()), false);

    assert.equal(await revokeInvite(admin, made.id), true);
    assert.equal((await listInvites(admin)).find((r) => r.id === made.id)?.status, "revoked");
    assert.equal(await revokeInvite(admin, randomUUID()), false);
  });

  it("a non-admin and a disabled admin are refused by every function, writing nothing", async () => {
    const admin = await t.user({ label: "inv-real", role: "admin" });
    const plain = await t.user({ label: "inv-plain" });
    const disabled = await t.user({ label: "inv-off", role: "admin" });
    await getDb().execute(sql`update users set disabled_at = now() where id = ${disabled}`);

    const made = await createInvite(admin, spec());
    assert.ok(made);
    t.inviteIds.push(made.id);

    for (const actor of [plain, disabled, randomUUID()]) {
      const s = spec();
      assert.equal(await createInvite(actor, s), null, "create refused");
      const stored = await getDb().execute(sql`select count(*)::int n from invites where code_hash = ${s.codeHash}`);
      assert.equal((stored.rows[0] as { n: number }).n, 0, "and nothing inserted");

      assert.deepEqual(await listInvites(actor), [], "list refused");
      assert.equal(await revokeInvite(actor, made.id), false, "revoke refused");
      assert.equal(await clearInviteLabel(actor, made.id), false, "clear refused");
    }
    const after = (await listInvites(admin)).find((r) => r.id === made.id);
    assert.equal(after?.status, "active");
    assert.equal(after?.label, "for a friend");
  });
});

describe("countUsers and listUsersForAdmin", { skip }, () => {
  it("returns data for an enabled admin, with providers, verified flag and last activity", async () => {
    const admin = await t.user({ label: "ls-admin", role: "admin" });
    const idle = await t.user({ label: "ls-idle", verified: false });
    const busy = await t.user({ label: "ls-busy", verified: true });
    const db = getDb();
    await db.execute(sql`
      insert into accounts (user_id, provider, provider_account_id) values
        (${busy}, 'google', ${`g-${randomUUID()}`}),
        (${busy}, 'github', ${`h-${randomUUID()}`})
    `);
    await db.execute(sql`
      insert into sessions (user_id, part, started_at) values (${busy}, 1, '2026-01-02T10:00:00Z')
    `);
    await db.execute(sql`
      insert into api_requests (user_id, route, created_at) values (${busy}, 'question', '2026-01-05T10:00:00Z')
    `);

    assert.ok((await countUsers(admin)) >= 3);
    const rows = await listUsersForAdmin(admin, 5000);
    const byId = new Map(rows.map((r) => [r.id, r]));

    const b = byId.get(busy);
    assert.ok(b);
    assert.equal(b.emailVerified, true);
    assert.deepEqual([...b.providers].sort(), ["github", "google"]);
    assert.equal(b.lastActiveAt?.toISOString(), "2026-01-05T10:00:00.000Z", "the later of session and request");
    assert.equal(b.role, "user");
    assert.equal(b.disabledAt, null);

    const i = byId.get(idle);
    assert.ok(i);
    assert.equal(i.emailVerified, false);
    assert.deepEqual(i.providers, []);
    assert.equal(i.lastActiveAt, null);

    assert.equal(byId.get(admin)?.role, "admin");

    // Newest first.
    for (let n = 1; n < rows.length; n++) {
      assert.ok(rows[n - 1].createdAt.getTime() >= rows[n].createdAt.getTime());
    }
    assert.equal((await listUsersForAdmin(admin, 1)).length, 1);

    // Account fields only: nothing from practice data.
    assert.deepEqual(Object.keys(b).sort(), [
      "createdAt", "disabledAt", "email", "emailVerified", "id", "lastActiveAt", "providers", "role",
    ]);
  });

  it("returns nothing for a non-admin, a disabled admin, or an unknown actor", async () => {
    const plain = await t.user({ label: "ls-plain" });
    const off = await t.user({ label: "ls-off", role: "admin" });
    await getDb().execute(sql`update users set disabled_at = now() where id = ${off}`);
    for (const actor of [plain, off, randomUUID()]) {
      assert.equal(await countUsers(actor), 0);
      assert.deepEqual(await listUsersForAdmin(actor), []);
    }
  });
});
