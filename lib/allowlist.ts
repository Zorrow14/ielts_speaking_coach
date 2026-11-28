/**
 * Who may sign in. The single-user lock, as a pure function.
 *
 * Preferred: ALLOWED_GITHUB_IDS, a comma-separated list of GitHub NUMERIC
 * account ids (https://api.github.com/users/<login> → "id"). The id is
 * assigned by GitHub when the account is created and never changes. Unlike
 * the login it cannot be renamed, and unlike the email it cannot be edited
 * by the account holder.
 *
 * Deprecated fallback: ALLOWED_EMAILS. The email Auth.js reports is the
 * account's PUBLIC profile email when one is set (GitHub only lets a verified
 * address be public). When none is set, @auth/core's GitHub provider takes
 * `emails.find(e => e.primary) ?? emails[0]` from /user/emails WITHOUT
 * checking `verified`. So an email allowlist trusts an address GitHub has not
 * necessarily verified. That is why it is deprecated rather than kept as an
 * equal option.
 *
 * Rules, in order:
 *
 *   1. ALLOWED_GITHUB_IDS non-empty  → allow only if String(profile.id) is
 *      listed. Email is ignored entirely, even if ALLOWED_EMAILS is also set.
 *   2. else ALLOWED_EMAILS non-empty → the old email check, plus a
 *      deprecation warning for the log.
 *   3. else                          → deny. Fails closed.
 *
 * Never logs: the caller logs `logLine`, which names the mode and the outcome
 * only - no id, no email, no profile.
 */

export type AllowlistEnv = {
  /** process.env.ALLOWED_GITHUB_IDS, raw. */
  allowedGithubIds: string | undefined;
  /** process.env.ALLOWED_EMAILS, raw. */
  allowedEmails: string | undefined;
};

/** The two fields of a GitHub profile this decision reads. */
export type AllowlistProfile = {
  id?: unknown;
  email?: unknown;
} | null | undefined;

export type AllowlistMode = "github_id" | "email" | "none";

export type AllowlistDecision = {
  allowed: boolean;
  mode: AllowlistMode;
  /** One line, safe to log: mode and outcome, never an identifier. */
  logLine: string;
  /** Set when the deprecated email allowlist decided. */
  deprecationWarning?: string;
};

const NUMERIC_ID = /^\d+$/;

/** Canonical form of a GitHub id: digits only, no leading zeros. */
function canonicalId(value: string): string | null {
  const trimmed = value.trim();
  if (!NUMERIC_ID.test(trimmed)) return null;
  return trimmed.replace(/^0+(?=\d)/, "");
}

/**
 * Parses ALLOWED_GITHUB_IDS. Entries that are not purely numeric (a login
 * such as "Zorrow14" pasted by mistake) are dropped, not matched loosely.
 */
export function parseGithubIds(raw: string | undefined): {
  ids: string[];
  invalid: number;
} {
  const entries = (raw ?? "").split(",").map((e) => e.trim()).filter(Boolean);
  const ids: string[] = [];
  let invalid = 0;
  for (const entry of entries) {
    const id = canonicalId(entry);
    if (id === null) invalid += 1;
    else ids.push(id);
  }
  return { ids, invalid };
}

export function parseEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** GitHub sends the id as a number; accept a numeric string too. */
function profileId(profile: AllowlistProfile): string | null {
  const id = profile?.id;
  if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return String(id);
  if (typeof id === "string") return canonicalId(id);
  return null;
}

export const EMAIL_ALLOWLIST_DEPRECATION =
  "Sign-in allowlist: ALLOWED_EMAILS is deprecated because the email GitHub reports is not always verified. Set ALLOWED_GITHUB_IDS.";

export function decideSignIn(
  profile: AllowlistProfile,
  env: AllowlistEnv,
): AllowlistDecision {
  // Rule 1: the variable being SET (non-blank) selects id mode, even if every
  // entry in it is invalid. Falling back to email because of a typo in the
  // stronger setting would silently downgrade the lock.
  if ((env.allowedGithubIds ?? "").trim() !== "") {
    const { ids, invalid } = parseGithubIds(env.allowedGithubIds);
    const id = profileId(profile);
    const allowed = id !== null && ids.includes(id);
    const invalidNote =
      invalid > 0 ? ` (${invalid} non-numeric entr${invalid === 1 ? "y" : "ies"} in ALLOWED_GITHUB_IDS ignored)` : "";
    return {
      allowed,
      mode: "github_id",
      logLine: allowed
        ? `Sign-in allowed by GitHub id allowlist.${invalidNote}`
        : ids.length === 0
          ? `Sign-in refused: ALLOWED_GITHUB_IDS contains no valid numeric id.${invalidNote}`
          : `Sign-in refused: GitHub id not in ALLOWED_GITHUB_IDS.${invalidNote}`,
    };
  }

  // Rule 2: the deprecated email list.
  const emails = parseEmails(env.allowedEmails);
  if (emails.length > 0) {
    const raw = profile?.email;
    const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    const allowed = email !== "" && emails.includes(email);
    return {
      allowed,
      mode: "email",
      logLine: allowed
        ? "Sign-in allowed by email allowlist."
        : "Sign-in refused: email not in ALLOWED_EMAILS.",
      deprecationWarning: EMAIL_ALLOWLIST_DEPRECATION,
    };
  }

  // Rule 3: nothing configured. Nobody gets in.
  return {
    allowed: false,
    mode: "none",
    logLine:
      "Sign-in refused: neither ALLOWED_GITHUB_IDS nor ALLOWED_EMAILS is set, so no account is permitted.",
  };
}
