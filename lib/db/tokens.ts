/**
 * Sign-up and password-reset tokens. Only SHA-256 hashes are stored. A token
 * is single-use because consuming it is `delete ... returning`.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./index";

type Row = Record<string, unknown>;

/** Inserts a pending sign-up and prunes expired ones in the same statement. */
export async function createSignupToken(t: {
  tokenHash: string;
  email: string;
  inviteId: string;
  expiresAt: Date;
}): Promise<void> {
  const db = getDb();
  await db.execute(sql`
    with pruned as (
      delete from signup_tokens where expires_at < now()
    )
    insert into signup_tokens (token_hash, email, invite_id, expires_at)
    values (${t.tokenHash}, ${t.email.toLowerCase()}, ${t.inviteId}, ${t.expiresAt.toISOString()}::timestamptz)
  `);
}

export async function consumeSignupToken(
  tokenHash: string,
): Promise<{ email: string; inviteId: string } | null> {
  const db = getDb();
  const result = await db.execute(sql`
    delete from signup_tokens
    where token_hash = ${tokenHash} and expires_at > now()
    returning email, invite_id
  `);
  const row = result.rows[0] as Row | undefined;
  return row
    ? { email: String(row.email), inviteId: String(row.invite_id) }
    : null;
}

export async function deleteSignupTokensForEmail(email: string): Promise<void> {
  const db = getDb();
  await db.execute(sql`
    delete from signup_tokens where lower(email) = ${email.toLowerCase()}
  `);
}

/** Issuing a reset token deletes that user's older ones in the same statement. */
export async function createResetToken(
  userId: string,
  tokenHash: string,
  expiresAt: Date,
): Promise<void> {
  const db = getDb();
  await db.execute(sql`
    with older as (
      delete from password_reset_tokens where user_id = ${userId}
    )
    insert into password_reset_tokens (user_id, token_hash, expires_at)
    values (${userId}, ${tokenHash}, ${expiresAt.toISOString()}::timestamptz)
  `);
}

export async function consumeResetToken(
  tokenHash: string,
): Promise<{ userId: string } | null> {
  const db = getDb();
  const result = await db.execute(sql`
    delete from password_reset_tokens
    where token_hash = ${tokenHash} and expires_at > now()
    returning user_id
  `);
  const row = result.rows[0] as Row | undefined;
  return row ? { userId: String(row.user_id) } : null;
}

/**
 * Read-only: is there a live sign-up token with this hash? Consumes nothing,
 * so a caller can reject a random token before spending a password hash.
 */
export async function peekSignupToken(tokenHash: string): Promise<boolean> {
  if (!tokenHash) throw new Error("A token hash is required.");
  const db = getDb();
  const result = await db.execute(sql`
    select 1 from signup_tokens
    where token_hash = ${tokenHash} and expires_at > now()
    limit 1
  `);
  return result.rows.length > 0;
}

/** Read-only twin of peekSignupToken for password reset tokens. */
export async function peekResetToken(tokenHash: string): Promise<boolean> {
  if (!tokenHash) throw new Error("A token hash is required.");
  const db = getDb();
  const result = await db.execute(sql`
    select 1 from password_reset_tokens
    where token_hash = ${tokenHash} and expires_at > now()
    limit 1
  `);
  return result.rows.length > 0;
}
