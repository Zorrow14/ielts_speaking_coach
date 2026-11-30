/**
 * Password hashing with node:crypto scrypt (no dependency).
 *
 * - The ASYNC scrypt only. A synchronous one would block the event loop for
 *   the whole hash while other requests wait.
 * - Per-user random 16-byte salt, 64-byte derived key.
 * - Parameters live in the stored string, so raising them later does not
 *   invalidate old hashes: `scrypt$<logN>$<r>$<p>$<salt b64>$<hash b64>`.
 * - Starting parameters N=2^16, r=8, p=2 (about 64 MiB). That is below Node's
 *   default maxmem (32 MiB), so maxmem is passed explicitly.
 * - Passwords are NFKC-normalised and counted in code points, 10 to 128.
 *   No composition rules.
 * - Comparison is constant-time (timingSafeEqual over equal-length buffers).
 * - A fixed DUMMY_HASH lets the login path do the same amount of work for an
 *   email with no account as for one with, so timing does not reveal which.
 *
 * A password is never logged, thrown in an error message, or returned.
 * Callers must consume their rate limits BEFORE calling these.
 */
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const SCRYPT_PARAMS = { logN: 16, r: 8, p: 2 } as const;
const SALT_BYTES = 16;
const KEY_BYTES = 64;

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

/** Bounds on parameters read from a stored string, so a corrupt row cannot ask for gigabytes. */
const MAX_LOG_N = 17;
const MAX_R = 8;
const MAX_P = 4;
/** Hard cap on memory a stored hash may demand (the bounds above need about 129 MiB). */
const MAX_MAXMEM = 160 * 1024 * 1024;

export type ScryptParams = { logN: number; r: number; p: number };

export function normalisePassword(password: string): string {
  return password.normalize("NFKC");
}

export type PasswordCheck = "ok" | "too_short" | "too_long";

/** Length in characters (code points) after NFKC normalisation. */
export function checkPasswordRules(password: string): PasswordCheck {
  const length = [...normalisePassword(password)].length;
  if (length < MIN_PASSWORD_LENGTH) return "too_short";
  if (length > MAX_PASSWORD_LENGTH) return "too_long";
  return "ok";
}

function maxmemFor({ logN, r, p }: ScryptParams): number {
  const N = 2 ** logN;
  return 128 * r * (N + p + 1) + 1024 * 1024;
}

function derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const N = 2 ** params.logN;
  return new Promise((resolve, reject) => {
    scrypt(
      normalisePassword(password),
      salt,
      KEY_BYTES,
      { N, r: params.r, p: params.p, maxmem: maxmemFor(params) },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

export function formatHash(params: ScryptParams, salt: Buffer, key: Buffer): string {
  return [
    "scrypt",
    params.logN,
    params.r,
    params.p,
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$");
}

export type ParsedHash = { params: ScryptParams; salt: Buffer; key: Buffer };

/** Null for anything that is not a well-formed, bounded scrypt string. */
export function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [logN, r, p] = [parts[1], parts[2], parts[3]].map((v) =>
    /^\d{1,3}$/.test(v) ? Number(v) : NaN,
  );
  if (!Number.isInteger(logN) || logN < 1 || logN > MAX_LOG_N) return null;
  if (!Number.isInteger(r) || r < 1 || r > MAX_R) return null;
  if (!Number.isInteger(p) || p < 1 || p > MAX_P) return null;
  if (maxmemFor({ logN, r, p }) > MAX_MAXMEM) return null;
  const salt = Buffer.from(parts[4], "base64");
  const key = Buffer.from(parts[5], "base64");
  if (salt.length < 8 || key.length < 16) return null;
  return { params: { logN, r, p }, salt, key };
}

/** Hashes a password that already passed checkPasswordRules. Throws if it did not. */
export async function hashPassword(
  password: string,
  params: ScryptParams = SCRYPT_PARAMS,
): Promise<string> {
  if (checkPasswordRules(password) !== "ok") {
    throw new RangeError("Password does not meet the length rules.");
  }
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, params);
  return formatHash(params, salt, key);
}

/**
 * True only for the right password. A malformed stored value is simply false.
 * Does not enforce the length rules: an over-long guess cannot match anyway.
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const candidate = await derive(password, parsed.salt, parsed.params);
  return (
    candidate.length === parsed.key.length && timingSafeEqual(candidate, parsed.key)
  );
}

/**
 * A well-formed hash of a password nobody knows, with the CURRENT parameters,
 * so verifying against it costs the same as a real verification. Nothing can
 * match it: the key bytes are not the output of scrypt over any known input.
 */
export const DUMMY_HASH = formatHash(
  SCRYPT_PARAMS,
  Buffer.from("0123456789abcdef"),
  Buffer.alloc(KEY_BYTES, 0x5a),
);
