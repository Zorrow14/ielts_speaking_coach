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
 * The reason shown at /login is the session's own state, not a query value.
 * The path is excluded from the proxy matcher so the proxy cannot attach a
 * refreshed session cookie to this response.
 */
import { NextResponse } from "next/server";
import { signOut } from "@/auth";
import { logAuthFailure } from "@/lib/auth/auth-log";
import { endSession } from "@/lib/auth/end-session";
import { resolveSession } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db-guard";
import { RequestLog, errorResponse } from "@/lib/log";

export async function GET(request: Request) {
  const log = new RequestLog("/auth/end", "GET");
  const go = (path: string, errorKind?: string) =>
    log.finish(
      NextResponse.redirect(new URL(path, request.url), 303),
      errorKind ? { errorKind } : {},
    );

  try {
    const result = await endSession({
      resolve: resolveSession,
      // NextResponse picks up the cookie deletions the sign-out makes through
      // next/headers.
      signOut: async () => {
        await signOut({ redirect: false });
      },
    });
    return go(result.to, result.errorKind);
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    logAuthFailure("auth_end_failed", error);
    return errorResponse(log, 500, "Could not end the session. Try again.", {
      errorKind: "unexpected",
    });
  }
}
