/**
 * The decision logic of /verify and /reset/confirm, with dependencies injected
 * so the ORDER is unit tested (the email-flows.ts pattern). The server actions
 * only read the form, wire the real dependencies and redirect.
 *
 * Order, and why:
 *   1. the per-IP token-submission limit, before anything costly;
 *   2. (sign-up only) SIGNUP_MODE re-checked, so closing sign-ups stops
 *      half-finished ones - nothing below runs, nothing is consumed;
 *   3. the token must look like one of ours;
 *   4. password rules and confirmation, so a typo costs nothing;
 *   5. a READ-ONLY peek: an absent or expired token is `token_invalid` without
 *      paying for a hash;
 *   6. hash the password;
 *   7. only then the consuming `delete ... returning` (single use).
 *
 * Errors redirect with NO fragment. The token is never sent back: the token
 * page keeps it in the page across a same-route navigation.
 */
import { checkPasswordRules, normalisePassword } from "./password";
import { hashToken, looksLikeToken } from "./secret-token";

export type VerifyDeps = {
  ipAllowed(): Promise<boolean>;
  signupMode(): "closed" | "invite";
  peekSignupToken(tokenHash: string): Promise<boolean>;
  hashPassword(password: string): Promise<string>;
  consumeSignupToken(tokenHash: string): Promise<{ email: string; inviteId: string } | null>;
  createUser(input: {
    email: string;
    inviteId: string;
    passwordHash: string;
  }): Promise<
    { userId: string } | { error: "invite_unavailable" | "account_exists" | "email_in_use" }
  >;
  deleteSignupTokensForEmail(email: string): Promise<void>;
};

export type VerifyResult = { to: string; signIn?: { email: string; password: string } };

type Form = { token: string; password: string; confirm: string };

/** Shared steps 3 and 4. Returns an error code, or null to go on. */
function checkForm(form: Form): "token_invalid" | "password_rules" | "password_mismatch" | null {
  if (!looksLikeToken(form.token)) return "token_invalid";
  if (checkPasswordRules(form.password) !== "ok") return "password_rules";
  if (normalisePassword(form.password) !== normalisePassword(form.confirm)) {
    return "password_mismatch";
  }
  return null;
}

export async function completeSignupFlow(
  deps: VerifyDeps,
  form: Form,
): Promise<VerifyResult> {
  if (!(await deps.ipAllowed())) return { to: "/verify?error=rate_limited" };
  if (deps.signupMode() !== "invite") return { to: "/verify?error=signup_closed" };

  const problem = checkForm(form);
  if (problem) return { to: `/verify?error=${problem}` };

  const tokenHash = hashToken(form.token);
  if (!(await deps.peekSignupToken(tokenHash))) return { to: "/verify?error=token_invalid" };

  const passwordHash = await deps.hashPassword(form.password);

  const pending = await deps.consumeSignupToken(tokenHash);
  if (!pending) return { to: "/verify?error=token_invalid" };

  const created = await deps.createUser({
    email: pending.email,
    inviteId: pending.inviteId,
    passwordHash,
  });
  if ("error" in created) {
    return {
      to:
        created.error === "invite_unavailable"
          ? "/verify?error=invite_invalid"
          : "/verify?error=email_in_use",
    };
  }

  await deps.deleteSignupTokensForEmail(pending.email);
  return { to: "/", signIn: { email: pending.email, password: form.password } };
}

export type ResetDeps = {
  ipAllowed(): Promise<boolean>;
  peekResetToken(tokenHash: string): Promise<boolean>;
  hashPassword(password: string): Promise<string>;
  consumeResetToken(tokenHash: string): Promise<{ userId: string } | null>;
  /** Bumps session_version: every existing session ends. */
  setPassword(userId: string, passwordHash: string): Promise<void>;
};

export async function completeResetFlow(deps: ResetDeps, form: Form): Promise<string> {
  if (!(await deps.ipAllowed())) return "/reset/confirm?error=rate_limited";

  const problem = checkForm(form);
  if (problem) return `/reset/confirm?error=${problem}`;

  const tokenHash = hashToken(form.token);
  if (!(await deps.peekResetToken(tokenHash))) return "/reset/confirm?error=token_invalid";

  const passwordHash = await deps.hashPassword(form.password);

  const consumed = await deps.consumeResetToken(tokenHash);
  if (!consumed) return "/reset/confirm?error=token_invalid";

  await deps.setPassword(consumed.userId, passwordHash);
  return "/login?notice=reset_done";
}
