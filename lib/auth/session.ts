/**
 * The ONLY callers of auth() (MULTI_USER.md section 4). A structure test fails
 * if any file outside lib/auth/ (other than auth.ts, which defines it) imports
 * `auth` from "@/auth".
 *
 * Why one seam: calling auth() with no arguments returns the parsed session and
 * DROPS Set-Cookie, so it can never sign anyone out. What it CAN do is tell us
 * the state the jwt callback computed from the database on this very request
 * (ok / ended / disabled / db_unavailable), and every consumer must act on that
 * state. Scattering auth() calls would scatter that decision, and one forgotten
 * check would let a disabled user through.
 *
 *   state            route (requireUser)        page (requirePageUser)
 *   no session       401                        redirect /login
 *   db_unavailable   classified 503             throws, so the error page shows
 *   disabled         403, code "disabled"       redirect /auth/end?reason=disabled
 *   ended            401, code "ended"          redirect /auth/end?reason=ended
 *   ok, non-admin,
 *   USERS_ENABLED=0  503, code "maintenance"    redirect /login?error=maintenance
 *   ok               the user                   the user
 *
 * The session state is read once per request (react cache), so the layout and
 * the page share one database read.
 */
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { errorResponse, type RequestLog } from "../log";
import {
  maintenanceOn,
  pageOutcome,
  resolveRawSession,
  routeRefusalWith,
  type CurrentUser,
  type RawSession,
  type RequireUserOptions,
  type ResolvedSession,
} from "./resolve-session";

export { maintenanceOn, resolveRawSession };
export type { CurrentUser, ResolvedSession };

/** An unreadable session is thrown, never guessed at. */
export class SessionUnavailableError extends Error {
  constructor() {
    super("The session could not be checked.");
    this.name = "SessionUnavailableError";
  }
}

async function load(): Promise<ResolvedSession> {
  // Dynamic: auth.ts imports this module's siblings for the link flow, and a
  // static import here would make that a cycle.
  const { auth } = await import("@/auth");
  return resolveRawSession((await auth()) as RawSession);
}

export const resolveSession = cache(load);

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export type RouteUser =
  | { ok: true; user: CurrentUser }
  | { ok: false; response: Response };

export async function requireUser(
  log: RequestLog,
  options: RequireUserOptions = {},
): Promise<RouteUser> {
  const session = await resolveSession();
  const refusal = routeRefusalWith(log, session, options);
  if (refusal) return { ok: false, response: refusal };
  if (session.kind !== "ok") {
    // Unreachable: routeRefusal refuses every other kind. Fails closed anyway.
    return { ok: false, response: errorResponse(log, 401, "Not signed in.", { errorKind: "unauthenticated" }) };
  }
  log.setUser(session.user.id);
  return { ok: true, user: session.user };
}

/** requireUser, then refuses anyone who is not an admin. */
export async function requireAdmin(log: RequestLog): Promise<RouteUser> {
  const result = await requireUser(log);
  if (!result.ok) return result;
  if (result.user.role !== "admin") {
    return {
      ok: false,
      response: errorResponse(log, 403, "Not allowed.", { errorKind: "forbidden" }),
    };
  }
  return result;
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

export async function requirePageUser(): Promise<CurrentUser> {
  const outcome = pageOutcome(await resolveSession());
  if (outcome.kind === "redirect") redirect(outcome.to);
  if (outcome.kind === "unavailable") throw new SessionUnavailableError();
  return outcome.user;
}

/** Admin pages. A non-admin gets a 404, so the page does not advertise itself. */
export async function requireAdminPage(): Promise<CurrentUser> {
  const user = await requirePageUser();
  if (user.role !== "admin") notFound();
  return user;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** For the layout and Nav only. Never throws: on any doubt, signed out. */
export async function getViewer(): Promise<{ signedIn: boolean; isAdmin: boolean }> {
  try {
    const session = await resolveSession();
    if (session.kind !== "ok") return { signedIn: false, isAdmin: false };
    if (maintenanceOn() && session.user.role !== "admin") {
      return { signedIn: false, isAdmin: false };
    }
    return { signedIn: true, isAdmin: session.user.role === "admin" };
  } catch {
    return { signedIn: false, isAdmin: false };
  }
}
