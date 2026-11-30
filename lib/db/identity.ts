/**
 * Identity: who is this sign-in? (MULTI_USER.md sections 1, 2 and 11.)
 *
 * A sign-in method is a row in `accounts`; `users.email` is information, not
 * identity. These functions read across users by nature, so they return only
 * identity fields - never practice data.
 *
 * Callers wrap each call in dbCall(), as everywhere else.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./index";
import { pgErrorInfo } from "./pg-error";

export type Provider = "github" | "google" | "credentials";
export type Role = "user" | "admin";

export type SessionUser = {
  role: Role;
  disabledAt: Date | null;
  sessionVersion: number;
};

type Row = Record<string, unknown>;

function toDate(value: unknown): Date | null {
  return value === null || value === undefined ? null : new Date(value as string);
}

/** The user behind a sign-in method, or null if nobody has it yet. */
export async function resolveAccount(
  provider: Provider,
  providerAccountId: string,
): Promise<({ userId: string } & SessionUser) | null> {
  const db = getDb();
  const result = await db.execute(sql`
    select u.id, u.role, u.disabled_at, u.session_version
    from accounts a
      join users u on u.id = a.user_id
    where a.provider = ${provider}::auth_provider
      and a.provider_account_id = ${providerAccountId}
    limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  if (!row) return null;
  return {
    userId: String(row.id),
    role: row.role as Role,
    disabledAt: toDate(row.disabled_at),
    sessionVersion: Number(row.session_version),
  };
}

/** What the jwt callback re-reads on every call. Null when the row is gone. */
export async function loadSessionUser(
  userId: string,
): Promise<(SessionUser & { email: string }) | null> {
  const db = getDb();
  const result = await db.execute(sql`
    select email, role, disabled_at, session_version
    from users
    where id = ${userId}
    limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  if (!row) return null;
  return {
    email: String(row.email),
    role: row.role as Role,
    disabledAt: toDate(row.disabled_at),
    sessionVersion: Number(row.session_version),
  };
}

/**
 * The user whose VERIFIED email this is. For the conflict check only: an
 * unverified email proves nothing and is never compared.
 */
export async function findVerifiedEmailOwner(
  email: string,
): Promise<string | null> {
  const db = getDb();
  const result = await db.execute(sql`
    select id from users
    where lower(email) = ${email.toLowerCase()}
      and email_verified_at is not null
    limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  return row ? String(row.id) : null;
}

/** The credentials login lookup. At most one row: the verified-email index. */
export async function findCredentialsUser(email: string): Promise<{
  userId: string;
  passwordHash: string;
  disabledAt: Date | null;
} | null> {
  const db = getDb();
  const result = await db.execute(sql`
    select id, password_hash, disabled_at from users
    where lower(email) = ${email.toLowerCase()}
      and email_verified_at is not null
      and password_hash is not null
    limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  if (!row) return null;
  return {
    userId: String(row.id),
    passwordHash: String(row.password_hash),
    disabledAt: toDate(row.disabled_at),
  };
}

export type CreateUserError =
  | "invite_unavailable"
  | "account_exists"
  | "email_in_use";

/**
 * The ONLY statement that inserts into `users`.
 *
 * Redeems the invite, creates the user and links the sign-in method in one
 * statement, so it is atomic on neon-http: two people cannot take the last
 * slot (the update locks the invite row and re-checks `used_count < max_uses`)
 * and a failed insert rolls the redemption back. There is deliberately no
 * ON CONFLICT DO NOTHING anywhere in the chain - any conflict aborts it all.
 *
 * `providerAccountId: "self"` uses the new users.id, and is required for
 * credentials and invalid for any other provider. `email_verified_at` is never
 * set for GitHub, whatever the caller passes. An empty email throws before
 * the query.
 */
export async function createUserWithAccount(input: {
  provider: Provider;
  providerAccountId: string | "self";
  email: string;
  emailVerified: boolean;
  inviteId: string;
  passwordHash: string | null;
}): Promise<{ userId: string } | { error: CreateUserError }> {
  // Checked before any statement, so a bad call can never touch an invite.
  if (input.email.trim() === "") throw new Error("An email is required.");
  if (input.providerAccountId === "self" && input.provider !== "credentials") {
    throw new Error('"self" is only valid for the credentials provider.');
  }
  if (input.provider === "credentials" && input.providerAccountId !== "self") {
    throw new Error('Credentials accounts must use providerAccountId "self".');
  }

  const db = getDb();
  let rows: Row[];
  try {
    const result = await db.execute(sql`
      with inv as (
        update invites set used_count = used_count + 1
        where id = ${input.inviteId}
          and revoked_at is null
          and expires_at > now()
          and used_count < max_uses
        returning id
      ),
      u as (
        insert into users (email, email_verified_at, password_hash, invite_id)
        select ${input.email.trim().toLowerCase()}::text,
               case when ${input.emailVerified}::boolean
                         and ${input.provider}::text <> 'github' then now() end,
               ${input.passwordHash}::text,
               inv.id
        from inv
        returning id
      ),
      a as (
        insert into accounts (user_id, provider, provider_account_id)
        select u.id,
               ${input.provider}::auth_provider,
               case when ${input.providerAccountId}::text = 'self'
                    then u.id::text else ${input.providerAccountId}::text end
        from u
        returning user_id
      )
      select user_id from a
    `);
    rows = result.rows as Row[];
  } catch (error) {
    const { code, constraint } = pgErrorInfo(error);
    if (code === "23505") {
      if (constraint === "users_verified_email_idx") {
        return { error: "email_in_use" };
      }
      if (
        constraint === "accounts_provider_account_idx" ||
        constraint === "accounts_user_provider_idx"
      ) {
        return { error: "account_exists" };
      }
    }
    throw error;
  }
  const row = rows[0];
  if (!row) return { error: "invite_unavailable" };
  return { userId: String(row.user_id) };
}

/** Adds a sign-in method to a signed-in user (Settings only). */
export async function linkAccount(
  userId: string,
  provider: Provider,
  providerAccountId: string,
): Promise<"linked" | "already_linked" | "linked_elsewhere" | "provider_taken"> {
  const db = getDb();
  const inserted = await db.execute(sql`
    insert into accounts (user_id, provider, provider_account_id)
    values (${userId}, ${provider}::auth_provider, ${providerAccountId})
    on conflict do nothing
    returning id
  `);
  if (inserted.rows.length > 0) return "linked";

  const existing = await db.execute(sql`
    select user_id from accounts
    where provider = ${provider}::auth_provider
      and provider_account_id = ${providerAccountId}
    limit 1
  `);
  const owner = existing.rows[0] as Row | undefined;
  if (owner) {
    return String(owner.user_id) === userId
      ? "already_linked"
      : "linked_elsewhere";
  }
  return "provider_taken";
}

export async function listAccounts(
  userId: string,
): Promise<Array<{ provider: Provider; createdAt: Date }>> {
  const db = getDb();
  const result = await db.execute(sql`
    select provider, created_at from accounts
    where user_id = ${userId}
    order by created_at
  `);
  return (result.rows as Row[]).map((row) => ({
    provider: row.provider as Provider,
    createdAt: new Date(row.created_at as string),
  }));
}

/** Sets the password and bumps session_version, which ends every session. */
export async function setPassword(
  userId: string,
  passwordHash: string,
): Promise<{ sessionVersion: number }> {
  const db = getDb();
  const result = await db.execute(sql`
    update users
    set password_hash = ${passwordHash}, session_version = session_version + 1
    where id = ${userId}
    returning session_version
  `);
  const row = result.rows[0] as Row | undefined;
  if (!row) throw new Error("No such user.");
  return { sessionVersion: Number(row.session_version) };
}

/**
 * Compare-and-set for change-password: only writes if the stored hash is still
 * the one the caller verified. One statement; the user's reset tokens go in the
 * same statement, and only when the update matched. False means nothing
 * matched (a concurrent reset or change won, or no such user).
 */
export async function setPasswordIfUnchanged(
  userId: string,
  expectedHash: string,
  newHash: string,
): Promise<boolean> {
  const db = getDb();
  const result = await db.execute(sql`
    with u as (
      update users
      set password_hash = ${newHash}, session_version = session_version + 1
      where id = ${userId} and password_hash = ${expectedHash}
      returning id
    ),
    d as (
      delete from password_reset_tokens
      where user_id in (select id from u)
      returning id
    )
    select (select count(*) from u)::int as changed
  `);
  const row = result.rows[0] as Row | undefined;
  return Number(row?.changed ?? 0) > 0;
}

/** notice_seen_at for one user: a Date, null if unseen, undefined if no such user. */
export async function getNoticeSeenAt(
  userId: string,
): Promise<Date | null | undefined> {
  const db = getDb();
  const result = await db.execute(sql`
    select notice_seen_at from users where id = ${userId} limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  if (!row) return undefined;
  return toDate(row.notice_seen_at);
}

export type AccountSummary = {
  email: string;
  emailVerified: boolean;
  role: Role;
  createdAt: Date;
  hasPassword: boolean;
  noticeSeenAt: Date | null;
  methods: Array<{ provider: Provider; createdAt: Date }>;
};

/** What Settings shows. Never returns the password hash. Null if the user is gone. */
export async function getAccountSummary(
  userId: string,
): Promise<AccountSummary | null> {
  const db = getDb();
  const result = await db.execute(sql`
    select email, email_verified_at, role, created_at,
           (password_hash is not null) as has_password, notice_seen_at
    from users
    where id = ${userId}
    limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  if (!row) return null;
  return {
    email: String(row.email),
    emailVerified:
      row.email_verified_at !== null && row.email_verified_at !== undefined,
    role: row.role as Role,
    createdAt: new Date(row.created_at as string),
    hasPassword: Boolean(row.has_password),
    noticeSeenAt: toDate(row.notice_seen_at),
    methods: await listAccounts(userId),
  };
}

/** For verifying the current password in change-password. Nothing else may use it. */
export async function getPasswordHash(userId: string): Promise<string | null> {
  const db = getDb();
  const result = await db.execute(sql`
    select password_hash from users where id = ${userId} limit 1
  `);
  const row = result.rows[0] as Row | undefined;
  return row && row.password_hash !== null && row.password_hash !== undefined
    ? String(row.password_hash)
    : null;
}

export async function markNoticeSeen(userId: string): Promise<void> {
  const db = getDb();
  await db.execute(sql`
    update users set notice_seen_at = now()
    where id = ${userId} and notice_seen_at is null
  `);
}
