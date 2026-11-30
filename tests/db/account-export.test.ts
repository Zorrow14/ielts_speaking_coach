/**
 * Data export and the account summary (MULTI_USER.md sections 6 and 11d).
 * Two users throughout: nothing of B may appear in A's export, and the secrets
 * the export must never carry are searched for in the serialised JSON.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { getTableConfig, PgTable as PgTableClass, type PgTable } from "drizzle-orm/pg-core";
import { is, sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import * as schema from "../../lib/db/schema";
import { EXPORTED_TABLES, NOT_EXPORTED, exportAccount } from "../../lib/db/account";
import { getAccountSummary, getPasswordHash } from "../../lib/db/identity";
import { consumeDailyAllowance } from "../../lib/rate-limit";
import { addVocab } from "../../lib/db/vocab";
import { createResetToken } from "../../lib/db/tokens";
import { createTracker, seedAnswer, skip } from "./helpers";

const t = createTracker();
after(async () => {
  await t.cleanup();
});

async function seed(userId: string) {
  const { sessionId, answerId } = await seedAnswer(userId);
  await addVocab(userId, { phrase: `phrase-${randomUUID()}` });
  await createResetToken(userId, `rt-${randomUUID()}`, new Date(Date.now() + 3_600_000));
  process.env.BURST_REQUEST_CAP = "1000";
  await consumeDailyAllowance(userId, "question", { role: "admin" });
  delete process.env.BURST_REQUEST_CAP;
  const providerAccountId = `gh-secret-${randomUUID()}`;
  await getDb().execute(sql`
    insert into accounts (user_id, provider, provider_account_id)
    values (${userId}, 'github', ${providerAccountId})
  `);
  return { sessionId, answerId, providerAccountId };
}

describe("table coverage", () => {
  it("every table in the schema is either exported or has a stated reason", () => {
    const names = (Object.values(schema) as unknown[])
      .filter((v): v is PgTable => is(v, PgTableClass))
      .map((table) => getTableConfig(table).name);
    assert.ok(names.length >= 10);
    const covered = new Set([...EXPORTED_TABLES, ...Object.keys(NOT_EXPORTED)]);
    for (const name of names) assert.ok(covered.has(name), `${name} is neither exported nor explained`);
    for (const name of covered) assert.ok(names.includes(name), `${name} is listed but is not a table`);
    for (const name of EXPORTED_TABLES) {
      assert.equal(name in NOT_EXPORTED, false, `${name} is in both lists`);
    }
    for (const [name, reason] of Object.entries(NOT_EXPORTED)) {
      assert.ok(reason.length > 10, `${name} needs a reason`);
    }
  });
});

describe("exportAccount", { skip }, () => {
  it("contains the user's rows, none of another user's, and no secrets", async () => {
    const aEmail = `exp-a-${randomUUID()}@example.test`;
    const bEmail = `exp-b-${randomUUID()}@example.test`;
    const a = await t.user({ email: aEmail, verified: true, password: true });
    const b = await t.user({ email: bEmail, verified: false, password: true });
    const aSeed = await seed(a);
    const bSeed = await seed(b);
    await seedAnswer(a, { sessionId: aSeed.sessionId }); // a second answer for A

    const out = await exportAccount(a);
    assert.ok(out);
    assert.equal(out.formatVersion, 1);
    assert.ok(!Number.isNaN(Date.parse(out.exportedAt)));
    assert.equal(out.profile.email, aEmail);
    assert.equal(out.profile.emailVerified, true);
    assert.equal(out.profile.role, "user");
    assert.ok(!Number.isNaN(Date.parse(out.profile.createdAt)));
    assert.equal(out.profile.signInMethods.length, 1);
    assert.equal(out.profile.signInMethods[0].provider, "github");
    assert.ok(!Number.isNaN(Date.parse(out.profile.signInMethods[0].linkedAt)));

    assert.equal(out.sessions.length, 1);
    assert.equal(out.answers.length, 2);
    assert.equal(out.feedback.length, 2);
    assert.equal(out.mistakes.length, 2);
    assert.equal(out.vocab.length, 1);
    assert.equal(out.apiRequests.length, 1);

    const row = out.answers[0] as Record<string, unknown>;
    assert.equal(typeof row.createdAt, "string", "dates are ISO strings");
    assert.ok("sessionId" in row && "retryOfAnswerId" in row, "keys are camelCase");
    assert.ok(!("userId" in row) && !("user_id" in row), "user_id is dropped");
    for (const section of [out.sessions, out.feedback, out.mistakes, out.vocab, out.apiRequests]) {
      for (const r of section) assert.ok(!("userId" in r), "user_id is dropped everywhere");
    }

    // Deterministic order: oldest first.
    const created = (out.answers as Array<{ createdAt: string }>).map((r) => Date.parse(r.createdAt));
    assert.deepEqual(created, [...created].sort((x, y) => x - y));

    const json = JSON.stringify(out);
    for (const needle of [b, bEmail, bSeed.sessionId, bSeed.answerId, bSeed.providerAccountId, aSeed.providerAccountId]) {
      assert.equal(json.includes(needle), false, `leaked ${needle.slice(0, 8)}`);
    }
    for (const word of ["password", "scrypt", "token", "providerAccountId", "provider_account_id", "sessionVersion", "session_version", "rate", "bucket"]) {
      assert.equal(json.toLowerCase().includes(word.toLowerCase()), false, `contains "${word}"`);
    }
  });

  it("returns null for an unknown user, and an empty account exports empty sections", async () => {
    assert.equal(await exportAccount(randomUUID()), null);
    const empty = await t.user({ label: "empty" });
    const out = await exportAccount(empty);
    assert.ok(out);
    assert.deepEqual(
      [out.sessions, out.answers, out.feedback, out.mistakes, out.vocab, out.apiRequests, out.profile.signInMethods],
      [[], [], [], [], [], [], []],
    );
    assert.equal(out.profile.emailVerified, false);
  });
});

describe("getAccountSummary and getPasswordHash", { skip }, () => {
  it("are per user and never expose the hash", async () => {
    const withPw = await t.user({ label: "pw", verified: true, password: true });
    const without = await t.user({ label: "nopw" });
    await getDb().execute(sql`
      insert into accounts (user_id, provider, provider_account_id)
      values (${without}, 'github', ${`gh-${randomUUID()}`})
    `);
    await getDb().execute(sql`
      insert into accounts (user_id, provider, provider_account_id)
      values (${withPw}, 'credentials', ${withPw}),
             (${withPw}, 'google', ${`g-${randomUUID()}`})
    `);

    const a = await getAccountSummary(withPw);
    const b = await getAccountSummary(without);
    assert.ok(a && b);
    assert.equal(a.hasPassword, true);
    assert.equal(b.hasPassword, false);
    assert.equal(a.emailVerified, true);
    assert.equal(b.emailVerified, false);
    assert.equal(a.role, "user");
    assert.equal(a.noticeSeenAt, null);
    assert.ok(a.createdAt instanceof Date);
    assert.deepEqual(a.methods.map((m) => m.provider).sort(), ["credentials", "google"]);
    assert.deepEqual(b.methods.map((m) => m.provider), ["github"]);
    assert.equal(JSON.stringify(a).includes("scrypt"), false, "the hash is not in the summary");
    assert.equal(JSON.stringify(a).toLowerCase().includes("providerAccountId".toLowerCase()), false);

    assert.equal(await getPasswordHash(withPw), "scrypt$test");
    assert.equal(await getPasswordHash(without), null);
    assert.equal(await getPasswordHash(randomUUID()), null);
    assert.equal(await getAccountSummary(randomUUID()), null);
  });
});
