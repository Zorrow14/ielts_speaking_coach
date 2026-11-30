/**
 * The session token's state machine, pure (MULTI_USER.md section 4).
 *
 * The `jwt` callback in auth.ts is a thin wrapper around these two functions.
 * They are separate from auth.ts so they can be unit tested without Auth.js or
 * a database.
 *
 * The rules that make a disabled or ended session stay ended:
 *
 *   - `appUserId` and `sv` are written ONLY by signInTokenState, which runs
 *     when someone actually signs in. nextTokenState never writes either.
 *   - `sv` is only ever COMPARED with the database, never copied from it.
 *   - `state` and `role` are recomputed from the database read on every call
 *     and never trusted from the token, so a value left behind by an earlier
 *     call, or smuggled in by a client, is overwritten.
 *   - Auth.js lets any client holding the cookie trigger `trigger: "update"`
 *     with arbitrary `data`. nextTokenState takes both parameters only so that
 *     the caller cannot pass them anywhere else: it ignores them completely,
 *     so an update behaves exactly like any other call.
 *   - A token with no `sv` counts as 0, so sessions issued before this change
 *     (including the owner's) stay valid across the deploy.
 *   - A failed read gives `db_unavailable`, which grants nothing: no id and no
 *     role are exposed for it.
 */

export type SessionState = "ok" | "ended" | "disabled" | "db_unavailable";
export type Role = "user" | "admin";

/** The fields of the JWT this module reads and writes. Others pass through. */
export type TokenLike = {
  appUserId?: unknown;
  sv?: unknown;
  state?: unknown;
  role?: unknown;
  email?: unknown;
  [key: string]: unknown;
};

/** What the database said about the token's user. */
export type SessionRead =
  | {
      kind: "found";
      role: Role;
      disabledAt: Date | null;
      sessionVersion: number;
      email: string;
    }
  | { kind: "missing" }
  | { kind: "failed" };

function withoutGrants<T extends TokenLike>(token: T, state: SessionState): T & TokenLike {
  const next: T & TokenLike = { ...token, state };
  delete next.role;
  return next;
}

/** The token for a call that is not a sign-in. */
export function nextTokenState<T extends TokenLike>(
  token: T,
  read: SessionRead,
  trigger?: string,
  data?: unknown,
): T & TokenLike {
  // Deliberately unused: see the header. Named so a reader sees the choice.
  void trigger;
  void data;

  if (typeof token.appUserId !== "string" || token.appUserId === "") {
    return withoutGrants(token, "ended");
  }
  if (read.kind === "failed") return withoutGrants(token, "db_unavailable");
  if (read.kind === "missing") return withoutGrants(token, "ended");

  if (read.disabledAt) return withoutGrants(token, "disabled");

  const issuedAt = typeof token.sv === "number" && Number.isFinite(token.sv) ? token.sv : 0;
  if (issuedAt !== read.sessionVersion) return withoutGrants(token, "ended");

  return { ...token, state: "ok" as const, role: read.role, email: read.email };
}

/**
 * The token at the moment of sign-in: the only place `appUserId` and `sv` are
 * set. `read` is the database's answer for the account just resolved.
 */
export function signInTokenState<T extends TokenLike>(
  token: T,
  userId: string,
  read: SessionRead,
): T & TokenLike {
  if (read.kind !== "found") {
    const next = withoutGrants(token, read.kind === "failed" ? "db_unavailable" : "ended");
    delete next.appUserId;
    delete next.sv;
    return next;
  }
  const stamped = { ...token, appUserId: userId, sv: read.sessionVersion };
  return nextTokenState(stamped, read);
}
