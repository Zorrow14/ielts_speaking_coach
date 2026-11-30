/**
 * Stage 5 security-review fixes: the export allow-lists, the compare-and-set
 * password change, the notice lookup and the export_user limit.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { getTableConfig, PgTable as PgTableClass, type PgTable } from "drizzle-orm/pg-core";
import { getTableColumns, is, sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import * as schema from "../../lib/db/schema";
import { EXCLUDED_COLUMNS, EXPORTED_COLUMNS, exportAccount } from "../../lib/db/account";
import { getNoticeSeenAt, getPasswordHash, setPasswordIfUnchanged } from "../../lib/db/identity";
import { createResetToken } from "../../lib/db/tokens";
import { EXPORT_PER_HOUR, LIMITS, consumeLimit } from "../../lib/rate-limit";
import { countFor, createTracker, seedAnswer, skip } from "./helpers";

const t = createTracker();
const limitKeys: string[] = [];
after(async () => {
  await t.cleanup();
  if (limitKeys.length > 0) {
    for (const key of limitKeys) {
      await getDb().execute(sql`delete from limit_buckets where scope = 'export_user' and key_hash = ${key}`);
    }
  }
});

describe("export allow-lists", () => {
  it("allow-list plus exclusions name every column of each exported table", () => {
    const byName = new Map<string, PgTable>();
    for (const v of Object.values(schema) as unknown[]) {
      if (is(v, PgTableClass)) byName.set(getTableConfig(v as PgTable).name, v as PgTable);
    }
    for (const [name, allowed] of Object.entries(EXPORTED_COLUMNS)) {
      const table = byName.get(name);
      assert.ok(table, `${name} is not a table`);
      const cols = Object.keys(getTableColumns(table));
      const excluded = Object.keys(EXCLUDED_COLUMNS[name] ?? {});
      assert.deepEqual([...allowed, ...excluded].sort(), [...cols].sort(), `${name} columns drifted`);
      for (const reason of Object.values(EXCLUDED_COLUMNS[name] ?? {})) assert.ok(reason.length > 5);
    }
    assert.ok(EXCLUDED_COLUMNS.answers.clientToken);
    assert.ok(EXCLUDED_COLUMNS.users.passwordHash);
    assert.ok(EXCLUDED_COLUMNS.accounts.providerAccountId);
  });
});

describe("exportAccount columns", { skip }, () => {
  it("exports exactly the allow-listed keys per table", async () => {
    const a = await t.user({ verified: true });
    await seedAnswer(a);
    const db = getDb();
    await db.execute(sql`insert into accounts (user_id, provider, provider_account_id)
      values (${a}::uuid, 'github', ${`t-${randomUUID()}`})`);
    await db.execute(sql`insert into vocab_notebook (user_id, phrase) values (${a}::uuid, 'test phrase')`);
    await db.execute(sql`insert into api_requests (user_id, route) values (${a}::uuid, 'question')`);
    const out = await exportAccount(a);
    assert.ok(out);
    const sections: Array<[string, object[]]> = [
      ["accounts", out.profile.signInMethods],
      ["sessions", out.sessions],
      ["answers", out.answers],
      ["feedback", out.feedback],
      ["mistakes", out.mistakes],
      ["vocab_notebook", out.vocab],
      ["api_requests", out.apiRequests],
    ];
    for (const [name, rows] of sections) {
      assert.ok(rows.length > 0, `${name} seeded`);
      if (name === "accounts") {
        // signInMethods renames provider/createdAt to provider/linkedAt.
        for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ["linkedAt", "provider"]);
        assert.deepEqual([...EXPORTED_COLUMNS.accounts].sort(), ["createdAt", "provider"]);
        continue;
      }
      for (const row of rows) {
        assert.deepEqual(Object.keys(row).sort(), [...EXPORTED_COLUMNS[name]].sort(), name);
      }
    }
    // Profile: allow-listed columns map to exactly these keys; emailVerified
    // is derived from emailVerifiedAt.
    assert.deepEqual(
      Object.keys(out.profile).sort(),
      ["createdAt", "email", "emailVerified", "role", "signInMethods"],
    );
    assert.deepEqual(
      [...EXPORTED_COLUMNS.users].sort(),
      ["createdAt", "email", "emailVerifiedAt", "role"],
    );
    assert.equal(out.profile.emailVerified, true);
  });
});

describe("setPasswordIfUnchanged", { skip }, () => {
  it("matches: true, bumps session_version, deletes only that user's reset tokens", async () => {
    const a = await t.user({ password: true });
    const b = await t.user({ password: true });
    await createResetToken(a, `rt-${randomUUID()}`, new Date(Date.now() + 3_600_000));
    await createResetToken(b, `rt-${randomUUID()}`, new Date(Date.now() + 3_600_000));
    const svBefore = await sv(a);
    assert.equal(await setPasswordIfUnchanged(a, "scrypt$test", "scrypt$new"), true);
    assert.equal(await getPasswordHash(a), "scrypt$new");
    assert.equal(await sv(a), svBefore + 1);
    assert.equal(await countFor("password_reset_tokens", a), 0);
    assert.equal(await countFor("password_reset_tokens", b), 1, "B's tokens kept");
    assert.equal(await getPasswordHash(b), "scrypt$test", "B's password untouched");
  });

  it("stale expected hash: false, nothing changed, tokens kept", async () => {
    const a = await t.user({ password: true });
    await createResetToken(a, `rt-${randomUUID()}`, new Date(Date.now() + 3_600_000));
    const svBefore = await sv(a);
    assert.equal(await setPasswordIfUnchanged(a, "scrypt$stale", "scrypt$new"), false);
    assert.equal(await getPasswordHash(a), "scrypt$test");
    assert.equal(await sv(a), svBefore);
    assert.equal(await countFor("password_reset_tokens", a), 1);
    assert.equal(await setPasswordIfUnchanged(randomUUID(), "scrypt$test", "x"), false);
  });

  it("of two racing changes from the same hash, exactly one wins", async () => {
    const a = await t.user({ password: true });
    const r = await Promise.all([
      setPasswordIfUnchanged(a, "scrypt$test", "scrypt$one"),
      setPasswordIfUnchanged(a, "scrypt$test", "scrypt$two"),
    ]);
    assert.equal(r.filter(Boolean).length, 1);
  });
});

describe("getNoticeSeenAt", { skip }, () => {
  it("null, a date, undefined, and per user", async () => {
    const a = await t.user();
    const b = await t.user();
    assert.equal(await getNoticeSeenAt(a), null);
    const when = new Date("2026-11-01T10:00:00.000Z");
    await getDb().execute(sql`update users set notice_seen_at = ${when.toISOString()}::timestamptz where id = ${a}`);
    const got = await getNoticeSeenAt(a);
    assert.ok(got instanceof Date);
    assert.equal(got.toISOString(), when.toISOString());
    assert.equal(await getNoticeSeenAt(b), null, "B is unaffected");
    assert.equal(await getNoticeSeenAt(randomUUID()), undefined);
  });
});

describe("export_user limit", { skip }, () => {
  it("is hourly with a cap of 5, consumes and refuses at the cap", async () => {
    assert.equal(EXPORT_PER_HOUR, 5);
    assert.equal(LIMITS.export_user.windowSeconds, 3600);
    assert.equal(LIMITS.export_user.cap, EXPORT_PER_HOUR);
    const key = `test-${randomUUID()}`;
    const other = `test-${randomUUID()}`;
    limitKeys.push(key, other);
    for (let i = 0; i < 2; i++) assert.equal(await consumeLimit("export_user", key, 2), true);
    assert.equal(await consumeLimit("export_user", key, 2), false);
    assert.equal(await consumeLimit("export_user", other, 2), true, "another key is separate");
  });
});

async function sv(userId: string): Promise<number> {
  const r = await getDb().execute(sql`select session_version from users where id = ${userId}`);
  return Number((r.rows[0] as { session_version: number }).session_version);
}
