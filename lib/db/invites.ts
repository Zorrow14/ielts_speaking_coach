/**
 * Invites (MULTI_USER.md section 2). No user_id by design (section 9): the
 * table belongs to the system and is reached only through admin actions and
 * the sign-up path. Only the code's SHA-256 is ever stored or returned.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./index";

type Row = Record<string, unknown>;

/** The actor check, in the WHERE clause of every admin-only statement. */
const isEnabledAdmin = (adminId: string) => sql`exists (
  select 1 from users where id = ${adminId} and role = 'admin' and disabled_at is null
)`;

export type InviteStatus = "active" | "expired" | "used_up" | "revoked";

export type InviteRow = {
  id: string;
  label: string | null;
  maxUses: number;
  usedCount: number;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  status: InviteStatus;
};

/** Null when the actor is not an enabled admin (nothing is written). */
export async function createInvite(
  adminId: string,
  i: { codeHash: string; maxUses: number; expiresAt: Date; label: string | null },
): Promise<{ id: string } | null> {
  const db = getDb();
  const result = await db.execute(sql`
    insert into invites (code_hash, created_by, label, max_uses, expires_at)
    select ${i.codeHash}, ${adminId}::uuid, ${i.label}::text, ${i.maxUses}::int, ${i.expiresAt.toISOString()}::timestamptz
    where ${isEnabledAdmin(adminId)}
    returning id
  `);
  const row = result.rows[0] as Row | undefined;
  return row ? { id: String(row.id) } : null;
}

/** Valid right now? Read-only: redemption happens in createUserWithAccount. */
export async function checkInvite(
  codeHash: string,
): Promise<{ inviteId: string } | null> {
  const db = getDb();
  const result = await db.execute(sql`
    select id from invites
    where code_hash = ${codeHash}
      and revoked_at is null
      and expires_at > now()
      and used_count < max_uses
    limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  return row ? { inviteId: String(row.id) } : null;
}

/** Newest first. Never returns the code hash. Empty for a non-admin actor. */
export async function listInvites(
  adminId: string,
  limit = 200,
): Promise<InviteRow[]> {
  const db = getDb();
  const result = await db.execute(sql`
    select id, label, max_uses, used_count, expires_at, revoked_at, created_at,
      case
        when revoked_at is not null then 'revoked'
        when expires_at <= now() then 'expired'
        when used_count >= max_uses then 'used_up'
        else 'active'
      end as status
    from invites
    where ${isEnabledAdmin(adminId)}
    order by created_at desc
    limit ${limit}
  `);
  return (result.rows as Row[]).map((r) => ({
    id: String(r.id),
    label: r.label === null ? null : String(r.label),
    maxUses: Number(r.max_uses),
    usedCount: Number(r.used_count),
    expiresAt: new Date(r.expires_at as string),
    revokedAt: r.revoked_at === null ? null : new Date(r.revoked_at as string),
    createdAt: new Date(r.created_at as string),
    status: r.status as InviteStatus,
  }));
}

export async function revokeInvite(
  adminId: string,
  inviteId: string,
): Promise<boolean> {
  const db = getDb();
  const result = await db.execute(sql`
    update invites set revoked_at = coalesce(revoked_at, now())
    where id = ${inviteId} and ${isEnabledAdmin(adminId)}
    returning id
  `);
  return result.rows.length > 0;
}

export async function clearInviteLabel(
  adminId: string,
  inviteId: string,
): Promise<boolean> {
  const db = getDb();
  const result = await db.execute(sql`
    update invites set label = null
    where id = ${inviteId} and ${isEnabledAdmin(adminId)}
    returning id
  `);
  return result.rows.length > 0;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read-only: is this invite id usable right now? For the sign-up flow, which
 * holds the id from a sealed cookie. Not admin-gated, like checkInvite. A
 * malformed id returns false without querying, so no driver text can leak.
 */
export async function checkInviteById(inviteId: string): Promise<boolean> {
  if (!UUID.test(inviteId)) return false;
  const db = getDb();
  const result = await db.execute(sql`
    select 1 from invites
    where id = ${inviteId}::uuid
      and revoked_at is null
      and expires_at > now()
      and used_count < max_uses
    limit 1
  `);
  return result.rows.length > 0;
}
