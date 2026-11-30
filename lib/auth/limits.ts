/**
 * Auth-side use of the non-user limits (MULTI_USER.md section 5).
 *
 * Caps come from LIMITS in lib/rate-limit.ts (the single source of truth);
 * this file only decides WHICH key each limit counts and hashes it. Raw IPs and
 * emails never leave this function: they become an HMAC before the database
 * sees them.
 *
 * Every function returns true when the attempt may proceed. A database failure
 * THROWS (fails closed): no attempt is allowed through an unmeasurable limit.
 * The one deliberate fail-open is a missing IP, which skips the per-IP limits
 * only; the per-email and per-pair limits still apply.
 */
import { dbCall } from "../db-guard";
import { LIMITS, consumeLimit, type LimitScope } from "../rate-limit";
import { keyHash } from "./keys";

function capFor(scope: LimitScope): number {
  const cap = LIMITS[scope].cap;
  if (cap === undefined) throw new Error("auth limit has no fixed cap");
  return cap;
}

function take(scope: LimitScope, value: string): Promise<boolean> {
  return dbCall(`limit_${scope}`, () =>
    consumeLimit(scope, keyHash(scope, value), capFor(scope)),
  );
}

export function normaliseEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

/** Credentials attempts: pair, then email, then IP. Stops at the first refusal. */
export async function consumeLoginLimits(
  email: string,
  ip: string | null,
): Promise<boolean> {
  const e = normaliseEmailKey(email);
  if (!(await take("login_pair", `${e}|${ip ?? "none"}`))) return false;
  if (!(await take("login_account", e))) return false;
  if (ip !== null && !(await take("login_ip", ip))) return false;
  return true;
}

/** A per-IP limit. With no IP it is skipped (returns true). */
export async function consumeIpLimit(
  scope: "signup_ip" | "reset_ip" | "token_ip",
  ip: string | null,
): Promise<boolean> {
  if (ip === null) return true;
  return take(scope, ip);
}

/** Emails sent per address. Counted inside after(), so it never shows in a response. */
export function consumeEmailSendLimit(email: string): Promise<boolean> {
  return take("email_send", normaliseEmailKey(email));
}
