/**
 * Turning the raw Auth.js session into a decision, pure (no Next, no Auth.js).
 * lib/auth/session.ts wraps this with the actual auth() call and the
 * redirects; it lives apart so the rules are unit tested.
 */
import { errorResponse, type RequestLog } from "../log";
import type { Role, SessionState } from "./token-state";

export type CurrentUser = { id: string; role: Role; email: string };

export type ResolvedSession =
  | { kind: "none" }
  | { kind: "state"; state: Exclude<SessionState, "ok"> }
  | { kind: "ok"; user: CurrentUser };

/** What the session callback in auth.ts hands back, typed without the module augmentation. */
export type RawSession = {
  state?: unknown;
  user?: { id?: unknown; role?: unknown; email?: unknown } | null;
} | null;

/** True when non-admins are paused. Read per call so it takes effect without a redeploy. */
export function maintenanceOn(raw: string | undefined = process.env.USERS_ENABLED): boolean {
  return raw?.trim() === "0";
}

/** Pure: raw session in, resolved session out. Anything unrecognised fails closed. */
export function resolveRawSession(raw: RawSession): ResolvedSession {
  if (!raw) return { kind: "none" };
  const state = raw.state;
  if (state === "db_unavailable" || state === "disabled" || state === "ended") {
    return { kind: "state", state };
  }
  if (state === "ok") {
    const user = raw.user;
    const id = user?.id;
    const role = user?.role;
    if (typeof id === "string" && id !== "" && (role === "user" || role === "admin")) {
      return {
        kind: "ok",
        user: { id, role, email: typeof user?.email === "string" ? user.email : "" },
      };
    }
  }
  // A session with no recognisable state is treated as ended, never as ok.
  return { kind: "state", state: "ended" };
}


/**
 * The response a ROUTE gives for a session that may not proceed, or null when
 * it may. The mapping from MULTI_USER.md section 4:
 *
 *   no session       401
 *   db_unavailable   503, classified like any other database failure
 *   disabled         403, code "disabled"
 *   ended            401, code "ended"
 *   ok, non-admin, USERS_ENABLED=0   503, code "maintenance"
 */
export function routeRefusal(
  log: RequestLog,
  session: ResolvedSession,
  maintenance: boolean = maintenanceOn(),
): Response | null {
  if (session.kind === "none") {
    return errorResponse(log, 401, "Not signed in.", { errorKind: "unauthenticated" });
  }
  if (session.kind === "state") {
    switch (session.state) {
      case "db_unavailable":
        return errorResponse(
          log,
          503,
          "The database could not be reached. Try again in a moment.",
          { errorKind: "database_unavailable", detail: "session read failed" },
        );
      case "disabled":
        return errorResponse(log, 403, "This account is disabled.", {
          errorKind: "disabled",
          extra: { code: "disabled" },
        });
      default:
        return errorResponse(log, 401, "Your session has ended. Sign in again.", {
          errorKind: "session_ended",
          extra: { code: "ended" },
        });
    }
  }
  if (maintenance && session.user.role !== "admin") {
    return errorResponse(
      log,
      503,
      "The app is paused for maintenance. Your data is safe.",
      { errorKind: "maintenance", extra: { code: "maintenance" } },
    );
  }
  return null;
}

export type RequireUserOptions = {
  /**
   * Skip ONLY the maintenance refusal (USERS_ENABLED=0). Disabled, ended, no
   * session and db_unavailable are refused exactly as before. Used by the data
   * export alone, so people can take their data out while the app is paused.
   */
  allowMaintenance?: boolean;
};

/** routeRefusal with the option applied. The default is unchanged. */
export function routeRefusalWith(
  log: RequestLog,
  session: ResolvedSession,
  options: RequireUserOptions = {},
  maintenance: boolean = maintenanceOn(),
): Response | null {
  return routeRefusal(log, session, options.allowMaintenance === true ? false : maintenance);
}

/**
 * What a PAGE does with a session: carry on, go somewhere, or fail because
 * the session could not be checked (which shows the usual error page).
 */
export type PageOutcome =
  | { kind: "ok"; user: CurrentUser }
  | { kind: "redirect"; to: string }
  | { kind: "unavailable" };

export function pageOutcome(
  session: ResolvedSession,
  maintenance: boolean = maintenanceOn(),
): PageOutcome {
  if (session.kind === "none") return { kind: "redirect", to: "/login" };
  if (session.kind === "state") {
    if (session.state === "db_unavailable") return { kind: "unavailable" };
    return { kind: "redirect", to: `/auth/end?reason=${session.state}` };
  }
  // /login does not bounce a paused non-admin back to "/" (see page-state.ts),
  // so this redirect cannot loop.
  if (maintenance && session.user.role !== "admin") {
    return { kind: "redirect", to: "/login?error=maintenance" };
  }
  return { kind: "ok", user: session.user };
}
