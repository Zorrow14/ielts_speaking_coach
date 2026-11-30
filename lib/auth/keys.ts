/**
 * Keys derived from AUTH_SECRET, and what is built on them.
 *
 * One secret, many purposes: each purpose gets its own key by HKDF with a
 * distinct label, so a value sealed for one purpose is worthless for another.
 *
 *   "limit-key-v1"    HMAC of IPs and emails for the rate-limit tables
 *   "cookie-invite-v1" the sealed invite cookie
 *   "cookie-link-v1"   the sealed link-intent cookie
 *
 * keyHash: a keyed hash, not a plain SHA-256. There are only about 4 billion
 * IPv4 addresses, so a plain hash of one could be reversed by trying them all;
 * without the key an HMAC cannot be. The raw value is never stored or logged.
 *
 * seal/open: a small signed (not encrypted) envelope for cookies. The content
 * is opaque ids and an expiry, nothing secret; what matters is that it cannot
 * be forged or moved between purposes. open() checks, in order: size, shape,
 * the MAC in constant time, the purpose field, then the expiry.
 */
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

export const KEY_LABELS = {
  limit: "limit-key-v1",
  invite: "cookie-invite-v1",
  link: "cookie-link-v1",
} as const;

export type SealPurpose = "invite" | "link";

const HKDF_SALT = "ielts-speaking-coach/auth-keys";
const MAX_SEALED_LENGTH = 2048;

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET is not set.");
  return value;
}

/** A 32-byte key for one label. Cheap enough to derive per call. */
export function deriveKey(label: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret(), HKDF_SALT, label, 32));
}

/** HMAC-SHA256 hex of `value`, namespaced by `scope`. Lower-case emails first. */
export function keyHash(scope: string, value: string): string {
  return createHmac("sha256", deriveKey(KEY_LABELS.limit))
    .update(scope)
    .update("\u0000")
    .update(value)
    .digest("hex");
}

export type SealedPayload = Record<string, string | number | boolean>;

/** How long each sealed value lives, in seconds. */
export const SEAL_TTL_SECONDS: Record<SealPurpose, number> = {
  invite: 15 * 60,
  link: 10 * 60,
};

const b64u = (buffer: Buffer) => buffer.toString("base64url");

function mac(purpose: SealPurpose, body: string): Buffer {
  return createHmac("sha256", deriveKey(KEY_LABELS[purpose])).update(body).digest();
}

/**
 * `body.mac`, both base64url. `purpose` and `exp` (epoch seconds) are added to
 * the payload; a payload may not set them itself.
 */
export function seal(
  purpose: SealPurpose,
  payload: SealedPayload,
  options: { now?: number; ttlSeconds?: number } = {},
): string {
  if ("purpose" in payload || "exp" in payload) {
    throw new Error("payload may not set purpose or exp");
  }
  const now = options.now ?? Date.now();
  const ttl = options.ttlSeconds ?? SEAL_TTL_SECONDS[purpose];
  const body = b64u(
    Buffer.from(
      JSON.stringify({ ...payload, purpose, exp: Math.floor(now / 1000) + ttl }),
    ),
  );
  return `${body}.${b64u(mac(purpose, body))}`;
}

/** The payload (without purpose and exp), or null for anything not valid. */
export function open<T extends SealedPayload = SealedPayload>(
  purpose: SealPurpose,
  value: string | undefined | null,
  now: number = Date.now(),
): T | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_SEALED_LENGTH) {
    return null;
  }
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [body, tag] = parts;

  let given: Buffer;
  try {
    given = Buffer.from(tag, "base64url");
  } catch {
    return null;
  }
  const expected = mac(purpose, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const { purpose: p, exp, ...rest } = parsed as Record<string, unknown>;
  if (p !== purpose) return null;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp * 1000 <= now) return null;
  return rest as T;
}
