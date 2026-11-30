/**
 * Logging for the auth layer, built so it CANNOT carry personal data.
 *
 * Auth.js's default logger prints `error.stack`, and drizzle's error text
 * contains `params: <values>`, which can include emails, hashes and invite ids.
 * This logger takes an error and reduces it to three fixed fields:
 *
 *   kind     the error class (an Auth.js error's `type`, else its `name`)
 *   step     the dbCall label, when a database call was involved
 *   sqlstate the Postgres code, when there was one
 *
 * Nothing from `message`, `stack` or `cause` text is ever copied. Class names
 * and step labels are code we wrote; the SQLSTATE is five characters.
 */
import { DatabaseError } from "../db-guard";

export type AuthErrorSummary = {
  kind: string;
  step?: string;
  sqlstate?: string;
  /** SmtpError only: a fixed kind and the numeric reply code, never server text. */
  smtp_kind?: string;
  smtp_code?: number;
};

function classOf(error: unknown): string {
  if (typeof error !== "object" || error === null) return "NonError";
  const { type, name } = error as { type?: unknown; name?: unknown };
  const label = typeof type === "string" ? type : typeof name === "string" ? name : "Error";
  // A label is code we wrote, but cap it so a hostile name cannot flood a line.
  return /^[A-Za-z0-9_]{1,64}$/.test(label) ? label : "Error";
}

/** Auth.js nests the real error as `cause.err`; others use `cause` directly. */
function innerOf(error: unknown): unknown {
  const cause = (error as { cause?: unknown } | null)?.cause;
  if (typeof cause === "object" && cause !== null && "err" in cause) {
    return (cause as { err?: unknown }).err;
  }
  return cause;
}

export function summariseAuthError(error: unknown): AuthErrorSummary {
  const summary: AuthErrorSummary = { kind: classOf(error) };
  const smtp = error as { name?: unknown; smtpKind?: unknown; smtpCode?: unknown } | null;
  if (smtp && smtp.name === "SmtpError" && typeof smtp.smtpKind === "string") {
    if (/^[a-z_]{1,20}$/.test(smtp.smtpKind)) summary.smtp_kind = smtp.smtpKind;
    if (typeof smtp.smtpCode === "number" && Number.isInteger(smtp.smtpCode)) {
      summary.smtp_code = smtp.smtpCode;
    }
  }
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (current instanceof DatabaseError) {
      summary.step = current.step;
      if (current.code) summary.sqlstate = current.code;
      break;
    }
    current = innerOf(current);
  }
  return summary;
}

function line(level: "error" | "warn", event: string, fields: Record<string, unknown>) {
  const text = JSON.stringify({ level, event, at: new Date().toISOString(), ...fields });
  if (level === "error") console.error(text);
  else console.warn(text);
}

/** The `logger` option for NextAuth(). `debug` is a no-op: its metadata is the profile. */
export const authLogger = {
  error(error: Error) {
    line("error", "auth_error", { ...summariseAuthError(error) });
  },
  warn(code: string) {
    line("warn", "auth_warning", { code: /^[a-z0-9-]{1,64}$/.test(String(code)) ? String(code) : "unknown" });
  },
  debug() {},
};

/** A fixed-kind event from our own auth code (after() bodies, actions). */
export function logAuthEvent(
  event: string,
  fields: { kind: string; step?: string; sqlstate?: string } = { kind: event },
) {
  line("warn", event, { kind: fields.kind, step: fields.step, sqlstate: fields.sqlstate });
}

/** For catch blocks: log only the summary of whatever was thrown. */
export function logAuthFailure(event: string, error: unknown) {
  line("error", event, { ...summariseAuthError(error) });
}
