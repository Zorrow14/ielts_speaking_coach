/**
 * The sign-in decision, as a pure function that fails closed.
 *
 * The callback in auth.ts gathers facts (does this sign-in method already have
 * an account, is there a valid invite, who owns the provider's email) and this
 * function turns them into a verdict. It does no I/O and reads no environment,
 * so every rule below is a unit test.
 *
 * Rules, in order. The first that applies wins; anything not listed is a deny.
 *
 *   1. An unknown provider is refused.
 *   2. An EXISTING account is let in unless it is disabled, and (credentials
 *      only) unless its email is unverified. It never needs an invite and
 *      ignores SIGNUP_MODE: closing sign-ups must not lock out members.
 *   3. credentials can never CREATE an account here. Accounts with a password
 *      are made only by the verify step, from a token.
 *   4. A NEW account needs SIGNUP_MODE=invite. "closed", "open" (reserved),
 *      missing and anything else are all closed.
 *   5. A NEW account needs a valid invite (the sealed cookie, already opened).
 *   6. A NEW account needs an email.
 *   7. Only an email the provider VOUCHES for is compared against existing
 *      accounts: Google with email_verified. If another user's verified email
 *      is the same, refuse with email_in_use. A GitHub email is never compared,
 *      so the GitHub path cannot be used to learn which emails have accounts.
 *   8. Otherwise create, marking the email verified only when it was vouched.
 *
 * Nothing here is ever logged with an identifier; `reason` is a fixed word.
 */
import { signupMode } from "./signup-mode";

export type SignInProvider = "github" | "google" | "credentials";

export type SignInInput = {
  provider: string;
  /** The account this sign-in method already belongs to, if any. */
  account: { userId: string; disabledAt: Date | null } | null;
  /** SIGNUP_MODE as read from the environment (raw, unnormalised). */
  mode: string | undefined;
  /** The invite carried by the sealed cookie, already opened and checked. */
  invite: { inviteId: string } | null;
  /** The email the provider reported. Null or blank when there is none. */
  email: string | null | undefined;
  /** True only when the provider vouches for the email (Google email_verified). */
  emailVouched: boolean;
  /** The user whose VERIFIED email equals `email`, if any. */
  emailOwnerUserId: string | null;
  /** For credentials: is the account's email verified? */
  credentialsEmailVerified?: boolean;
};

export type DenyReason =
  | "disabled"
  | "credentials"
  | "signup_closed"
  | "invite_required"
  | "no_email"
  | "email_in_use";

export type SignInDecision =
  | { allow: true; action: "existing"; userId: string }
  | {
      allow: true;
      action: "create";
      inviteId: string;
      email: string;
      emailVerified: boolean;
    }
  | { allow: false; reason: DenyReason };

const deny = (reason: DenyReason): SignInDecision => ({ allow: false, reason });

function isProvider(value: string): value is SignInProvider {
  return value === "github" || value === "google" || value === "credentials";
}

export function decideSignIn(input: SignInInput): SignInDecision {
  if (!isProvider(input.provider)) return deny("credentials");

  // Rule 2: an existing account.
  if (input.account) {
    if (input.account.disabledAt) return deny("disabled");
    if (input.provider === "credentials" && input.credentialsEmailVerified !== true) {
      return deny("credentials");
    }
    return { allow: true, action: "existing", userId: input.account.userId };
  }

  // Rule 3: a password account is never created by a sign-in.
  if (input.provider === "credentials") return deny("credentials");

  // Rule 4: only the exact mode "invite" opens sign-up.
  if (signupMode(input.mode) !== "invite") return deny("signup_closed");

  // Rule 5.
  if (!input.invite) return deny("invite_required");

  // Rule 6.
  const email = typeof input.email === "string" ? input.email.trim() : "";
  if (email === "") return deny("no_email");

  // Rule 7: GitHub is deliberately not in this branch.
  const vouched = input.provider === "google" && input.emailVouched === true;
  if (vouched && input.emailOwnerUserId) return deny("email_in_use");

  return {
    allow: true,
    action: "create",
    inviteId: input.invite.inviteId,
    email,
    emailVerified: vouched,
  };
}
