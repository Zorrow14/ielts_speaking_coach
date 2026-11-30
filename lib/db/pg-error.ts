/**
 * Reads SQLSTATE and constraint name out of whatever the driver threw.
 * Drizzle wraps the Neon error in its own "Failed query" error, so both live
 * a level or two down the `cause` chain.
 */
export function pgErrorInfo(error: unknown): {
  code?: string;
  constraint?: string;
} {
  let code: string | undefined;
  let constraint: string | undefined;
  let current = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const c = (current as { code?: unknown }).code;
    if (code === undefined && typeof c === "string" && /^[0-9A-Z]{5}$/.test(c)) {
      code = c;
    }
    const n = (current as { constraint?: unknown }).constraint;
    if (constraint === undefined && typeof n === "string") constraint = n;
    current = (current as { cause?: unknown }).cause;
  }
  return { code, constraint };
}
