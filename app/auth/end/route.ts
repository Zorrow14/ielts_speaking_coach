/**
 * Where a session that has ended or been disabled goes to be cleared
 * (MULTI_USER.md section 4).
 *
 * Pages cannot clear a cookie, and auth() drops Set-Cookie, so a route handler
 * is the one place that can. Its rules are what stop it being abused:
 *
 *   state ok              change nothing, go home. Another site linking here
 *                         cannot sign anyone out.
 *   state db_unavailable  change nothing, go home, where the usual error page
 *                         shows. A link to this URL during an outage cannot
 *                         sign anyone out either.
 *   state disabled/ended  signOut(), then /login?error=<reason>.
 *   no session            nothing to clear: /login.
 *
 * `reason` is accepted only from a fixed list; anything else is "ended".
 * The path is excluded from the proxy matcher so the proxy cannot attach a
 * refreshed session cookie to this response.
 */
import { NextResponse } from "next/server";
import { signOut } from "@/auth";
import { logAuthFailure } from "@/lib/auth/auth-log";
import { resolveSession } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db-guard";
import { RequestLog, errorResponse } from "@/lib/log";

const REASONS = ["disabled", "ended"] as const;
type Reason = (typeof REASONS)[number];

function parseReason(raw: string | null): Reason {
  return (REASONS as readonly string[]).includes(raw ?? "") ? (raw as Reason) : "ended";
}

export async function GET(request: Request) {
  const log = new RequestLog("/auth/end", "GET");
  const go = (path: string, errorKind?: string) =>
    log.finish(
      NextResponse.redirect(new URL(path, request.url), 303),
      errorKind ? { errorKind } : {},
    );

  try {
    const reason = parseReason(new URL(request.url).searchParams.get("reason"));
    const session = await resolveSession();

    if (session.kind === "none") return go("/login");
    if (session.kind === "ok") return go("/");
    if (session.state === "db_unavailable") return go("/", "database_unavailable");

    // disabled or ended: the one case that clears the cookie. NextResponse
    // picks up the cookie deletions signOut() makes through next/headers.
    await signOut({ redirect: false });
    return go(`/login?error=${reason}`, `session_${session.state}`);
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    logAuthFailure("auth_end_failed", error);
    return errorResponse(log, 500, "Could not end the session. Try again.", {
      errorKind: "unexpected",
    });
  }
}
