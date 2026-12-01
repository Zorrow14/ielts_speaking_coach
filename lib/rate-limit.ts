/**
 * Quota protection: a daily cap and a short burst limit, both counted in the
 * database so they survive restarts and hold across serverless instances.
 *
 * The daily cap is the one that protects real money, so it is exact under
 * concurrency. Phase 2 counted rows with a SELECT and then inserted, which two
 * parallel requests could both pass; this version increments a counter row
 * with one statement:
 *
 *   insert ... on conflict (pk) do update set used = used + 1 where used < cap
 *
 * On conflict Postgres takes a row lock, then re-evaluates the WHERE against
 * the locked, current row. A request over the cap therefore gets no row back,
 * and no two requests can both see "one slot left". The single-statement form
 * matters because the neon-http driver has no interactive transactions.
 *
 * Windows: the daily cap resets at midnight UTC, mirroring the provider's own
 * quota reset rather than the learner's calendar - deliberately NOT
 * APP_TIME_ZONE, which is for progress and streaks.
 */
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "./db";
import { apiRequests, rateBuckets } from "./db/schema";

const DEFAULT_DAILY_CAP = 40;
const DEFAULT_BURST_CAP = 6;
const DEFAULT_USER_EVAL_CAP = 10;
const DEFAULT_GLOBAL_EVAL_CAP = 60;
const DEFAULT_GLOBAL_REQUEST_CAP = 150;

export type QuotaRoute = "question" | "evaluate" | "model_answer";

export function dailyCap(): number {
  return positiveInt(process.env.DAILY_REQUEST_CAP, DEFAULT_DAILY_CAP);
}

/**
 * Requests allowed in any one clock minute. Six is comfortably above normal
 * use - a Part 1 session is eight requests spread over several minutes - and
 * low enough that a runaway loop or a stuck retry cannot burn the day's
 * allowance in seconds.
 */
export function burstCap(): number {
  return positiveInt(process.env.BURST_REQUEST_CAP, DEFAULT_BURST_CAP);
}

/**
 * Per-user evaluations a day, non-admin (USER_DAILY_EVAL_CAP). 0 is valid and
 * closes the limit: no non-admin evaluations. Garbage or negative falls back
 * to the default.
 */
export function userDailyEvalCap(): number {
  return nonNegativeInt(process.env.USER_DAILY_EVAL_CAP, DEFAULT_USER_EVAL_CAP);
}

/** Evaluations a day across all non-admin users (GLOBAL_DAILY_EVAL_CAP). 0 closes it. */
export function globalDailyEvalCap(): number {
  return nonNegativeInt(process.env.GLOBAL_DAILY_EVAL_CAP, DEFAULT_GLOBAL_EVAL_CAP);
}

/** Gemini requests a day across all non-admin users (GLOBAL_DAILY_REQUEST_CAP). 0 closes it. */
export function globalDailyRequestCap(): number {
  return nonNegativeInt(
    process.env.GLOBAL_DAILY_REQUEST_CAP,
    DEFAULT_GLOBAL_REQUEST_CAP,
  );
}

function nonNegativeInt(raw: string | undefined, fallback: number): number {
  const v = raw?.trim();
  if (!v || !/^\d+$/.test(v)) return fallback;
  const parsed = Number.parseInt(v, 10);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export type CapLimit = "daily" | "evaluations" | "burst" | "global";

export type CapResult =
  | { allowed: true; dailyCapSkipped: false; used: number; cap: number }
  /**
   * An admin: the per-user daily counter was neither read nor incremented,
   * so there is no "used of cap" to report. The burst cap still applied.
   */
  | { allowed: true; dailyCapSkipped: true }
  | {
      allowed: false;
      used: number;
      cap: number;
      message: string;
      /** Which limit refused it, for the response status and the log. */
      limit: CapLimit;
    };

/**
 * What the three Gemini routes send the browser as `usage`. An admin gets the
 * marker instead of numbers, so the UI says "no daily limit (admin)" rather
 * than a count against a cap that does not apply to them.
 */
export type ClientUsage = { used: number; cap: number } | { dailyCapSkipped: true };

export function clientUsage(
  allowance: Extract<CapResult, { allowed: true }>,
): ClientUsage {
  return allowance.dailyCapSkipped
    ? { dailyCapSkipped: true }
    : { used: allowance.used, cap: allowance.cap };
}

type RateKind = "day" | "minute" | "day_evaluate";

/**
 * Window starts are computed in JS from ONE Date per call and passed to SQL as
 * literals. Every consume and refund in the call uses the same literals, so a
 * refusal that straddles midnight (or a minute boundary) refunds the bucket it
 * took from, never the next one. The alignment is the arithmetic consumeLimit
 * does in SQL (floor(epoch / window) * window), which is UTC midnight for a
 * day. Trade-off: the app server's clock picks the window, not the database's;
 * a second or two of skew only matters at a boundary, and the consume and
 * refund still agree with each other.
 */
function alignedStart(now: Date, windowSeconds: number): Date {
  const ms = windowSeconds * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

function startFor(kind: RateKind, now: Date): Date {
  return alignedStart(now, kind === "minute" ? 60 : 86400);
}

function lit(d: Date) {
  return sql`${d.toISOString()}::timestamptz`;
}

/**
 * Increments one counter if it is below its cap. Returns the new value, or
 * null when the cap is already reached.
 */
async function consume(
  userId: string,
  kind: RateKind,
  bucketStart: Date,
  cap: number,
): Promise<number | null> {
  const db = getDb();
  const result = await db.execute(sql`
    insert into rate_buckets (user_id, kind, bucket_start, used)
    values (${userId}, ${kind}, ${lit(bucketStart)}, 1)
    on conflict (user_id, kind, bucket_start) do update
      set used = rate_buckets.used + 1
      where rate_buckets.used < ${cap}
    returning used
  `);

  const row = result.rows[0] as { used?: unknown } | undefined;
  if (!row) return null;
  const used = Number(row.used);
  return Number.isFinite(used) ? used : null;
}

/** Gives a consumed unit back, used when a later check refuses the request. */
async function refund(
  userId: string,
  kind: RateKind,
  bucketStart: Date,
): Promise<void> {
  const db = getDb();
  await db.execute(sql`
    update rate_buckets
       set used = greatest(used - 1, 0)
     where user_id = ${userId}
       and kind = ${kind}
       and bucket_start = ${lit(bucketStart)}
  `);
}

async function currentUsage(
  userId: string,
  kind: RateKind,
  bucketStart: Date,
): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ used: rateBuckets.used })
    .from(rateBuckets)
    .where(
      and(
        eq(rateBuckets.userId, userId),
        eq(rateBuckets.kind, kind),
        eq(rateBuckets.bucketStart, sql`${lit(bucketStart)}`),
      ),
    )
    .limit(1);
  return row?.used ?? 0;
}

/**
 * Test-only overrides, reachable through consumeDailyAllowanceAt and not
 * through the public function. `globalKey` isolates the shared global
 * counters; the caps stand in for the environment.
 */
export type CapOverrides = {
  globalKey?: string;
  userEvalCap?: number;
  globalEvalCap?: number;
  globalRequestCap?: number;
};

const GLOBAL_KEY = "all";

/**
 * Claims one unit of quota for a Gemini-backed request.
 *
 * Order: per-user day (non-admin), per-user evaluations (non-admin, evaluate
 * only), burst, global evaluations (non-admin, evaluate only), global requests
 * (non-admin).
 *
 * Admins (role exactly "admin") touch ONLY the burst counter: no per-user day,
 * no evaluations, no global counters, so their traffic can neither be refused
 * by those limits nor use up the shared global allowance. The burst cap is
 * never skipped for anyone. The result carries `dailyCapSkipped: true`. The
 * role must come from the database-refreshed session (requireUser), never
 * from the request; a disabled admin is refused before this is reached.
 *
 * A refused request still spends one burst (minute) unit, so a client sitting
 * at a cap cannot loop for free: any client, allowed or refused, gets at most
 * BURST_REQUEST_CAP requests a minute through the counters. Concretely:
 *  - a daily or evaluations refusal refunds the non-minute units it took, then
 *    spends one minute unit; if the minute is already full the answer is the
 *    burst refusal instead;
 *  - a burst refusal spends nothing (the minute was already full);
 *  - a global refusal refunds the day, evaluation and global units but keeps
 *    the minute unit.
 * If the database throws midway, every unit taken in this call, minute
 * included, is given back on a best-effort basis and the original error is
 * rethrown.
 *
 * Counted BEFORE the Gemini call on purpose: a failed call still spends the
 * provider's quota, so it should still spend ours.
 */
export async function consumeDailyAllowance(
  userId: string,
  route: QuotaRoute,
  opts: { role?: "user" | "admin" } = {},
): Promise<CapResult> {
  return consumeDailyAllowanceAt(new Date(), userId, route, {
    role: opts.role,
  });
}

/** As consumeDailyAllowance, with the clock and caps injected (tests). */
export async function consumeDailyAllowanceAt(
  now: Date,
  userId: string,
  route: QuotaRoute,
  opts: { role?: "user" | "admin" } & CapOverrides = {},
): Promise<CapResult> {
  const admin = opts.role === "admin";
  const daily = dailyCap();
  const burst = burstCap();
  const evalCap = opts.userEvalCap ?? userDailyEvalCap();
  const gEvalCap = opts.globalEvalCap ?? globalDailyEvalCap();
  const gReqCap = opts.globalRequestCap ?? globalDailyRequestCap();
  const gKey = opts.globalKey ?? GLOBAL_KEY;
  const countsEval = !admin && route === "evaluate";

  const dayStart = startFor("day", now);
  const minuteStart = startFor("minute", now);
  // Each scope's window start comes from its own window length.
  const gEvalStart = alignedStart(now, LIMITS.global_evaluations.windowSeconds);
  const gReqStart = alignedStart(now, LIMITS.global_requests.windowSeconds);

  // Units taken so far, undone newest first. Each entry is removed before it
  // runs, so nothing is ever refunded twice.
  const undo: Array<{ minute: boolean; fn: () => Promise<void> }> = [];
  const rollBack = async (includeMinute: boolean, swallow: boolean) => {
    while (undo.length > 0) {
      const entry = undo.pop()!;
      if (entry.minute && !includeMinute) continue;
      if (swallow) {
        try {
          await entry.fn();
        } catch {
          // best effort
        }
      } else {
        await entry.fn();
      }
    }
  };

  const burstRefusal = (used: number): CapResult => ({
    allowed: false,
    used,
    cap: daily,
    limit: "burst",
    message: `That is more than ${burst} requests in a minute. Wait a moment and try again - this guard exists so a stuck retry cannot burn the day's allowance.`,
  });

  // A daily or evaluations refusal: give back the non-minute units, spend one
  // minute unit, and answer burst instead if the minute was already full.
  const refuseSpendingBurst = async (
    refusal: Extract<CapResult, { allowed: false }>,
    burstUsed: number,
  ): Promise<CapResult> => {
    await rollBack(false, false);
    const m = await consume(userId, "minute", minuteStart, burst);
    return m === null ? burstRefusal(burstUsed) : refusal;
  };

  try {
    // An admin's daily counter is never touched: 0 stands in for "used before
    // this request" in a burst refusal, and nothing is pushed to undo.
    let dayUsed = 1;
    if (!admin) {
      const claimed = await consume(userId, "day", dayStart, daily);
      if (claimed === null) {
        const used = await currentUsage(userId, "day", dayStart);
        return await refuseSpendingBurst(
          {
            allowed: false,
            used,
            cap: daily,
            limit: "daily",
            message: `You have used today's ${daily} practice requests. The allowance resets at midnight UTC.`,
          },
          used,
        );
      }
      dayUsed = claimed;
      undo.push({ minute: false, fn: () => refund(userId, "day", dayStart) });
    }

    if (countsEval) {
      // A cap of 0 closes the limit; a counter insert would otherwise admit
      // the first request, so it is refused without touching the counter.
      const evalUsed =
        evalCap === 0
          ? null
          : await consume(userId, "day_evaluate", dayStart, evalCap);
      if (evalUsed === null) {
        return await refuseSpendingBurst(
          {
            allowed: false,
            used: await currentUsage(userId, "day_evaluate", dayStart),
            cap: evalCap,
            limit: "evaluations",
            message: `You've used today's ${evalCap} marked answers. The limit resets at midnight UTC.`,
          },
          dayUsed - 1,
        );
      }
      undo.push({
        minute: false,
        fn: () => refund(userId, "day_evaluate", dayStart),
      });
    }

    const minuteUsed = await consume(userId, "minute", minuteStart, burst);
    if (minuteUsed === null) {
      // Hand the earlier units back: the request never happened.
      await rollBack(false, false);
      return burstRefusal(dayUsed - 1);
    }
    undo.push({
      minute: true,
      fn: () => refund(userId, "minute", minuteStart),
    });

    // The global refusal reports the user's own figures, so it never leaks the
    // shared total. The minute unit is kept: a refusal costs a burst unit.
    const globalRefusal = async (): Promise<CapResult> => {
      await rollBack(false, false);
      return {
        allowed: false,
        used: dayUsed - 1,
        cap: daily,
        limit: "global",
        message:
          "Today's shared limit has been reached. Please try again tomorrow.",
      };
    };

    if (countsEval) {
      const ok =
        gEvalCap === 0
          ? false
          : await consumeLimitAt("global_evaluations", gKey, gEvalCap, gEvalStart);
      if (!ok) return await globalRefusal();
      undo.push({
        minute: false,
        fn: () => refundLimit("global_evaluations", gKey, gEvalStart),
      });
    }

    if (!admin) {
      const ok =
        gReqCap === 0
          ? false
          : await consumeLimitAt("global_requests", gKey, gReqCap, gReqStart);
      if (!ok) return await globalRefusal();
      undo.push({
        minute: false,
        fn: () => refundLimit("global_requests", gKey, gReqStart),
      });
    }

    // Audit trail of which route spent what. Not used for enforcement.
    await getDb().insert(apiRequests).values({ userId, route });

    return admin
      ? { allowed: true, dailyCapSkipped: true }
      : { allowed: true, dailyCapSkipped: false, used: dayUsed, cap: daily };
  } catch (error) {
    await rollBack(true, true);
    throw error;
  }
}

/** Today's usage without consuming anything, for display. */
export async function usageToday(
  userId: string,
): Promise<{ used: number; cap: number }> {
  return {
    used: await currentUsage(userId, "day", startFor("day", new Date())),
    cap: dailyCap(),
  };
}

// ---------------------------------------------------------------------------
// Non-user limits (MULTI_USER.md section 5): global and pre-sign-in counters
// kept in `limit_buckets`, which holds only keyed hashes and counts.
// ---------------------------------------------------------------------------

export type LimitScope =
  | "global_evaluations"
  | "global_requests"
  | "login_pair"
  | "login_account"
  | "login_ip"
  | "signup_ip"
  | "reset_ip"
  | "token_ip"
  | "email_send"
  | "export_user";

const HOUR = 3600;
const DAY = 86400;

/** Data exports per user per hour (scope export_user). */
export const EXPORT_PER_HOUR = 5;

/**
 * Single source of truth for each scope's window and default cap. The two
 * global scopes are daily and take their cap from the environment, so they
 * have no default here.
 */
export const LIMITS: Readonly<
  Record<LimitScope, Readonly<{ windowSeconds: number; cap?: number }>>
> = Object.freeze({
  global_evaluations: Object.freeze({ windowSeconds: DAY }),
  global_requests: Object.freeze({ windowSeconds: DAY }),
  login_pair: Object.freeze({ windowSeconds: HOUR, cap: 10 }),
  login_account: Object.freeze({ windowSeconds: HOUR, cap: 50 }),
  login_ip: Object.freeze({ windowSeconds: HOUR, cap: 30 }),
  signup_ip: Object.freeze({ windowSeconds: DAY, cap: 10 }),
  reset_ip: Object.freeze({ windowSeconds: HOUR, cap: 10 }),
  token_ip: Object.freeze({ windowSeconds: HOUR, cap: 20 }),
  email_send: Object.freeze({ windowSeconds: HOUR, cap: 3 }),
  export_user: Object.freeze({ windowSeconds: HOUR, cap: EXPORT_PER_HOUR }),
});

/**
 * Claims one unit of a non-user limit. Returns true if allowed.
 *
 * One statement: the window start is computed once in SQL (aligned to the
 * window length), the row is inserted or incremented only while below the cap,
 * and the same statement deletes this scope's rows older than two windows so
 * the table prunes itself. The key is never logged; callers pass a hash.
 */
export async function consumeLimit(
  scope: LimitScope,
  keyHash: string,
  cap: number,
): Promise<boolean> {
  if (!Object.prototype.hasOwnProperty.call(LIMITS, scope)) {
    throw new Error("consumeLimit: unknown scope");
  }
  if (typeof keyHash !== "string" || keyHash.length === 0) {
    throw new Error("consumeLimit: keyHash must be a non-empty string");
  }
  if (!Number.isInteger(cap) || cap < 1) {
    throw new Error("consumeLimit: cap must be an integer >= 1");
  }
  const w = LIMITS[scope].windowSeconds;
  const start = sql`to_timestamp(floor(extract(epoch from now()) / ${w}::double precision) * ${w}::double precision)`;
  return consumeWindow(scope, keyHash, cap, w, start);
}

/**
 * As consumeLimit, but the window start is given (a Date aligned to the
 * scope's window), for callers that must refund the same window they took
 * from. Same statement, same self-pruning.
 */
export async function consumeLimitAt(
  scope: LimitScope,
  keyHash: string,
  cap: number,
  windowStart: Date,
): Promise<boolean> {
  if (!Object.prototype.hasOwnProperty.call(LIMITS, scope)) {
    throw new Error("consumeLimitAt: unknown scope");
  }
  if (typeof keyHash !== "string" || keyHash.length === 0) {
    throw new Error("consumeLimitAt: keyHash must be a non-empty string");
  }
  if (!Number.isInteger(cap) || cap < 1) {
    throw new Error("consumeLimitAt: cap must be an integer >= 1");
  }
  return consumeWindow(
    scope,
    keyHash,
    cap,
    LIMITS[scope].windowSeconds,
    lit(windowStart),
  );
}

/** Gives back one unit of a limit_buckets window. */
export async function refundLimit(
  scope: LimitScope,
  keyHash: string,
  windowStart: Date,
): Promise<void> {
  await getDb().execute(sql`
    update limit_buckets
       set used = greatest(used - 1, 0)
     where scope = ${scope}
       and key_hash = ${keyHash}
       and window_start = ${lit(windowStart)}
  `);
}

async function consumeWindow(
  scope: LimitScope,
  keyHash: string,
  cap: number,
  w: number,
  start: ReturnType<typeof sql>,
): Promise<boolean> {
  const result = await getDb().execute(sql`
    with w as (select ${start} as start),
    pruned as (
      delete from limit_buckets
       where scope = ${scope}
         and window_start < (select start from w) - make_interval(secs => ${2 * w}::double precision)
    )
    insert into limit_buckets (scope, key_hash, window_start, used)
    select ${scope}, ${keyHash}, w.start, 1 from w
    on conflict (scope, key_hash, window_start) do update
      set used = limit_buckets.used + 1
      where limit_buckets.used < ${cap}::int
    returning used
  `);
  return result.rows.length > 0;
}
