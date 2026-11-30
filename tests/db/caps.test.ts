/**
 * Stage 4 limits: the order of the counters, refunds on refusal, the admin
 * bypass, the global caps under concurrency, and the window-boundary refund.
 * Skips without DATABASE_URL; disposable branch only.
 *
 * The global counters are shared across the whole branch, so every test
 * injects its own random global key (consumeDailyAllowanceAt's test-only
 * override) and deletes the rows it made. The role is passed as a parameter,
 * so no test here needs an enabled admin in the users table (those live in
 * account-admin.test.ts, which owns every admin on the branch).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import {
  burstCap,
  consumeDailyAllowanceAt,
  dailyCap,
  globalDailyEvalCap,
  globalDailyRequestCap,
  userDailyEvalCap,
} from "../../lib/rate-limit";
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

const now = () => new Date();
const big = 100000;

describe("consumeDailyAllowance order and refunds", { skip }, () => {
  it("a non-admin at the per-user evaluation cap is refused as evaluations, and the day unit is refunded", async () => {
    const u = await t.user({ label: "evalcap" });
    const k = gkey();
    const o = { userEvalCap: 2, globalEvalCap: big, globalRequestCap: big, globalKey: k };

    for (let i = 0; i < 2; i++) {
      assert.equal((await consumeDailyAllowanceAt(now(), u, "evaluate", o)).allowed, true);
    }
    const third = await consumeDailyAllowanceAt(now(), u, "evaluate", o);
    assert.equal(third.allowed, false);
    if (third.allowed) return;
    assert.equal(third.limit, "evaluations");
    assert.equal(third.cap, 2);
    assert.equal(third.used, 2);
    assert.equal(third.message, "You've used today's 2 marked answers. The limit resets at midnight UTC.");

    const used = await usage(u);
    assert.equal(used.day, 2, "the refused call's day unit was given back");
    assert.equal(used.day_evaluate, 2);
    assert.equal(used.minute, 3, "a refusal still spends one burst unit");
    assert.equal(await globalUsed("global_evaluations", k), 2);
    assert.equal(await globalUsed("global_requests", k), 2);
  });

  it("questions do not count towards the per-user evaluation cap", async () => {
    const u = await t.user({ label: "q" });
    const o = { userEvalCap: 1, globalEvalCap: big, globalRequestCap: big, globalKey: gkey() };
    for (let i = 0; i < 4; i++) {
      assert.equal((await consumeDailyAllowanceAt(now(), u, "question", o)).allowed, true);
    }
    assert.equal((await usage(u)).day_evaluate, 0);
    assert.equal((await consumeDailyAllowanceAt(now(), u, "evaluate", o)).allowed, true);
  });

  it("an admin bypasses the evaluation and global caps, and leaves the global counters untouched", async () => {
    const u = await t.user({ label: "adm" });
    const k = gkey();
    const o = {
      role: "admin" as const,
      userEvalCap: 1,
      globalEvalCap: 1,
      globalRequestCap: 1,
      globalKey: k,
    };
    for (let i = 0; i < 3; i++) {
      assert.equal((await consumeDailyAllowanceAt(now(), u, "evaluate", o)).allowed, true);
    }
    const used = await usage(u);
    assert.equal(used.day, 3);
    assert.equal(used.day_evaluate, 0, "no evaluation counter for an admin");
    assert.equal(await globalUsed("global_evaluations", k), 0);
    assert.equal(await globalUsed("global_requests", k), 0);

    // A non-admin on the same global key is unaffected by the admin's calls.
    const other = await t.user({ label: "after-adm" });
    assert.equal(
      (await consumeDailyAllowanceAt(now(), other, "evaluate", { ...o, role: "user", userEvalCap: 5 })).allowed,
      true,
    );
  });

  it("an admin is still bound by the per-user daily cap", async () => {
    const u = await t.user({ label: "adm-day" });
    const prev = process.env.DAILY_REQUEST_CAP;
    process.env.DAILY_REQUEST_CAP = "2";
    try {
      const o = { role: "admin" as const, globalKey: gkey() };
      assert.equal((await consumeDailyAllowanceAt(now(), u, "question", o)).allowed, true);
      assert.equal((await consumeDailyAllowanceAt(now(), u, "question", o)).allowed, true);
      const r = await consumeDailyAllowanceAt(now(), u, "question", o);
      assert.equal(r.allowed, false);
      if (!r.allowed) assert.equal(r.limit, "daily");
    } finally {
      if (prev === undefined) delete process.env.DAILY_REQUEST_CAP;
      else process.env.DAILY_REQUEST_CAP = prev;
    }
  });

  it("the global request cap counts question, model_answer and evaluate for non-admins", async () => {
    const k = gkey();
    const o = { userEvalCap: big, globalEvalCap: big, globalRequestCap: 3, globalKey: k };
    const users = await Promise.all([1, 2, 3, 4].map((i) => t.user({ label: `g${i}` })));
    const routes = ["question", "model_answer", "evaluate", "evaluate"] as const;

    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push(await consumeDailyAllowanceAt(now(), users[i], routes[i], o));
    }
    assert.deepEqual(results.map((r) => r.allowed), [true, true, true, false]);
    const refused = results[3];
    assert.equal(refused.allowed, false);
    if (refused.allowed) return;
    assert.equal(refused.limit, "global");
    assert.equal(refused.message, "Today's shared limit has been reached. Please try again tomorrow.");

    assert.equal(await globalUsed("global_requests", k), 3);
    assert.equal(await globalUsed("global_evaluations", k), 1, "the refused evaluation's global evaluation unit was refunded");
    const u = await usage(users[3]);
    assert.deepEqual(u, { day: 0, day_evaluate: 0, minute: 1 }, "global refusal refunds all but the burst unit");
  });

  it("parallel evaluate calls at the last global evaluation slots: exactly K allowed, the refused are fully refunded", async () => {
    const K = 3;
    const N = 9;
    const k = gkey();
    const o = { userEvalCap: 10, globalEvalCap: K, globalRequestCap: big, globalKey: k };
    const users = await Promise.all(Array.from({ length: N }, (_, i) => t.user({ label: `p${i}` })));

    const results = await Promise.all(
      users.map((u) => consumeDailyAllowanceAt(now(), u, "evaluate", o)),
    );
    const allowed = results.map((r) => r.allowed);
    assert.equal(allowed.filter(Boolean).length, K);
    assert.equal(await globalUsed("global_evaluations", k), K);
    assert.equal(await globalUsed("global_requests", k), K);

    for (let i = 0; i < N; i++) {
      const u = await usage(users[i]);
      const expected = allowed[i] ? 1 : 0;
      assert.deepEqual(u, { day: expected, day_evaluate: expected, minute: 1 }, `user ${i}`);
      const r = results[i];
      if (!r.allowed) assert.equal(r.limit, "global");
    }
  });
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

describe("a refused request still spends a burst unit", { skip }, () => {
  // A fixed instant, so the calls cannot straddle a minute boundary.
  const at = new Date(Date.UTC(2020, 5, 15, 12, 30, 10));

  it("daily refusals spend minute units until the burst refusal takes over", async () => {
    const u = await t.user({ label: "dailyburst" });
    await withEnv({ DAILY_REQUEST_CAP: "1", BURST_REQUEST_CAP: "3" }, async () => {
      const o = { role: "admin" as const, globalKey: gkey() };
      const r = [];
      for (let i = 0; i < 5; i++) r.push(await consumeDailyAllowanceAt(at, u, "question", o));
      assert.deepEqual(r.map((x) => (x.allowed ? "ok" : x.limit)), ["ok", "daily", "daily", "burst", "burst"]);
      const used = await usage(u);
      assert.equal(used.day, 1);
      assert.equal(used.minute, 3, "the minute counter stops at the burst cap");
    });
  });

  it("evaluation refusals spend minute units, refund the day unit, then answer burst", async () => {
    const u = await t.user({ label: "evalburst" });
    await withEnv({ BURST_REQUEST_CAP: "3" }, async () => {
      const o = { userEvalCap: 1, globalEvalCap: big, globalRequestCap: big, globalKey: gkey() };
      const r = [];
      for (let i = 0; i < 4; i++) r.push(await consumeDailyAllowanceAt(at, u, "evaluate", o));
      assert.deepEqual(r.map((x) => (x.allowed ? "ok" : x.limit)), ["ok", "evaluations", "evaluations", "burst"]);
      const used = await usage(u);
      assert.equal(used.day, 1, "refused calls' day units were given back");
      assert.equal(used.day_evaluate, 1);
      assert.equal(used.minute, 3);
    });
  });

  it("a global refusal keeps its minute unit and refunds the rest", async () => {
    const u = await t.user({ label: "globburst" });
    const k = gkey();
    const o = { userEvalCap: big, globalEvalCap: big, globalRequestCap: 1, globalKey: k };
    const first = await consumeDailyAllowanceAt(at, u, "question", o);
    const second = await consumeDailyAllowanceAt(at, u, "question", o);
    assert.equal(first.allowed, true);
    assert.equal(second.allowed === false && second.limit, "global");
    const used = await usage(u);
    assert.equal(used.day, 1);
    assert.equal(used.minute, 2);
    assert.equal(await globalUsed("global_requests", k), 1);
  });
});

describe("a database error midway gives every unit back", { skip }, () => {
  it("rolls back day, evaluation and minute units, then rethrows the original error", async () => {
    const u = await t.user({ label: "dberr" });
    // An empty global key makes consumeLimitAt throw after the three per-user
    // units are taken: a clean mid-sequence failure without mocking the driver.
    await assert.rejects(
      consumeDailyAllowanceAt(now(), u, "evaluate", {
        userEvalCap: 5, globalEvalCap: big, globalRequestCap: big, globalKey: "",
      }),
      /keyHash must be a non-empty string/,
    );
    assert.deepEqual(await usage(u), { day: 0, day_evaluate: 0, minute: 0 });
  });
});

describe("caps that can close", { skip }, () => {
  it("0 is accepted for the three new caps; garbage and negatives fall back; the old two keep positive-only", async () => {
    await withEnv(
      { USER_DAILY_EVAL_CAP: "0", GLOBAL_DAILY_EVAL_CAP: "0", GLOBAL_DAILY_REQUEST_CAP: "0", DAILY_REQUEST_CAP: "0", BURST_REQUEST_CAP: "0" },
      async () => {
        assert.equal(userDailyEvalCap(), 0);
        assert.equal(globalDailyEvalCap(), 0);
        assert.equal(globalDailyRequestCap(), 0);
        assert.equal(dailyCap(), 40, "0 is not valid for the daily cap");
        assert.equal(burstCap(), 6, "0 is not valid for the burst cap");
      },
    );
    for (const bad of ["-1", "abc", "", "1.5", "2x"]) {
      await withEnv(
        { USER_DAILY_EVAL_CAP: bad, GLOBAL_DAILY_EVAL_CAP: bad, GLOBAL_DAILY_REQUEST_CAP: bad },
        async () => {
          assert.equal(userDailyEvalCap(), 10, bad);
          assert.equal(globalDailyEvalCap(), 60, bad);
          assert.equal(globalDailyRequestCap(), 150, bad);
        },
      );
    }
  });

  it("a user evaluation cap of 0 refuses every non-admin evaluation as evaluations, with used 0", async () => {
    const u = await t.user({ label: "zero-eval" });
    const k = gkey();
    const o = { userEvalCap: 0, globalEvalCap: big, globalRequestCap: big, globalKey: k };
    const r = await consumeDailyAllowanceAt(now(), u, "evaluate", o);
    assert.equal(r.allowed, false);
    if (r.allowed) return;
    assert.equal(r.limit, "evaluations");
    assert.equal(r.cap, 0);
    assert.equal(r.used, 0);
    assert.equal(r.message, "You've used today's 0 marked answers. The limit resets at midnight UTC.");
    const used = await usage(u);
    assert.equal(used.day, 0, "day unit refunded");
    assert.equal(used.day_evaluate, 0);
    assert.equal((await consumeDailyAllowanceAt(now(), u, "question", o)).allowed, true, "questions are not evaluations");
  });

  it("a global evaluation cap of 0 refuses evaluations as global; questions still pass", async () => {
    const u = await t.user({ label: "zero-geval" });
    const k = gkey();
    const o = { userEvalCap: big, globalEvalCap: 0, globalRequestCap: big, globalKey: k };
    const r = await consumeDailyAllowanceAt(now(), u, "evaluate", o);
    assert.equal(r.allowed === false && r.limit, "global");
    assert.equal(await globalUsed("global_evaluations", k), 0);
    assert.equal(await globalUsed("global_requests", k), 0);
    assert.equal((await consumeDailyAllowanceAt(now(), u, "question", o)).allowed, true);
  });

  it("a global request cap of 0 refuses every non-admin request but not an admin's", async () => {
    const u = await t.user({ label: "zero-greq" });
    const k = gkey();
    const o = { userEvalCap: big, globalEvalCap: big, globalRequestCap: 0, globalKey: k };
    const r = await consumeDailyAllowanceAt(now(), u, "evaluate", o);
    assert.equal(r.allowed === false && r.limit, "global");
    assert.equal(r.allowed === false && r.used, 0);
    assert.equal(await globalUsed("global_evaluations", k), 0, "the evaluation unit was refunded");
    assert.equal(
      (await consumeDailyAllowanceAt(now(), u, "question", { ...o, role: "admin" })).allowed,
      true,
    );
  });
});

describe("window boundary", { skip }, () => {
  it("a refusal computed for window W refunds W, not W+1", async () => {
    const u = await t.user({ label: "edge" });
    const k = gkey();
    // One millisecond before midnight UTC, on a day well in the past.
    const lastMs = new Date(Date.UTC(2020, 5, 15, 23, 59, 59, 999));
    const o = { userEvalCap: 1, globalEvalCap: big, globalRequestCap: big, globalKey: k };

    assert.equal((await consumeDailyAllowanceAt(lastMs, u, "evaluate", o)).allowed, true);
    const refused = await consumeDailyAllowanceAt(lastMs, u, "evaluate", o);
    assert.equal(refused.allowed, false);

    const rows = await getDb().execute(sql`
      select kind::text as kind, bucket_start, used from rate_buckets
      where user_id = ${u} and kind in ('day', 'day_evaluate')
    `);
    const list = rows.rows as Array<{ kind: string; bucket_start: string | Date; used: number }>;
    assert.equal(list.length, 2, "no row was created for the next day");
    for (const r of list) {
      assert.equal(new Date(r.bucket_start).toISOString(), "2020-06-15T00:00:00.000Z");
      assert.equal(r.used, 1, `${r.kind} holds only the first call's unit`);
    }

    // One millisecond later is window W+1: a fresh allowance.
    const next = new Date(lastMs.getTime() + 1);
    assert.equal((await consumeDailyAllowanceAt(next, u, "evaluate", o)).allowed, true);
    const after = await getDb().execute(sql`
      select count(*)::int n from rate_buckets where user_id = ${u} and kind = 'day'
    `);
    assert.equal((after.rows[0] as { n: number }).n, 2);
  });

  it("the global counters use the same aligned window", async () => {
    const u = await t.user({ label: "gwin" });
    const k = gkey();
    const at = new Date(Date.now() - 3600_000);
    const expectedStart = new Date(Math.floor(at.getTime() / 86400_000) * 86400_000).toISOString();
    await consumeDailyAllowanceAt(at, u, "evaluate", {
      userEvalCap: big, globalEvalCap: big, globalRequestCap: big, globalKey: k,
    });
    const r = await getDb().execute(sql`
      select window_start from limit_buckets where scope = 'global_evaluations' and key_hash = ${k}
    `);
    assert.equal(r.rows.length, 1);
    assert.equal(new Date((r.rows[0] as { window_start: string }).window_start).toISOString(), expectedStart);
  });
});
