/**
 * What the public auth pages need from the server, in three small helpers.
 * The markup is ui-builder's; the decisions are here.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { INVITE_COOKIE } from "./cookies";
import { open } from "./keys";
import { maintenanceOn, resolveSession } from "./session";
import { signupMode } from "./signup-mode";

export { INVITE_COOKIE, LINK_COOKIE } from "./cookies";
export { messageFor } from "./messages";

/**
 * /login and /signup: a visitor whose session is `ok` goes to "/".
 *
 * proxy.ts no longer does this, because with a cookie it cannot judge (no
 * database at the edge) it would bounce forever against the redirect to
 * /auth/end. Only state `ok` redirects: ended, disabled and db_unavailable stay
 * on the page, so those visitors can see the message and sign in again.
 * A paused non-admin also stays, because "/" would send them straight back
 * with ?error=maintenance.
 */
export async function redirectIfSignedIn(): Promise<void> {
  const session = await resolveSession();
  if (session.kind !== "ok") return;
  if (maintenanceOn() && session.user.role !== "admin") return;
  redirect("/");
}

/**
 * closed          SIGNUP_MODE is not "invite": show "sign-ups are closed"
 * need_invite     open, but no valid invite cookie yet: show the code form
 * choose_method   open and a valid invite cookie: show Google/GitHub/email
 */
export async function signupPageState(): Promise<
  "closed" | "need_invite" | "choose_method"
> {
  if (signupMode() !== "invite") return "closed";
  const value = (await cookies()).get(INVITE_COOKIE)?.value;
  const invite = open<{ inviteId: string }>("invite", value);
  return invite && typeof invite.inviteId === "string" ? "choose_method" : "need_invite";
}
