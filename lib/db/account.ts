/**
 * Account deletion and data export (MULTI_USER.md section 6).
 */
import { asc, eq, getTableColumns, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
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

/**
 * The columns each exported table contributes, by property name in
 * lib/db/schema.ts. An ALLOW-list: a column added to a table later is not
 * exported until someone adds it here on purpose (and a db test fails until
 * it is listed here or in EXCLUDED_COLUMNS). The export keys are these names.
 *
 * feedback.rawJson is KEPT: it is the only home of content the user sees on
 * the results page and that no structured column carries (filler_notes,
 * repetition_notes, grammar sentence counts and error types, pronunciation
 * issues). It also duplicates the structured fields, which makes the export
 * larger; dropping it would lose the former, so it stays.
 */
export const EXPORTED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  users: ["email", "emailVerifiedAt", "role", "createdAt"],
  accounts: ["provider", "createdAt"],
  sessions: ["id", "part", "topic", "startedAt"],
  answers: [
    "id",
    "sessionId",
    "question",
    "transcript",
    "durationSec",
    "wordCount",
    "retryOfAnswerId",
    "createdAt",
  ],
  feedback: [
    "id",
    "answerId",
    "fluency",
    "lexical",
    "grammar",
    "pronunciationEst",
    "pronunciationConfidence",
    "overall",
    "overallCore",
    "strengths",
    "nextSteps",
    "evidence",
    "guardrails",
    "promptVersion",
    "model",
    "rawJson",
    "createdAt",
  ],
  mistakes: [
    "id",
    "answerId",
    "category",
    "original",
    "correction",
    "explanation",
    "createdAt",
  ],
  vocab_notebook: [
    "id",
    "phrase",
    "meaning",
    "example",
    "sourceAnswerId",
    "nextReview",
    "intervalDays",
    "reviewCount",
    "createdAt",
  ],
  api_requests: ["id", "route", "createdAt"],
};

/**
 * Columns of exported tables that are deliberately left out, with the reason.
 * EXPORTED_COLUMNS plus this must name every column of each exported table.
 */
export const EXCLUDED_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  users: {
    id: "Internal key; the profile identifies the account by email.",
    disabledAt: "Admin state, not the user's content.",
    passwordHash: "Secret.",
    sessionVersion: "Internal session-revocation counter.",
    noticeSeenAt: "Interface state, not content.",
    inviteId: "Points at a system-owned invite row.",
  },
  accounts: {
    id: "Internal key.",
    userId: "The exporting user.",
    providerAccountId: "The provider's identifier for the user; an identifier, not content.",
  },
  sessions: { userId: "The exporting user." },
  answers: {
    userId: "The exporting user.",
    clientToken: "Internal idempotency key, not content.",
  },
  feedback: { userId: "The exporting user." },
  mistakes: { userId: "The exporting user." },
  vocab_notebook: { userId: "The exporting user." },
  api_requests: { userId: "The exporting user." },
};

/** Builds a select list of exactly the allow-listed columns of a table. */
function allowed(table: PgTable, name: string): Record<string, PgColumn> {
  const all = getTableColumns(table) as Record<string, PgColumn>;
  const out: Record<string, PgColumn> = {};
  for (const key of EXPORTED_COLUMNS[name]) {
    if (!(key in all)) throw new Error(`EXPORTED_COLUMNS: ${name}.${key} is not a column`);
    out[key] = all[key];
  }
  return out;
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
 * Columns come from EXPORTED_COLUMNS (an allow-list); see EXCLUDED_COLUMNS
 * for what is left out and why. Never exported: the token tables,
 * rate_buckets, limit_buckets.
 */
export async function exportAccount(
  userId: string,
): Promise<AccountExport | null> {
  const db = getDb();
  const [profileRows, methodRows, sessionRows, answerRows, feedbackRows, mistakeRows, vocabRows, requestRows] =
    await db.batch([
      db
        .select(allowed(users, "users"))
        .from(users)
        .where(eq(users.id, userId)),
      db
        .select(allowed(accounts, "accounts"))
        .from(accounts)
        .where(eq(accounts.userId, userId))
        .orderBy(asc(accounts.createdAt), asc(accounts.id)),
      db
        .select(allowed(sessions, "sessions"))
        .from(sessions)
        .where(eq(sessions.userId, userId))
        .orderBy(asc(sessions.startedAt), asc(sessions.id)),
      db
        .select(allowed(answers, "answers"))
        .from(answers)
        .where(eq(answers.userId, userId))
        .orderBy(asc(answers.createdAt), asc(answers.id)),
      db
        .select(allowed(feedback, "feedback"))
        .from(feedback)
        .where(eq(feedback.userId, userId))
        .orderBy(asc(feedback.createdAt), asc(feedback.id)),
      db
        .select(allowed(mistakes, "mistakes"))
        .from(mistakes)
        .where(eq(mistakes.userId, userId))
        .orderBy(asc(mistakes.createdAt), asc(mistakes.id)),
      db
        .select(allowed(vocabNotebook, "vocab_notebook"))
        .from(vocabNotebook)
        .where(eq(vocabNotebook.userId, userId))
        .orderBy(asc(vocabNotebook.createdAt), asc(vocabNotebook.id)),
      db
        .select(allowed(apiRequests, "api_requests"))
        .from(apiRequests)
        .where(eq(apiRequests.userId, userId))
        .orderBy(asc(apiRequests.createdAt), asc(apiRequests.id)),
    ]);

  // The selects are typed loosely (they are built from the allow-list), so the
  // profile and sign-in rows are narrowed here.
  const profile = profileRows[0] as unknown as
    | { email: string; emailVerifiedAt: Date | null; role: Role; createdAt: Date }
    | undefined;
  if (!profile) return null;
  const methods = methodRows as unknown as Array<{ provider: Provider; createdAt: Date }>;
  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    profile: {
      email: profile.email,
      // Derived: the allow-list exports the timestamp column
      // (users.emailVerifiedAt); the file shows only whether it is set.
      emailVerified: profile.emailVerifiedAt !== null,
      role: profile.role,
      createdAt: profile.createdAt.toISOString(),
      signInMethods: methods.map((m) => ({
        provider: m.provider,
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
