/**
 * Small helpers for the auth server actions. Pure, so they are unit tested.
 */
import { RequestLog } from "../log";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_EMAIL_LENGTH = 254;

/** Trimmed, lower-cased, plausibly an email; otherwise null. Says nothing about whether it has an account. */
export function normaliseEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) return null;
  return EMAIL_PATTERN.test(email) ? email : null;
}

/** A form field as a string, capped so a huge body cannot reach hashing or the database. */
export function formString(data: FormData, name: string, max = 4096): string {
  const value = data.get(name);
  return typeof value === "string" ? value.slice(0, max) : "";
}

export function oneOf<T extends string>(value: string, allowed: readonly T[]): T | null {
  return (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/**
 * Logs one outcome line for an action and returns the same path, so an action
 * can end with `return outcome(log, "/signup?error=invite_invalid")`.
 * The only thing taken from the path is the fixed error code.
 */
export function outcome(log: RequestLog, to: string): string {
  const errorCode = /[?&]error=([a-z_]+)/.exec(to)?.[1];
  log.finish(new Response(null, { status: errorCode ? 400 : 303 }), {
    errorKind: errorCode,
  });
  return to;
}
