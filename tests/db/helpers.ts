/**
 * Shared setup for the database tests. Not a test file (no `.test.ts`), so the
 * runner never executes it directly.
 *
 * Everything a test creates is tracked and removed in `cleanup()`: users first
 * (every user FK cascades, so their rows go with them), then the invites made
 * for them (signup tokens cascade from invites).
 */
import { randomUUID } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { invites, users } from "../../lib/db/schema";
import { saveEvaluation } from "../../lib/db/queries";
import { createSession } from "../../lib/db/queries";
import type { Evaluation } from "../../lib/schemas";
import type { Scored } from "../../lib/scoring";

export const HAVE_DB = Boolean(process.env.DATABASE_URL);
export const skip = HAVE_DB ? false : "DATABASE_URL is not set";

export function createTracker() {
  const userIds: string[] = [];
  const inviteIds: string[] = [];
  // A private inviter, so tests that delete or disable users never strand an
  // invite's created_by.
  let inviterId: string | null = null;

  return {
    userIds,
    inviteIds,

    async user(
      opts: {
        label?: string;
        email?: string;
        role?: "user" | "admin";
        verified?: boolean;
        password?: boolean;
      } = {},
    ): Promise<string> {
      const [row] = await getDb()
        .insert(users)
        .values({
          email: opts.email ?? `t-${opts.label ?? "u"}-${randomUUID()}@example.test`,
          role: opts.role ?? "user",
          emailVerifiedAt: opts.verified ? new Date() : null,
          passwordHash: opts.password ? "scrypt$test" : null,
        })
        .returning({ id: users.id });
      if (!row) throw new Error("could not create the test user");
      userIds.push(row.id);
      return row.id;
    },

    /** An invite with a random code hash, made by a private non-admin inviter. */
    async invite(
      opts: { maxUses?: number; expiresInMs?: number; label?: string | null } = {},
    ): Promise<{ id: string; codeHash: string }> {
      const codeHash = `test-${randomUUID()}`;
      if (!inviterId) {
        const [row] = await getDb()
          .insert(users)
          .values({ email: `t-inviter-${randomUUID()}@example.test` })
          .returning({ id: users.id });
        inviterId = row.id;
      }
      // Direct insert, not createInvite: that needs an enabled admin, and a
      // fixture admin would be seen by the last-admin tests in other files,
      // which run in parallel. Admin-gated behaviour is tested in
      // account-admin.test.ts, which owns every admin on the branch.
      const expiresAt = new Date(Date.now() + (opts.expiresInMs ?? 3_600_000));
      const result = await getDb().execute(sql`
        insert into invites (code_hash, created_by, label, max_uses, expires_at)
        values (${codeHash}, ${inviterId}::uuid, ${opts.label ?? null}::text,
                ${opts.maxUses ?? 1}::int, ${expiresAt.toISOString()}::timestamptz)
        returning id
      `);
      const id = String((result.rows[0] as { id: string }).id);
      inviteIds.push(id);
      return { id, codeHash };
    },

    /** Track an id created outside the helpers (e.g. by createUserWithAccount). */
    adopt(userId: string) {
      userIds.push(userId);
    },

    async cleanup() {
      if (!HAVE_DB) return;
      const db = getDb();
      const doomed = inviterId ? [...userIds, inviterId] : userIds;
      if (doomed.length > 0) {
        await db.delete(users).where(inArray(users.id, doomed));
      }
      if (inviteIds.length > 0) {
        await db.delete(invites).where(inArray(invites.id, inviteIds));
      }
    },
  };
}

export function evaluationFixture(): Evaluation {
  return {
    transcript: "A transcript with enough words in it to be scored normally.",
    fluency: { band: 6, evidence: ["a quote"] },
    lexical: { band: 6, evidence: ["a quote"] },
    grammar: {
      band: 6,
      evidence: ["a quote"],
      sentences_total: 4,
      sentences_with_errors: 1,
      error_types: ["articles"],
    },
    pronunciation: {
      band: 6,
      confidence: "high",
      evidence: ["a word"],
      issues: [],
    },
    filler_notes: [],
    repetition_notes: [],
    strengths: ["Direct answer"],
    next_steps: ["one", "two", "three"],
    mistakes: [
      {
        category: "article",
        original: "a opportunity",
        correction: "an opportunity",
        explanation: "Use an before a vowel sound.",
      },
    ],
  };
}

export const scoredFixture: Scored = {
  bands: { fluency: 6, lexical: 6, grammar: 6, pronunciation: 6 },
  overall: 6,
  overallCore: 6,
  guardrails: [],
};

export const provenance = { promptVersion: "test", model: "test-model" };

/** A session and one marked answer for `userId`. */
export async function seedAnswer(
  userId: string,
  opts: { clientToken?: string; retryOf?: string; sessionId?: string } = {},
) {
  const sessionId =
    opts.sessionId ??
    (await createSession({ userId, part: 1, topic: `topic-${randomUUID()}` }));
  const answerId = await saveEvaluation({
    userId,
    sessionId,
    question: "A test question?",
    durationSec: 45,
    evaluation: evaluationFixture(),
    scored: scoredFixture,
    provenance,
    clientToken: opts.clientToken ?? null,
    retryOfAnswerId: opts.retryOf ?? null,
  });
  return { sessionId, answerId };
}

/** Row count for one user in one table, by raw name (test-only). */
export async function countFor(table: string, userId: string): Promise<number> {
  const result = await getDb().execute(
    sql.raw(
      `select count(*)::int as n from ${table} where user_id = '${userId.replace(/[^0-9a-f-]/gi, "")}'`,
    ),
  );
  return Number((result.rows[0] as { n: number }).n);
}
