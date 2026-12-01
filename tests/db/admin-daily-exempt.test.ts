/**
 * Admins skip the per-user DAILY request cap, and only that (1 Dec 2026).
 *
 *  - an admin passes with their daily counter already at the cap, and the
 *    counter is not touched;
 *  - a normal user at the cap is still refused, atomically, including the
 *    parallel race for the last slot;
 *  - an admin is still refused by the burst cap;
 *  - a role that is not exactly "admin" gets no exemption;
 *  - admin traffic leaves other users' counters and the global counters alone.
 *
 * Skips without DATABASE_URL; disposable branch only. Every test injects its
 * own global key (consumeDailyAllowanceAt's test-only override) and the role
 * is a parameter, so no admin row is created (account-admin.test.ts owns
 * those). Calls use one fixed instant, mid-minute an hour ago, so a run cannot
 * straddle a minute boundary and the global rows are too recent to be pruned.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { consumeDailyAllowanceAt, type CapResult } from "../../lib/rate-limit";
import { createTracker, skip } from "./helpers";

const t = createTracker();
const gkeys: string[] = [];
const gkey = () => {
  const k = `test-${randomUUID()}`;
  gkeys.push(k);
  return k;
};

after(async () => {
  if (skip) return;
  await t.cleanup();
  for (const k of gkeys) {
    await getDb().execute(sql`delete from limit_buckets where key_hash = ${k}`);
  }
});

const big = 100000;
const at = new Date(Math.floor((Date.now() - 3600_000) / 60_000) * 60_000 + 30_000);
const dayStart = new Date(Math.floor(at.getTime() / 86_400_000) * 86_400_000);

/** The non-admin options with the global caps out of the way. */
const asUser = (key: string) => ({
  role: "user" as const,
  globalKey: key,
  userEvalCap: big,
  globalEvalCap: big,
  globalRequestCap: big,
});

async function withEnv(vars: Record<string, string>, fn: () => Promise<void>) {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    process.env[k] = vars[k];
  }
  try {
    await fn();
  } finally {
    for (const k of Object.keys(vars)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

/** used per rate_buckets kind for one user, summed over windows. */
async function usage(userId: string) {
  const r = await getDb().execute(sql`
    select kind::text as kind, sum(used)::int as used
    from rate_buckets where user_id = ${userId} group by kind
  `);
  const out: Record<string, number> = { day: 0, day_evaluate: 0, minute: 0 };
  for (const row of r.rows as Array<{ kind: string; used: number }>) {
    out[row.kind] = row.used;
  }
  return out;
}

async function globalUsed(scope: string, key: string): Promise<number> {
  const r = await getDb().execute(sql`
    select coalesce(sum(used), 0)::int as n from limit_buckets
    where scope = ${scope} and key_hash = ${key}
  `);
  return Number((r.rows[0] as { n: number }).n);
}

async function auditCount(userId: string): Promise<number> {
  const r = await getDb().execute(sql`
    select count(*)::int as n from api_requests where user_id = ${userId}
  `);
  return Number((r.rows[0] as { n: number }).n);
}

/** Puts a user's daily counter for `at`'s day straight to `used`. */
async function fillDay(userId: string, used: number) {
  await getDb().execute(sql`
    insert into rate_buckets (user_id, kind, bucket_start, used)
    values (${userId}, 'day', ${dayStart.toISOString()}::timestamptz, ${used})
    on conflict (user_id, kind, bucket_start) do update set used = excluded.used
  `);
}

const outcome = (r: CapResult) => (r.allowed ? "ok" : r.limit);

describe("admin: the daily cap is skipped", { skip }, () => {
  it("an admin passes with the daily counter already at the cap, and the counter is untouched", async () => {
    await withEnv({ DAILY_REQUEST_CAP: "3", BURST_REQUEST_CAP: "1000" }, async () => {
      const k = gkey();

      // Control: the same fixture refuses a normal user, so the counter really is full.
      const user = await t.user({ label: "full-user" });
      await fillDay(user, 3);
      assert.equal(outcome(await consumeDailyAllowanceAt(at, user, "question", asUser(k))), "daily");

      const admin = await t.user({ label: "full-admin" });
      await fillDay(admin, 3);
      for (const route of ["question", "evaluate", "model_answer"] as const) {
        const r = await consumeDailyAllowanceAt(at, admin, route, { role: "admin", globalKey: k });
        assert.equal(r.allowed, true, `${route}: admin refused at the daily cap`);
        assert.equal(r.allowed && r.dailyCapSkipped, true, `${route}: missing the dailyCapSkipped marker`);
        assert.equal("used" in r, false, "an admin's result carries no used/cap figures");
      }
      const used = await usage(admin);
      assert.equal(used.day, 3, "the admin's daily counter was neither incremented nor refunded");
      assert.equal(used.minute, 3, "each admin call still spent a burst unit");
      assert.equal(await auditCount(admin), 3, "admin calls are still in the audit log");
    });
  });

  it("a normal user's allowed result has used/cap and no skip marker", async () => {
    await withEnv({ DAILY_REQUEST_CAP: "3", BURST_REQUEST_CAP: "1000" }, async () => {
      const user = await t.user({ label: "plain" });
      const r = await consumeDailyAllowanceAt(at, user, "question", asUser(gkey()));
      assert.equal(r.allowed, true);
      if (!r.allowed) return;
      assert.equal(r.dailyCapSkipped, false);
      if (r.dailyCapSkipped) return;
      assert.equal(r.used, 1);
      assert.equal(r.cap, 3);
    });
  });
});

describe("normal user: still refused at the daily cap", { skip }, () => {
  it("is refused at the cap, and 20 parallel requests for the LAST slot get exactly one", async () => {
    await withEnv({ DAILY_REQUEST_CAP: "5", BURST_REQUEST_CAP: "1000" }, async () => {
      const k = gkey();
      const user = await t.user({ label: "last-slot" });
      await fillDay(user, 4);

      const results = await Promise.all(
        Array.from({ length: 20 }, () => consumeDailyAllowanceAt(at, user, "question", asUser(k))),
      );
      const granted = results.filter((r) => r.allowed);
      assert.equal(granted.length, 1, `exactly one request may take the last slot, got ${granted.length}`);
      const [win] = granted;
      assert.ok(win.allowed && !win.dailyCapSkipped);
      if (win.allowed && !win.dailyCapSkipped) {
        assert.equal(win.used, 5);
        assert.equal(win.cap, 5);
      }
      for (const r of results.filter((x) => !x.allowed)) {
        assert.equal(outcome(r), "daily");
      }
      assert.equal((await usage(user)).day, 5, "the stored counter matches the grants");

      // And after the race the cap still holds for a single request.
      assert.equal(outcome(await consumeDailyAllowanceAt(at, user, "question", asUser(k))), "daily");
    });
  });
});

describe("admin: the burst cap is never skipped", { skip }, () => {
  it("an admin is refused by the burst cap, and the refusal spends nothing", async () => {
    await withEnv({ DAILY_REQUEST_CAP: "1", BURST_REQUEST_CAP: "3" }, async () => {
      const admin = await t.user({ label: "burst-admin" });
      const o = { role: "admin" as const, globalKey: gkey() };
      const r: CapResult[] = [];
      for (let i = 0; i < 5; i++) r.push(await consumeDailyAllowanceAt(at, admin, "question", o));
      assert.deepEqual(r.map(outcome), ["ok", "ok", "ok", "burst", "burst"]);
      const used = await usage(admin);
      assert.equal(used.minute, 3, "the minute counter stops at the burst cap");
      assert.equal(used.day, 0, "an admin never gets a daily row");
      assert.equal(await auditCount(admin), 3, "refused calls are not audited as spent");
    });
  });

  it("an admin is refused by the burst cap on the evaluate route too", async () => {
    await withEnv({ BURST_REQUEST_CAP: "2" }, async () => {
      const admin = await t.user({ label: "burst-admin-eval" });
      const o = { role: "admin" as const, globalKey: gkey() };
      const r: CapResult[] = [];
      for (let i = 0; i < 3; i++) r.push(await consumeDailyAllowanceAt(at, admin, "evaluate", o));
      assert.deepEqual(r.map(outcome), ["ok", "ok", "burst"]);
    });
  });
});

describe("only the exact role \"admin\" is exempt", { skip }, () => {
  const lookalikes: unknown[] = ["Admin", "ADMIN", " admin", "admin ", "administrator", "", "user", undefined, null, true];

  for (const role of lookalikes) {
    it(`role ${JSON.stringify(role) ?? "undefined"} is refused at the daily cap`, async () => {
      await withEnv({ DAILY_REQUEST_CAP: "1", BURST_REQUEST_CAP: "1000" }, async () => {
        const u = await t.user({ label: "lookalike" });
        await fillDay(u, 1);
        const r = await consumeDailyAllowanceAt(at, u, "question", {
          ...asUser(gkey()),
          role: role as never,
        });
        assert.equal(outcome(r), "daily");
        assert.equal((await usage(u)).day, 1);
      });
    });
  }
});

describe("admin traffic leaves other counters alone", { skip }, () => {
  it("another user's counters, the global counters and the admin's own day counters are unchanged", async () => {
    await withEnv({ DAILY_REQUEST_CAP: "40", BURST_REQUEST_CAP: "1000" }, async () => {
      const k = gkey();
      const other = await t.user({ label: "bystander" });
      assert.equal(outcome(await consumeDailyAllowanceAt(at, other, "evaluate", asUser(k))), "ok");

      const before = {
        other: await usage(other),
        audit: await auditCount(other),
        gEval: await globalUsed("global_evaluations", k),
        gReq: await globalUsed("global_requests", k),
      };
      assert.equal(before.gEval, 1, "fixture: the bystander's evaluation is counted globally");
      assert.equal(before.gReq, 1);

      const admin = await t.user({ label: "busy-admin" });
      const o = { ...asUser(k), role: "admin" as const };
      for (const route of ["evaluate", "evaluate", "evaluate", "question", "model_answer"] as const) {
        assert.equal(outcome(await consumeDailyAllowanceAt(at, admin, route, o)), "ok");
      }

      assert.deepEqual(await usage(other), before.other, "the bystander's rate_buckets changed");
      assert.equal(await auditCount(other), before.audit);
      assert.equal(await globalUsed("global_evaluations", k), before.gEval, "admin counted against global evaluations");
      assert.equal(await globalUsed("global_requests", k), before.gReq, "admin counted against global requests");

      const mine = await usage(admin);
      assert.equal(mine.day, 0);
      assert.equal(mine.day_evaluate, 0);
      assert.equal(mine.minute, 5);
    });
  });
});
