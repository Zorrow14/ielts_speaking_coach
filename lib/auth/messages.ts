/**
 * Every message the auth pages can show, keyed by the code that travels in
 * `?error=` or `?notice=`. Shared by the server actions (which pick a code) and
 * the pages (which render the text), so the two cannot drift.
 *
 * Only these keys are ever rendered. Anything else - a typo, a hand-edited URL,
 * Auth.js's own error names such as "AccessDenied" - falls back to the
 * `credentials` text for errors and to nothing for notices, so a crafted link
 * can neither inject text nor reveal which codes exist.
 *
 * Deliberately no message names an email, an invite or a provider account, and
 * none says which of two checks failed.
 */

export const ERROR_MESSAGES = {
  credentials: "Email or password is incorrect.",
  disabled: "This account is disabled.",
  ended: "Your session has ended. Please sign in again.",
  password_changed: "Your password was changed. Sign in with the new one.",
  rate_limited: "Too many attempts from this network. Please try again later.",
  invite_required: "You need an invite code to create an account.",
  invite_invalid: "That invite code is not valid.",
  signup_closed: "Sign-ups are closed right now.",
  email_in_use:
    "This email already has an account. Sign in with the method you used before, then add Google in Settings.",
  no_email:
    "Your sign-in provider did not share an email address, so an account cannot be created.",
  maintenance: "The app is paused for maintenance. Your data is safe.",
  token_invalid:
    "This link has expired or has already been used. Request a new one.",
  password_rules: "Choose a password of 10 to 128 characters.",
  password_mismatch: "The two passwords do not match.",
  // Not in MULTI_USER.md 11/11a; added because an outage must not read as a
  // wrong password, and a mistyped address needs a reply that does not depend
  // on whether the address has an account.
  unavailable: "Something went wrong on our side. Please try again in a moment.",
  email_invalid: "Enter a valid email address.",
} as const;

export const NOTICE_MESSAGES = {
  signup_sent:
    "Check your inbox. If that address can be used, we have sent a link to finish creating your account.",
  reset_sent:
    "Check your inbox. If a password account exists for that address, we have sent a link to reset it.",
  reset_done: "Your password was changed. Sign in with the new one.",
  account_deleted: "Your account and all its data were deleted.",
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;
export type NoticeCode = keyof typeof NOTICE_MESSAGES;

const has = (table: object, key: string) =>
  Object.prototype.hasOwnProperty.call(table, key);

export function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === "string" && has(ERROR_MESSAGES, code);
}

export function isNoticeCode(code: unknown): code is NoticeCode {
  return typeof code === "string" && has(NOTICE_MESSAGES, code);
}

/**
 * The text for a code, or null when there is nothing to show.
 *
 *   error, known    -> its text
 *   error, unknown  -> the `credentials` text (an unknown code never renders raw)
 *   error, absent   -> null
 *   notice, unknown -> null
 */
export function messageFor(
  kind: "error" | "notice",
  code: string | string[] | undefined,
): string | null {
  const value = Array.isArray(code) ? code[0] : code;
  if (typeof value !== "string" || value === "") return null;
  if (kind === "error") {
    return isErrorCode(value) ? ERROR_MESSAGES[value] : ERROR_MESSAGES.credentials;
  }
  return isNoticeCode(value) ? NOTICE_MESSAGES[value] : null;
}

const ADMIN_ERRORS = {
  not_found: "That item was not found, or you cannot change it.",
  invalid_input: "That request was not valid. Check the values and try again.",
} as const;

const ADMIN_NOTICES = {
  invite_revoked: "Invite revoked. It can no longer be used.",
  label_cleared: "Label cleared.",
  user_disabled: "Account disabled. Any open sessions have ended.",
  user_enabled: "Account enabled.",
} as const;

/** Admin page text. Unlike messageFor, an unknown code is always null, error or notice. */
export function adminMessageFor(
  kind: "error" | "notice",
  code: string | undefined,
): string | null {
  if (typeof code !== "string" || code === "") return null;
  const table: Record<string, string> = kind === "error" ? ADMIN_ERRORS : ADMIN_NOTICES;
  return has(table, code) ? table[code] : null;
}

const SETTINGS_ERRORS = {
  rate_limited: "Too many attempts. Please try again later.",
  password_wrong: "Your current password is not correct.",
  password_rules: "Choose a password of 10 to 128 characters.",
  password_mismatch: "The two passwords do not match.",
  confirm_mismatch: "The email you typed does not match your account email. Nothing was deleted.",
  last_admin: "You are the last admin, so this account cannot be deleted. Make another admin first.",
  try_again: "Something changed at the same time, so nothing was changed. Please try again.",
  invalid_input: "That request was not valid. Check the values and try again.",
} as const;

const PROVIDER_NAMES = { github: "GitHub", google: "Google" } as const;

const first = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : Array.isArray(value) && typeof value[0] === "string" ? value[0] : undefined;

/**
 * The one message /settings shows, or null. Order: error, link_error, linked,
 * notice. Only the listed codes ever render; anything else is null, so a crafted
 * link can neither inject text nor reveal which codes exist.
 */
export function settingsMessageFor(params: {
  notice?: string | string[];
  error?: string | string[];
  linked?: string | string[];
  link_error?: string | string[];
}): { kind: "error" | "notice"; text: string } | null {
  const error = first(params.error);
  if (error !== undefined && has(SETTINGS_ERRORS, error)) {
    return { kind: "error", text: SETTINGS_ERRORS[error as keyof typeof SETTINGS_ERRORS] };
  }
  const linkError = first(params.link_error);
  const linked = first(params.linked);
  const provider =
    linked !== undefined && has(PROVIDER_NAMES, linked)
      ? PROVIDER_NAMES[linked as keyof typeof PROVIDER_NAMES]
      : "GitHub or Google";
  if (linkError === "elsewhere") {
    return { kind: "error", text: `That ${provider} account is already linked to a different account here.` };
  }
  if (linkError === "provider_taken") {
    return { kind: "error", text: `You already have a ${provider} account linked.` };
  }
  if (linked !== undefined && has(PROVIDER_NAMES, linked)) {
    return { kind: "notice", text: `${PROVIDER_NAMES[linked as keyof typeof PROVIDER_NAMES]} is now linked to your account.` };
  }
  return null;
}
