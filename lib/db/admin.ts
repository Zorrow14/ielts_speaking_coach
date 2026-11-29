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
      and exists (
        select 1 from users a
        where a.id = ${adminId} and a.role = 'admin' and a.disabled_at is null
      )
    returning id
  `);
  return result.rows.length > 0;
}
