/**
 * consumeLimit: exact cap under concurrency, isolation by key and scope,
 * self-pruning, and input validation. Skips without DATABASE_URL; use a
 * disposable branch only. Cleans up only its own random keys.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { LIMITS, consumeLimit } from "../../lib/rate-limit";
import { skip } from "./helpers";

const keys: string[] = [];
const key = () => {
  const k = `test-${randomUUID()}`;
  keys.push(k);
  return k;
};

after(async () => {
  if (skip || keys.length === 0) return;
  for (const k of keys) {
    await getDb().execute(sql`delete from limit_buckets where key_hash = ${k}`);
  }
});

describe("consumeLimit", { skip }, () => {
  it("allows exactly cap under 25 parallel calls at cap 10", async () => {
    const k = key();
    const results = await Promise.all(
      Array.from({ length: 25 }, () => consumeLimit("login_ip", k, 10)),
    );
    assert.equal(results.filter(Boolean).length, 10);
    assert.equal(results.filter((r) => !r).length, 15);
  });

  it("keys and scopes do not interfere", async () => {
    const a = key();
    const b = key();
    assert.equal(await consumeLimit("login_ip", a, 1), true);
    assert.equal(await consumeLimit("login_ip", a, 1), false);
    assert.equal(await consumeLimit("login_ip", b, 1), true, "another key");
    assert.equal(await consumeLimit("reset_ip", a, 1), true, "another scope");
    assert.equal(await consumeLimit("reset_ip", a, 1), false);
  });

  it("prunes only this scope's rows older than two windows", async () => {
    const k = key();
    const db = getDb();
    const w = LIMITS.login_ip.windowSeconds;
    // Old row in the scope being consumed, old row in another scope, and a
    // row one window old (inside the two-window grace) in the same scope.
    await db.execute(sql`
      insert into limit_buckets (scope, key_hash, window_start, used) values
        ('login_ip', ${k}, now() - make_interval(secs => ${5 * w}::double precision), 3),
        ('reset_ip', ${k}, now() - make_interval(secs => ${5 * LIMITS.reset_ip.windowSeconds}::double precision), 3),
        ('token_ip', ${k}, now() - make_interval(secs => ${w}::double precision), 3)
    `);
    await consumeLimit("login_ip", key(), 5);
    const count = async (scope: string) =>
      (
        await db.execute(
          sql`select 1 from limit_buckets where scope = ${scope} and key_hash = ${k}`,
        )
      ).rows.length;
    assert.equal(await count("login_ip"), 0, "old row in the scope is gone");
    assert.equal(await count("reset_ip"), 1, "another scope is untouched");
    assert.equal(await count("token_ip"), 1, "other scope, recent row, untouched");
    // And a recent row of the consumed scope survives.
    const recent = key();
    await consumeLimit("login_ip", recent, 5);
    await consumeLimit("login_ip", key(), 5);
    assert.equal(
      (await db.execute(sql`select 1 from limit_buckets where scope='login_ip' and key_hash=${recent}`)).rows.length,
      1,
    );
  });

  it("throws on bad input", async () => {
    await assert.rejects(() => consumeLimit("login_ip", "", 1));
    await assert.rejects(() => consumeLimit("login_ip", "x", 0));
    await assert.rejects(() => consumeLimit("login_ip", "x", 1.5));
    await assert.rejects(() => consumeLimit("login_ip", "x", Number.NaN));
    await assert.rejects(() =>
      consumeLimit("nope" as unknown as "login_ip", "x", 1),
    );
  });
});
