/**
 * What /admin reads. Server only, and deliberately not a "use server" file: it
 * is imported by the page, never callable from the browser.
 *
 * requireAdminPage() runs first, so a non-admin, a disabled user, an ended
 * session and maintenance mode are all handled before any query. Every query
 * then goes through dbCall, so a database failure reaches the usual error page
 * as a classified DatabaseError, never as driver text (which can carry query
 * parameters). Each db function also re-checks the admin in SQL.
 */
import { requireAdminPage, type CurrentUser } from "@/lib/auth/session";
import { dbCall } from "@/lib/db-guard";
import { countUsers, listUsersForAdmin, type AdminUserRow } from "@/lib/db/admin";
import { listInvites, type InviteRow } from "@/lib/db/invites";

export type AdminPageData = {
  admin: CurrentUser;
  userCount: number;
  users: AdminUserRow[];
  invites: InviteRow[];
};

export async function loadAdminPage(): Promise<AdminPageData> {
  const admin = await requireAdminPage();
  const [userCount, users, invites] = await Promise.all([
    dbCall("admin.countUsers", () => countUsers(admin.id)),
    dbCall("admin.listUsers", () => listUsersForAdmin(admin.id)),
    dbCall("admin.listInvites", () => listInvites(admin.id)),
  ]);
  return { admin, userCount, users, invites };
}
