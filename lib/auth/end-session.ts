/**
 * The decision behind /auth/end, with its dependencies injected so it is unit
 * tested. The route handler only wires the real ones and builds the redirect.
 *
 *   no session            nothing to clear: /login
 *   ok                    change nothing, go home (another site cannot use
 *                         this URL to sign someone out)
 *   db_unavailable        change nothing, go home, where the error page shows
 *   disabled | ended      signOut(), then /login?error=<that state>
 *
 * The reason in the redirect is the session's own state, never a query value.
 */
import type { ResolvedSession } from "./resolve-session";

export type EndDeps = {
  resolve(): Promise<ResolvedSession>;
  signOut(): Promise<void>;
};

export type EndResult = { to: string; errorKind?: string };

export async function endSession(deps: EndDeps): Promise<EndResult> {
  const session = await deps.resolve();
  if (session.kind === "none") return { to: "/login" };
  if (session.kind === "ok") return { to: "/" };
  if (session.state === "db_unavailable") {
    return { to: "/", errorKind: "database_unavailable" };
  }
  await deps.signOut();
  return { to: `/login?error=${session.state}`, errorKind: `session_${session.state}` };
}
