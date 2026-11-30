/**
 * Admin reads and writes. Admins manage accounts, never practice data: this
 * file must not import or name the answer, feedback, mistake or notebook
 * tables (a structure test enforces it).
 */
import { sql } from "drizzle-orm";
import { getDb } from "./index";

/**
 * Disables or enables a user and bumps session_version, so re-enabling does
 * not revive old sessions. Refuses the acting admin (`id <> adminId` is in the
 * WHERE clause), refuses any admin as the target (so two admins can never
 * disable each other), and refuses unless the actor is an enabled admin.
 * False when nothing matched.
 */
export async function setUserDisabled(
  adminId: string,
  targetUserId: string,
  disabled: boolean,
): Promise<boolean> {
  const db = getDb();
  const result = await db.execute(sql`
    update users
    set disabled_at = case when ${disabled}::boolean then coalesce(disabled_at, now()) else null end,
        session_version = session_version + 1
    where id = ${targetUserId}
      and id <> ${adminId}
      and role <> 'admin'
      and (disabled_at is not null) <> ${disabled}::boolean
      and exists (
        select 1 from users a
        where a.id = ${adminId} and a.role = 'admin' and a.disabled_at is null
      )
    returning id
  `);
  return result.rows.length > 0;
}

export type AdminUserRow = {
  id: string;
  email: string;
  emailVerified: boolean;
  role: "user" | "admin";
  createdAt: Date;
  lastActiveAt: Date | null;
  providers: Array<"github" | "google" | "credentials">;
  disabledAt: Date | null;
};

/** The actor check shared by the reads below: an enabled admin, in SQL. */
const actorIsEnabledAdmin = (adminId: string) => sql`exists (
  select 1 from users a
  where a.id = ${adminId} and a.role = 'admin' and a.disabled_at is null
)`;

/** Total users. 0 unless `adminId` is an enabled admin. */
export async function countUsers(adminId: string): Promise<number> {
  const result = await getDb().execute(sql`
    select count(*)::int as n
    from users u
    where ${actorIsEnabledAdmin(adminId)}
  `);
  return Number((result.rows[0] as { n?: unknown } | undefined)?.n ?? 0);
}

/**
 * Accounts, newest first, for the admin page. Account fields only. Empty
 * unless `adminId` is an enabled admin. `lastActiveAt` is the later of the
 * user's latest session start and latest request, computed here with no
 * stored column.
 */
export async function listUsersForAdmin(
  adminId: string,
  limit = 500,
): Promise<AdminUserRow[]> {
  const capped = Math.max(1, Math.min(Math.trunc(limit) || 500, 5000));
  const result = await getDb().execute(sql`
    select
      u.id,
      u.email,
      (u.email_verified_at is not null) as email_verified,
      u.role,
      u.created_at,
      u.disabled_at,
      greatest(
        (select max(s.started_at) from sessions s where s.user_id = u.id),
        (select max(r.created_at) from api_requests r where r.user_id = u.id)
      ) as last_active_at,
      coalesce(
        (select array_agg(distinct ac.provider::text order by ac.provider::text)
           from accounts ac where ac.user_id = u.id),
        '{}'::text[]
      ) as providers
    from users u
    where ${actorIsEnabledAdmin(adminId)}
    order by u.created_at desc, u.id
    limit ${capped}
  `);
  return result.rows.map((raw) => {
    const r = raw as Record<string, unknown>;
    const toDate = (v: unknown) =>
      v === null || v === undefined ? null : new Date(v as string | Date);
    return {
      id: String(r.id),
      email: String(r.email),
      emailVerified: r.email_verified === true,
      role: r.role === "admin" ? "admin" : "user",
      createdAt: new Date(r.created_at as string | Date),
      lastActiveAt: toDate(r.last_active_at),
      providers: (Array.isArray(r.providers) ? r.providers : []) as AdminUserRow["providers"],
      disabledAt: toDate(r.disabled_at),
    };
  });
}
