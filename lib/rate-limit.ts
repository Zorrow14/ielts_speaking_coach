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

/** Per-user evaluations a day, non-admin (USER_DAILY_EVAL_CAP). */
export function userDailyEvalCap(): number {
  return positiveInt(process.env.USER_DAILY_EVAL_CAP, DEFAULT_USER_EVAL_CAP);
}

/** Evaluations a day across all non-admin users (GLOBAL_DAILY_EVAL_CAP). */
export function globalDailyEvalCap(): number {
  return positiveInt(process.env.GLOBAL_DAILY_EVAL_CAP, DEFAULT_GLOBAL_EVAL_CAP);
}

/** Gemini requests a day across all non-admin users (GLOBAL_DAILY_REQUEST_CAP). */
export function globalDailyRequestCap(): number {
  return positiveInt(
    process.env.GLOBAL_DAILY_REQUEST_CAP,
    DEFAULT_GLOBAL_REQUEST_CAP,
  );
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export type CapLimit = "daily" | "evaluations" | "burst" | "global";

export type CapResult =
  | { allowed: true; used: number; cap: number }
  | {
      allowed: false;
      used: number;
      cap: number;
      message: string;
      /** Which limit refused it, for the response status and the log. */
      limit: CapLimit;
    };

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
 * Order: per-user day, per-user evaluations (non-admin, evaluate only), burst,
 * global evaluations (non-admin, evaluate only), global requests (non-admin).
 * A refusal refunds every unit already taken in this call, in reverse, so a
 * refused user does not lose quota. Admins never touch the evaluation or
 * global counters.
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
  const gStart = alignedStart(now, LIMITS.global_evaluations.windowSeconds);

  // Units taken so far, undone in reverse on a refusal.
  const undo: Array<() => Promise<void>> = [];
  const rollBack = async () => {
    for (const fn of undo.reverse()) await fn();
  };

  const dayUsed = await consume(userId, "day", dayStart, daily);
  if (dayUsed === null) {
    return {
      allowed: false,
      used: await currentUsage(userId, "day", dayStart),
      cap: daily,
      limit: "daily",
      message: `You have used today's ${daily} practice requests. The allowance resets at midnight UTC.`,
    };
  }
  undo.push(() => refund(userId, "day", dayStart));

  if (countsEval) {
    const evalUsed = await consume(userId, "day_evaluate", dayStart, evalCap);
    if (evalUsed === null) {
      await rollBack();
      return {
        allowed: false,
        used: await currentUsage(userId, "day_evaluate", dayStart),
        cap: evalCap,
        limit: "evaluations",
        message: `You've used today's ${evalCap} marked answers. The limit resets at midnight UTC.`,
      };
    }
    undo.push(() => refund(userId, "day_evaluate", dayStart));
  }

  const minuteUsed = await consume(userId, "minute", minuteStart, burst);
  if (minuteUsed === null) {
    // Hand the earlier units back: the request never happened.
    await rollBack();
    return {
      allowed: false,
      used: dayUsed - 1,
      cap: daily,
      limit: "burst",
      message: `That is more than ${burst} requests in a minute. Wait a moment and try again - this guard exists so a stuck retry cannot burn the day's allowance.`,
    };
  }
  undo.push(() => refund(userId, "minute", minuteStart));

  // The global refusal reports the user's own figures, so it never leaks the
  // shared total.
  const globalRefusal = async (): Promise<CapResult> => {
    await rollBack();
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
    const ok = await consumeLimitAt("global_evaluations", gKey, gEvalCap, gStart);
    if (!ok) return globalRefusal();
    undo.push(() => refundLimit("global_evaluations", gKey, gStart));
  }

  if (!admin) {
    const ok = await consumeLimitAt("global_requests", gKey, gReqCap, gStart);
    if (!ok) return globalRefusal();
    undo.push(() => refundLimit("global_requests", gKey, gStart));
  }

  // Audit trail of which route spent what. Not used for enforcement.
  await getDb().insert(apiRequests).values({ userId, route });

  return { allowed: true, used: dayUsed, cap: daily };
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
  | "email_send";

const HOUR = 3600;
const DAY = 86400;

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
