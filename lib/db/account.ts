/**
 * Account deletion (MULTI_USER.md section 6).
 */
import { sql } from "drizzle-orm";
import { getDb } from "./index";
import { pgErrorInfo } from "./pg-error";

/**
 * Two admins deleting themselves at the same moment can deadlock on the
 * `for update`. Postgres aborts one of them; this says so, so the caller can
 * retry instead of reporting "deleted". `code` is the SQLSTATE, which
 * DatabaseError (lib/db-guard.ts) also picks up.
 */
export class AccountDeleteContention extends Error {
  readonly code = "40P01";
  constructor() {
    super("account deletion was aborted by a deadlock; retry");
    this.name = "AccountDeleteContention";
  }
}

/**
 * One guarded statement. The last enabled admin cannot delete themselves
 * (the condition is in the WHERE clause; `for update` locks the other admin's
 * row). Every FK to users cascades, except invites.created_by (set null).
 * Signup tokens for the account's email go with it, but only when that email
 * is verified: an unverified one may belong to someone else's pending sign-up.
 *
 * A user who is already gone counts as "deleted" (idempotent).
 */
export async function deleteAccount(
  userId: string,
): Promise<"deleted" | "last_admin"> {
  const db = getDb();
  let row: Record<string, unknown> | undefined;
  try {
    const result = await db.execute(sql`
      with d as (
        delete from users
        where id = ${userId}
          and (
            role <> 'admin'
            or exists (
              select 1 from users
              where role = 'admin' and id <> ${userId} and disabled_at is null
              for update
            )
          )
        returning lower(email) as email, email_verified_at
      ),
      t as (
        delete from signup_tokens
        where lower(email) in (select email from d where email_verified_at is not null)
        returning id
      )
      select
        (select count(*) from d)::int as deleted,
        exists (select 1 from users where id = ${userId}) as existed
    `);
    row = result.rows[0] as Record<string, unknown> | undefined;
  } catch (error) {
    if (pgErrorInfo(error).code === "40P01") throw new AccountDeleteContention();
    throw error;
  }
  if (Number(row?.deleted ?? 0) > 0) return "deleted";
  return row?.existed ? "last_admin" : "deleted";
}
