/**
 * Identity: how a sign-in maps to a `users` row. MULTI_USER.md sections 1, 2
 * and 10.
 *
 * The first block pins the legacy `ensureUser(email)` path, which stays until
 * Stage 3 moves auth.ts off it. The second block is the new model: a sign-in
 * method is a row in `accounts`, and `users.email` is information only.
 *
 * Skips without DATABASE_URL. Point it at a disposable branch, never at
 * production; it creates and deletes throwaway users and invites.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { sessions, users } from "../../lib/db/schema";
import { ensureUser } from "../../lib/db/users";
import {
  createUserWithAccount,
  findCredentialsUser,
  findVerifiedEmailOwner,
  linkAccount,
  listAccounts,
  loadSessionUser,
  markNoticeSeen,
  resolveAccount,
  setPassword,
} from "../../lib/db/identity";
import { checkInvite } from "../../lib/db/invites";
import { createTracker, skip } from "./helpers";

const t = createTracker();

after(async () => {
  await t.cleanup();
});

/** createUserWithAccount that must succeed, tracked for cleanup. */
async function signUp(
  inviteId: string,
  over: Partial<Parameters<typeof createUserWithAccount>[0]> = {},
): Promise<string> {
  const result = await createUserWithAccount({
    provider: "github",
    providerAccountId: `gh-${randomUUID()}`,
    email: `signup-${randomUUID()}@example.test`,
    emailVerified: false,
    inviteId,
    passwordHash: null,
    ...over,
  });
  assert.ok("userId" in result, `expected a user, got ${JSON.stringify(result)}`);
  t.adopt(result.userId);
  return result.userId;
}

async function usedCount(inviteId: string): Promise<number> {
  const r = await getDb().execute(
    sql`select used_count from invites where id = ${inviteId}`,
  );
  return Number((r.rows[0] as { used_count: number }).used_count);
}

describe("legacy ensureUser keys the row by email", { skip }, () => {
  it("the same email always finds the same row, whatever its case", async () => {
    const email = `identity-${randomUUID()}@example.test`;
    const first = await ensureUser(email);
    t.adopt(first);
    assert.equal(await ensureUser(email), first);
    assert.equal(await ensureUser(email.toUpperCase()), first);
  });
});

describe("identity resolves by account, not by email", { skip }, () => {
  it("an email change on GitHub resolves to the same user, with the same history", async () => {
    const db = getDb();
    const invite = await t.invite();
    const githubId = `gh-${randomUUID()}`;
    const oldEmail = `before-${randomUUID()}@example.test`;
    const newEmail = `after-${randomUUID()}@example.test`;

    const userId = await signUp(invite.id, {
      providerAccountId: githubId,
      email: oldEmail,
    });
    await db.insert(sessions).values({ userId, part: 1, topic: "history" });

    // GitHub now reports a different address for the same numeric id. The
    // sign-in path looks the account up by (provider, id); the email plays no
    // part, so there is no new row to create.
    const resolved = await resolveAccount("github", githubId);
    assert.equal(resolved?.userId, userId, "same account, same user");

    // And the column may follow the new address without changing who it is.
    await db.update(users).set({ email: newEmail }).where(eq(users.id, userId));
    const again = await resolveAccount("github", githubId);
    assert.equal(again?.userId, userId);

    // Other test files run in parallel, so count only what this test owns:
    // the one invite, and the new address.
    const created = await db.execute(
      sql`select count(*)::int n from users where invite_id = ${invite.id} or email = ${newEmail}`,
    );
    assert.equal((created.rows[0] as { n: number }).n, 1, "resolving must not create a user");
    const mine = await db.select().from(sessions).where(eq(sessions.userId, userId));
    assert.equal(mine.length, 1, "the history is still reachable");
    const nobody = await db.select().from(users).where(eq(users.email, oldEmail));
    assert.equal(nobody.length, 0, "no row is left behind under the old address");
  });

  it("two providers with the same email never merge", async () => {
    const email = `shared-${randomUUID()}@example.test`;
    const inviteA = await t.invite();
    const inviteB = await t.invite();

    const github = await signUp(inviteA.id, {
      provider: "github",
      email,
      emailVerified: false,
    });
    const google = await signUp(inviteB.id, {
      provider: "google",
      email,
      emailVerified: true,
    });

    assert.notEqual(github, google, "same email, different providers: two users");
    const ghUser = await getDb().execute(
      sql`select email_verified_at from users where id = ${github}`,
    );
    assert.equal(
      (ghUser.rows[0] as { email_verified_at: unknown }).email_verified_at,
      null,
      "a GitHub address is never marked verified",
    );
    assert.equal(
      await findVerifiedEmailOwner(email),
      google,
      "only the verified row owns the address; the unverified one is never compared",
    );
  });

  it("a second verified use of an email is email_in_use and spends no invite", async () => {
    const email = `taken-${randomUUID()}@example.test`;
    const first = await t.invite();
    await signUp(first.id, { provider: "google", email, emailVerified: true });

    const second = await t.invite();
    const result = await createUserWithAccount({
      provider: "credentials",
      providerAccountId: "self",
      email: email.toUpperCase(),
      emailVerified: true,
      inviteId: second.id,
      passwordHash: "scrypt$x",
    });
    assert.deepEqual(result, { error: "email_in_use" });
    assert.equal(await usedCount(second.id), 0, "the failed sign-up did not use the invite");
    assert.ok(await checkInvite(second.codeHash), "the invite is still valid");
  });

  it("a failed account insert (account_exists) does not use up the invite", async () => {
    const githubId = `gh-${randomUUID()}`;
    const first = await t.invite();
    await signUp(first.id, { providerAccountId: githubId });

    const second = await t.invite({ maxUses: 1 });
    const result = await createUserWithAccount({
      provider: "github",
      providerAccountId: githubId,
      email: `other-${randomUUID()}@example.test`,
      emailVerified: false,
      inviteId: second.id,
      passwordHash: null,
    });
    assert.deepEqual(result, { error: "account_exists" });
    assert.equal(await usedCount(second.id), 0);
    assert.ok(await checkInvite(second.codeHash));
    const stray = await getDb().execute(
      sql`select count(*)::int n from users where invite_id = ${second.id}`,
    );
    assert.equal((stray.rows[0] as { n: number }).n, 0, "no half-created user");
  });

  it("the invite race at the last slot: exactly one of many wins", async () => {
    const invite = await t.invite({ maxUses: 1 });
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        createUserWithAccount({
          provider: "github",
          providerAccountId: `gh-race-${randomUUID()}-${i}`,
          email: `race-${randomUUID()}@example.test`,
          emailVerified: false,
          inviteId: invite.id,
          passwordHash: null,
        }),
      ),
    );
    const winners = results.filter((r) => "userId" in r);
    for (const w of winners) if ("userId" in w) t.adopt(w.userId);
    assert.equal(winners.length, 1, "one slot, one user");
    assert.equal(
      results.filter((r) => "error" in r && r.error === "invite_unavailable").length,
      7,
    );
    assert.equal(await usedCount(invite.id), 1);
  });

  it("a revoked, expired or unknown invite creates nothing", async () => {
    const db = getDb();
    const revoked = await t.invite();
    await db.execute(sql`update invites set revoked_at = now() where id = ${revoked.id}`);
    const expired = await t.invite({ expiresInMs: -60_000 });
    const inputs = [revoked.id, expired.id, randomUUID()];
    for (const inviteId of inputs) {
      const r = await createUserWithAccount({
        provider: "github",
        providerAccountId: `gh-${randomUUID()}`,
        email: `no-${randomUUID()}@example.test`,
        emailVerified: false,
        inviteId,
        passwordHash: null,
      });
      assert.deepEqual(r, { error: "invite_unavailable" });
    }
  });

  it("credentials: 'self' uses the new user id, and login finds only verified password users", async () => {
    const invite = await t.invite();
    const email = `pw-${randomUUID()}@example.test`;
    const userId = await signUp(invite.id, {
      provider: "credentials",
      providerAccountId: "self",
      email,
      emailVerified: true,
      passwordHash: "scrypt$hash",
    });

    const resolved = await resolveAccount("credentials", userId);
    assert.equal(resolved?.userId, userId);
    const login = await findCredentialsUser(email.toUpperCase());
    assert.equal(login?.userId, userId);
    assert.equal(login?.passwordHash, "scrypt$hash");

    // Unverified, or without a password, is never a login.
    const ghEmail = `gh-only-${randomUUID()}@example.test`;
    const other = await t.invite();
    await signUp(other.id, { email: ghEmail, emailVerified: false });
    assert.equal(await findCredentialsUser(ghEmail), null);
  });

  it("the invite that created an account is recorded on it", async () => {
    const invite = await t.invite();
    const userId = await signUp(invite.id);
    const r = await getDb().execute(sql`select invite_id from users where id = ${userId}`);
    assert.equal((r.rows[0] as { invite_id: string }).invite_id, invite.id);
  });

  it("loadSessionUser and resolveAccount report role, disabled and session version", async () => {
    const invite = await t.invite();
    const githubId = `gh-${randomUUID()}`;
    const userId = await signUp(invite.id, { providerAccountId: githubId });

    const loaded = await loadSessionUser(userId);
    assert.equal(loaded?.role, "user");
    assert.equal(loaded?.disabledAt, null);
    assert.equal(loaded?.sessionVersion, 0);
    assert.equal(await loadSessionUser(randomUUID()), null, "a missing row is null");
    assert.equal(await resolveAccount("github", `nobody-${randomUUID()}`), null);
  });

  it("setPassword bumps session_version; markNoticeSeen is once and only for that user", async () => {
    const a = await t.user({ label: "pw-a" });
    const b = await t.user({ label: "pw-b" });

    assert.equal((await setPassword(a, "scrypt$one")).sessionVersion, 1);
    assert.equal((await setPassword(a, "scrypt$two")).sessionVersion, 2);
    assert.equal((await loadSessionUser(b))?.sessionVersion, 0, "B is untouched");
    await assert.rejects(() => setPassword(randomUUID(), "x"), "no such user");

    await markNoticeSeen(a);
    const seen = async (id: string) =>
      (
        (await getDb().execute(sql`select notice_seen_at from users where id = ${id}`))
          .rows[0] as { notice_seen_at: unknown }
      ).notice_seen_at;
    const first = await seen(a);
    assert.ok(first, "A has seen the notice");
    assert.equal(await seen(b), null, "B has not");
    await markNoticeSeen(a);
    assert.equal(String(await seen(a)), String(first), "marking twice does not move it");
  });

  it("linkAccount reports each outcome and only links the signed-in user", async () => {
    const a = await t.user({ label: "link-a" });
    const b = await t.user({ label: "link-b" });
    const gh = `gh-${randomUUID()}`;

    assert.equal(await linkAccount(a, "github", gh), "linked");
    assert.equal(await linkAccount(a, "github", gh), "already_linked");
    assert.equal(await linkAccount(b, "github", gh), "linked_elsewhere");
    assert.equal(
      await linkAccount(a, "github", `gh-${randomUUID()}`),
      "provider_taken",
      "one account per provider per user",
    );
    assert.equal(await linkAccount(a, "google", `g-${randomUUID()}`), "linked");

    assert.deepEqual(
      (await listAccounts(a)).map((x) => x.provider).sort(),
      ["github", "google"],
    );
    assert.deepEqual(await listAccounts(b), [], "B has no accounts of A's");
  });
});

describe("createUserWithAccount input rules", { skip }, () => {
  const base = (inviteId: string) => ({
    provider: "github" as const,
    providerAccountId: `gh-${randomUUID()}`,
    email: `rules-${randomUUID()}@example.test`,
    emailVerified: false,
    inviteId,
    passwordHash: null,
  });

  it("never sets email_verified_at for GitHub, even when the caller says verified", async () => {
    const invite = await t.invite();
    const userId = await signUp(invite.id, { emailVerified: true });
    const r = await getDb().execute(sql`select email_verified_at from users where id = ${userId}`);
    assert.equal((r.rows[0] as { email_verified_at: unknown }).email_verified_at, null);
  });

  it('"self" is credentials-only, and credentials must use "self"', async () => {
    const invite = await t.invite();
    await assert.rejects(() => createUserWithAccount({ ...base(invite.id), providerAccountId: "self" }));
    await assert.rejects(() =>
      createUserWithAccount({ ...base(invite.id), provider: "google", providerAccountId: "self", emailVerified: true }),
    );
    await assert.rejects(() =>
      createUserWithAccount({
        ...base(invite.id),
        provider: "credentials",
        providerAccountId: "someone-elses-id",
        emailVerified: true,
        passwordHash: "scrypt$x",
      }),
    );
    assert.equal(await usedCount(invite.id), 0, "a rejected call never touches the invite");
  });

  it("an empty or whitespace email is rejected before any query", async () => {
    const invite = await t.invite();
    for (const email of ["", "   ", "\t\n"]) {
      await assert.rejects(() => createUserWithAccount({ ...base(invite.id), email }));
    }
    assert.equal(await usedCount(invite.id), 0);
  });

  it("the stored email is trimmed and lower-cased", async () => {
    const invite = await t.invite();
    const raw = `  Mixed-${randomUUID()}@Example.TEST `;
    const userId = await signUp(invite.id, { email: raw });
    assert.equal((await loadSessionUser(userId))?.email, raw.trim().toLowerCase());
  });
});
