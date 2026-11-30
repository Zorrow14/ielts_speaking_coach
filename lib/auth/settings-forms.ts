/**
 * The decisions behind the Settings server actions (MULTI_USER.md 11d), pure or
 * with injected dependencies so the ORDER is unit tested (the token-flows.ts
 * pattern). The actions only read the form, wire the real dependencies and
 * redirect.
 *
 * Change password, in order, and why:
 *   1. not a password account                  -> invalid_input
 *   2. rules, then confirmation                -> password_rules, password_mismatch
 *      (cheap, independent of the stored hash, so a typo leaks nothing and
 *      spends no login attempt)
 *   3. the three login limits (pair, account, IP; the same scopes and keys as
 *      /login, so a guessing loop here shares the budget with sign-in)
 *                                              -> rate_limited
 *   4. verify `current` against the stored hash (no stored hash -> invalid_input;
 *      wrong -> password_wrong)
 *   5. hash, save with setPasswordIfUnchanged(verified hash) (bumps
 *      session_version, deletes reset tokens), sign out. If the compare-and-set
 *      matched nothing: try_again, no sign-out.
 * The order rules -> limits -> verify is intentional: limits are taken before
 * the hash is read or verified.
 * Nothing costly (scrypt) happens before step 3, and nothing here logs a value.
 */
import { checkPasswordRules, normalisePassword } from "./password";

export type LinkProvider = "github" | "google";
const LINK_PROVIDERS: readonly LinkProvider[] = ["github", "google"];

type Env = Record<string, string | undefined>;

function isSet(value: string | undefined): boolean {
  return typeof value === "string" && value.trim() !== "";
}

/** Providers whose BOTH env vars are set and that are not already a method, in a fixed order. */
export function computeLinkable(
  methods: ReadonlyArray<{ provider: string }>,
  env: Env = process.env,
): LinkProvider[] {
  const configured: Record<LinkProvider, boolean> = {
    github: isSet(env.AUTH_GITHUB_ID) && isSet(env.AUTH_GITHUB_SECRET),
    google: isSet(env.AUTH_GOOGLE_ID) && isSet(env.AUTH_GOOGLE_SECRET),
  };
  const linked = new Set(methods.map((m) => m.provider));
  return LINK_PROVIDERS.filter((p) => configured[p] && !linked.has(p));
}

/** The form's provider, only if it is currently linkable. Never trusts the form beyond that. */
export function parseLinkProvider(
  raw: unknown,
  linkable: readonly LinkProvider[],
): LinkProvider | null {
  if (typeof raw !== "string") return null;
  const found = linkable.find((p) => p === raw);
  return found ?? null;
}

/** Only exactly "/" or "/practice"; anything else (including lookalikes) is "/". */
export function parseReturnTo(raw: unknown): "/" | "/practice" {
  return raw === "/practice" ? "/practice" : "/";
}

/** Trimmed, case-insensitive equality with the account email. Empty never matches. */
export function confirmEmailMatches(input: unknown, accountEmail: string): boolean {
  if (typeof input !== "string") return false;
  const given = input.trim().toLowerCase();
  return given !== "" && given === accountEmail.trim().toLowerCase();
}

export type ChangePasswordInput = {
  hasPassword: boolean;
  current: string;
  password: string;
  confirm: string;
};

export type ChangePasswordDeps = {
  /** The three login limits. Throws on a database failure (fails closed). */
  limitsAllowed(): Promise<boolean>;
  getHash(): Promise<string | null>;
  verify(password: string, hash: string): Promise<boolean>;
  hash(password: string): Promise<string>;
  /**
   * Compare-and-set: writes only if the stored hash is still `expectedHash`
   * (the one that was verified). False means a concurrent reset or change won.
   */
  save(expectedHash: string, newHash: string): Promise<boolean>;
};

export type ChangePasswordResult = { to: string; signOut?: true };

export async function runChangePassword(
  deps: ChangePasswordDeps,
  input: ChangePasswordInput,
): Promise<ChangePasswordResult> {
  if (!input.hasPassword || input.current === "") {
    return { to: "/settings?error=invalid_input" };
  }
  if (checkPasswordRules(input.password) !== "ok") {
    return { to: "/settings?error=password_rules" };
  }
  if (normalisePassword(input.password) !== normalisePassword(input.confirm)) {
    return { to: "/settings?error=password_mismatch" };
  }
  if (!(await deps.limitsAllowed())) return { to: "/settings?error=rate_limited" };

  const stored = await deps.getHash();
  if (stored === null) return { to: "/settings?error=invalid_input" };
  if (!(await deps.verify(input.current, stored))) {
    return { to: "/settings?error=password_wrong" };
  }

  const saved = await deps.save(stored, await deps.hash(input.password));
  // False: a concurrent reset or change won. Nothing changed, so no sign-out.
  if (!saved) return { to: "/settings?error=try_again" };
  return { to: "/login?error=password_changed", signOut: true };
}
