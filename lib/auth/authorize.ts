/**
 * The order of operations in the credentials login, with its dependencies
 * injected so the order itself is unit tested (the email-flows.ts pattern).
 * auth.ts wires the real ones and turns the outcome into the thrown
 * CredentialsSignin Auth.js expects.
 *
 *   1. consume the pair, account and IP limits FIRST: before any lookup and
 *      before any hashing, so a flood cannot exhaust memory with scrypt;
 *   2. look the user up (verified email and a password only);
 *   3. ALWAYS verify a password: against the stored hash, or against the dummy
 *      hash when there is no user, so the work is the same either way;
 *   4. every failure, including a refused limit, is the same outcome:
 *      "credentials". `disabled` only after the CORRECT password.
 *      `unavailable` is our own fault (a thrown error) and says nothing about
 *      the account.
 */
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PASSWORD_INPUT = 1024;

export type AuthorizeDeps = {
  consumeLoginLimits(email: string, ip: string | null): Promise<boolean>;
  findCredentialsUser(
    email: string,
  ): Promise<{ userId: string; passwordHash: string; disabledAt: Date | null } | null>;
  verifyPassword(password: string, stored: string): Promise<boolean>;
  dummyHash: string;
};

export type AuthorizeOutcome =
  | { ok: true; userId: string }
  | { ok: false; code: "credentials" | "disabled" | "unavailable"; error?: unknown };

export async function runAuthorize(
  deps: AuthorizeDeps,
  input: { email: unknown; password: unknown; ip: string | null },
): Promise<AuthorizeOutcome> {
  try {
    const email = typeof input.email === "string" ? input.email.trim() : "";
    const password = typeof input.password === "string" ? input.password : "";

    const allowed = await deps.consumeLoginLimits(email.slice(0, MAX_EMAIL_LENGTH), input.ip);
    if (!allowed) return { ok: false, code: "credentials" };

    const plausible =
      email.length > 0 &&
      email.length <= MAX_EMAIL_LENGTH &&
      password.length > 0 &&
      password.length <= MAX_PASSWORD_INPUT;

    const user = plausible ? await deps.findCredentialsUser(email) : null;
    const correct = await deps.verifyPassword(
      plausible ? password : "x",
      user?.passwordHash ?? deps.dummyHash,
    );

    if (!user || !correct || !plausible) return { ok: false, code: "credentials" };
    if (user.disabledAt) return { ok: false, code: "disabled" };
    return { ok: true, userId: user.userId };
  } catch (error) {
    return { ok: false, code: "unavailable", error };
  }
}
