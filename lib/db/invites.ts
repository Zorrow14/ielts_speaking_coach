/**
 * Invites (MULTI_USER.md section 2). No user_id by design (section 9): the
 * table belongs to the system and is reached only through admin actions and
 * the sign-up path. Only the code's SHA-256 is ever stored or returned.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./index";

type Row = Record<string, unknown>;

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

export async function createInvite(
  adminId: string,
  i: { codeHash: string; maxUses: number; expiresAt: Date; label: string | null },
): Promise<{ id: string }> {
  const db = getDb();
  const result = await db.execute(sql`
    insert into invites (code_hash, created_by, label, max_uses, expires_at)
    values (${i.codeHash}, ${adminId}, ${i.label}, ${i.maxUses}, ${i.expiresAt.toISOString()}::timestamptz)
    returning id
  `);
  const row = result.rows[0] as Row | undefined;
  if (!row) throw new Error("Could not create the invite.");
  return { id: String(row.id) };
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

/** Newest first. Never returns the code hash. */
export async function listInvites(limit = 200): Promise<InviteRow[]> {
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

export async function revokeInvite(inviteId: string): Promise<boolean> {
  const db = getDb();
  const result = await db.execute(sql`
    update invites set revoked_at = coalesce(revoked_at, now())
    where id = ${inviteId}
    returning id
  `);
  return result.rows.length > 0;
}

export async function clearInviteLabel(inviteId: string): Promise<boolean> {
  const db = getDb();
  const result = await db.execute(sql`
    update invites set label = null where id = ${inviteId} returning id
  `);
  return result.rows.length > 0;
}
