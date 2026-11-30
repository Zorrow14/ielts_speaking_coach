/**
 * Invite codes: 80 random bits shown as XXXX-XXXX-XXXX-XXXX in Crockford
 * base32 (no I, L, O, U, so a code read aloud or copied by hand survives).
 *
 * Only the SHA-256 of the canonical 16 characters is stored. With 80 random
 * bits a code cannot be found by guessing at any useful rate, so a keyed hash
 * would add nothing here (unlike for IPs). The code is shown once, when it is
 * created, and is never logged.
 *
 * The admin screen (Stage 5) calls generateInviteCode(); /signup calls
 * hashInviteCode(). Both go through the same canonical form, which is the
 * whole point of keeping them together.
 */
import { createHash, randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH = 16;

/** Crockford's forgiving reads: O is 0; I and L are 1. U is not in the alphabet. */
const SUBSTITUTIONS: Record<string, string> = { O: "0", I: "1", L: "1" };

/** Upper-cases, drops spaces and hyphens, applies the substitutions. Null if not a code. */
export function canonicaliseInviteCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  const cleaned = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/[OIL]/g, (c) => SUBSTITUTIONS[c]);
  if (cleaned.length !== CODE_LENGTH) return null;
  for (const char of cleaned) if (!ALPHABET.includes(char)) return null;
  return cleaned;
}

export function hashInviteCode(canonical: string): string {
  return createHash("sha256").update(canonical).digest("hex");
}

/** SHA-256 of whatever the visitor typed, or null when it is not even shaped like a code. */
export function hashEnteredInviteCode(input: unknown): string | null {
  const canonical = canonicaliseInviteCode(input);
  return canonical ? hashInviteCode(canonical) : null;
}

export function formatInviteCode(canonical: string): string {
  return canonical.match(/.{4}/g)!.join("-");
}

/** A fresh code. `display` is shown once; only `codeHash` is stored. */
export function generateInviteCode(): { display: string; codeHash: string } {
  // 16 chars x 5 bits = 80 bits; each random byte contributes its low 5 bits.
  const bytes = randomBytes(CODE_LENGTH);
  let canonical = "";
  for (const byte of bytes) canonical += ALPHABET[byte & 31];
  return { display: formatInviteCode(canonical), codeHash: hashInviteCode(canonical) };
}
