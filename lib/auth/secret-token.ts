/**
 * One-time tokens for email links (sign-up verification and password reset).
 *
 * 256 random bits. Only the SHA-256 is stored, so a database read cannot be
 * turned into a working link. A token is not a secret that needs a keyed hash:
 * 256 random bits cannot be guessed or enumerated.
 */
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_BYTES = 32;
/** base64url of 32 bytes. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const SIGNUP_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** True for something that could be a token we issued. Cheap pre-check only. */
export function looksLikeToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

/**
 * The absolute base for links in emails, from APP_BASE_URL only. Never from a
 * request header: a forged Host header would otherwise put an attacker's
 * domain in a real reset email. Null when unset or not http(s), or not https on VERCEL_ENV=production.
 */
export function appBaseUrl(
  raw: string | undefined = process.env.APP_BASE_URL,
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    // On production a link must not carry a token over plain http: treat the
    // setting as unset, so no link is sent at all.
    if (vercelEnv === "production" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}
