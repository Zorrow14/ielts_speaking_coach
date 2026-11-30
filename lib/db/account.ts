/**
 * Account deletion and data export (MULTI_USER.md section 6).
 */
import { asc, eq, getTableColumns, sql } from "drizzle-orm";
import { getDb } from "./index";
import type { Provider, Role } from "./identity";
import { pgErrorInfo } from "./pg-error";
import {
  accounts,
  answers,
  apiRequests,
  feedback,
  mistakes,
  sessions,
  users,
  vocabNotebook,
} from "./schema";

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

/**
 * Tables whose content goes into the export (users and accounts only their
 * safe fields, as the profile). A db test requires EXPORTED_TABLES and
 * NOT_EXPORTED together to name every table in the schema, so a new table
 * cannot be forgotten.
 */
export const EXPORTED_TABLES: readonly string[] = [
  "users",
  "accounts",
  "sessions",
  "answers",
  "feedback",
  "mistakes",
  "vocab_notebook",
  "api_requests",
];

export const NOT_EXPORTED: Readonly<Record<string, string>> = {
  rate_buckets: "Internal request counters; no content of the user's own.",
  limit_buckets:
    "Global and pre-sign-in counters keyed by hashes; no user_id, not the user's data.",
  password_reset_tokens: "Token hashes are secrets, and short-lived.",
  signup_tokens:
    "Pending sign-ups before an account exists; token hashes are secrets and there is no user_id.",
  invites:
    "System-owned invite codes (hashes only); created_by is just a pointer to the admin who made one.",
};

export type AccountExport = {
  formatVersion: 1;
  exportedAt: string;
  profile: {
    email: string;
    emailVerified: boolean;
    role: Role;
    createdAt: string;
    signInMethods: Array<{ provider: Provider; linkedAt: string }>;
  };
  sessions: object[];
  answers: object[];
  feedback: object[];
  mistakes: object[];
  vocab: object[];
  apiRequests: object[];
};

/** A table's columns without user_id, which is the exporting user. */
function withoutUser<T extends { userId: unknown }>(cols: T): Omit<T, "userId"> {
  const copy: Record<string, unknown> = { ...cols };
  delete copy.userId;
  return copy as Omit<T, "userId">;
}

/** answers without user_id and client_token (an internal idempotency key, not content). */
function answerColumns() {
  const cols = withoutUser(getTableColumns(answers));
  const copy: Record<string, unknown> = { ...cols };
  delete copy.clientToken;
  return copy as Omit<typeof cols, "clientToken">;
}

/** Dates become ISO strings; everything else is already plain JSON. */
function plain(rows: object[]): object[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        value instanceof Date ? value.toISOString() : value,
      ]),
    ),
  );
}

/**
 * Everything the account holds that is the user's own content, as plain data.
 * One batch (one transaction on neon-http), so the sections agree with each
 * other. Every statement filters by user_id. Null for an unknown user.
 *
 * Never selected: password_hash, answers.client_token, session_version, accounts.provider_account_id,
 * the token tables, rate_buckets, limit_buckets.
 */
export async function exportAccount(
  userId: string,
): Promise<AccountExport | null> {
  const db = getDb();
  const [profileRows, methodRows, sessionRows, answerRows, feedbackRows, mistakeRows, vocabRows, requestRows] =
    await db.batch([
      db
        .select({
          email: users.email,
          emailVerifiedAt: users.emailVerifiedAt,
          role: users.role,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, userId)),
      db
        .select({ provider: accounts.provider, createdAt: accounts.createdAt })
        .from(accounts)
        .where(eq(accounts.userId, userId))
        .orderBy(asc(accounts.createdAt), asc(accounts.id)),
      db
        .select(withoutUser(getTableColumns(sessions)))
        .from(sessions)
        .where(eq(sessions.userId, userId))
        .orderBy(asc(sessions.startedAt), asc(sessions.id)),
      db
        .select(answerColumns())
        .from(answers)
        .where(eq(answers.userId, userId))
        .orderBy(asc(answers.createdAt), asc(answers.id)),
      db
        .select(withoutUser(getTableColumns(feedback)))
        .from(feedback)
        .where(eq(feedback.userId, userId))
        .orderBy(asc(feedback.createdAt), asc(feedback.id)),
      db
        .select(withoutUser(getTableColumns(mistakes)))
        .from(mistakes)
        .where(eq(mistakes.userId, userId))
        .orderBy(asc(mistakes.createdAt), asc(mistakes.id)),
      db
        .select(withoutUser(getTableColumns(vocabNotebook)))
        .from(vocabNotebook)
        .where(eq(vocabNotebook.userId, userId))
        .orderBy(asc(vocabNotebook.createdAt), asc(vocabNotebook.id)),
      db
        .select(withoutUser(getTableColumns(apiRequests)))
        .from(apiRequests)
        .where(eq(apiRequests.userId, userId))
        .orderBy(asc(apiRequests.createdAt), asc(apiRequests.id)),
    ]);

  const profile = profileRows[0];
  if (!profile) return null;
  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    profile: {
      email: profile.email,
      emailVerified: profile.emailVerifiedAt !== null,
      role: profile.role,
      createdAt: profile.createdAt.toISOString(),
      signInMethods: methodRows.map((m) => ({
        provider: m.provider as Provider,
        linkedAt: m.createdAt.toISOString(),
      })),
    },
    sessions: plain(sessionRows),
    answers: plain(answerRows),
    feedback: plain(feedbackRows),
    mistakes: plain(mistakeRows),
    vocab: plain(vocabRows),
    apiRequests: plain(requestRows),
  };
}
