/**
 * The checks that run BEFORE the response to an email sign-up request, with
 * dependencies injected so their order is unit tested.
 *
 * None of them depends on whether the email has an account, so none is an
 * oracle: the per-IP limit and the mode (`gate`), the invite cookie, a fresh
 * check that the invite is still valid (it may have been revoked, expired or
 * used up since the cookie was issued), and the shape of the address. Only
 * after all of them does anything email-dependent run, in after().
 */
import { normaliseEmail } from "./forms";

export type SignupStepDeps = {
  /** Per-IP limit then mode. A path to redirect to, or null to go on. */
  gate(): Promise<string | null>;
  inviteFromCookie(): Promise<string | null>;
  checkInviteById(inviteId: string): Promise<boolean>;
};

export type EmailStep =
  | { to: string; pending?: undefined }
  | { to: string; pending: { email: string; inviteId: string } };

export async function emailSignupStep(
  deps: SignupStepDeps,
  rawEmail: string,
): Promise<EmailStep> {
  const refused = await deps.gate();
  if (refused) return { to: refused };

  const inviteId = await deps.inviteFromCookie();
  if (!inviteId) return { to: "/signup?error=invite_required" };
  if (!(await deps.checkInviteById(inviteId))) return { to: "/signup?error=invite_invalid" };

  const email = normaliseEmail(rawEmail);
  if (!email) return { to: "/signup?error=email_invalid" };
  return { to: "/signup?notice=signup_sent", pending: { email, inviteId } };
}
