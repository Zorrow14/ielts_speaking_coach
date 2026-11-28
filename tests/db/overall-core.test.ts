/**
 * feedback.overall_core (migration 0007) through every read path that reports
 * it: user isolation, and the not-yet-backfilled NULL case.
 *
 * Needs a database with 0007 applied. Skips without DATABASE_URL; point it at
 * a disposable branch, never production. Creates and deletes two users.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { answers, feedback, mistakes, sessions, users } from "../../lib/db/schema";
import { getSession, listSessions, saveEvaluation } from "../../lib/db/queries";
import {
  baseline,
  dailyAverages,
  scoreSeries,
  weekComparison,
  weeklyAverages,
} from "../../lib/db/progress";
import type { Evaluation } from "../../lib/schemas";
import { computeOverallCore, type Scored } from "../../lib/scoring";

const skip = process.env.DATABASE_URL ? false : "DATABASE_URL is not set";

let userA = "";
let userB = "";

function evaluation(): Evaluation {
  return {
    transcript: "A transcript with enough words in it to be scored normally by the app.",
    fluency: { band: 6, evidence: ["a quote"] },
    lexical: { band: 6, evidence: ["a quote"] },
    grammar: { band: 6, evidence: ["a quote"], sentences_total: 3, sentences_with_errors: 1, error_types: [] },
    pronunciation: { band: 7, confidence: "high", evidence: ["a word"], issues: [] },
    filler_notes: [],
    repetition_notes: [],
    strengths: ["ok"],
    next_steps: ["one", "two", "three"],
    mistakes: [],
  };
}

/** Bands where the two overalls differ, so a mix-up cannot pass by accident. */
function scored(bands: { fluency: number; lexical: number; grammar: number; pronunciation: number }, overall: number): Scored {
  return { bands, overall, overallCore: computeOverallCore(bands), guardrails: [] };
}

async function newUser(label: string): Promise<string> {
  const [row] = await getDb()
    .insert(users)
    .values({ email: `core-${label}-${randomUUID()}@example.test` })
    .returning({ id: users.id });
  return row.id;
}

async function answer(userId: string, sessionId: string, s: Scored): Promise<string> {
  return saveEvaluation({
    userId,
    sessionId,
    question: "Q?",
    durationSec: 40,
    evaluation: evaluation(),
    scored: s,
    provenance: { promptVersion: "test", model: "test-model" },
  });
}

async function newSession(userId: string): Promise<string> {
  const [row] = await getDb()
    .insert(sessions)
    .values({ userId, part: 1, topic: "core" })
    .returning({ id: sessions.id });
  return row.id;
}

/** What the backfill has not reached yet: the column NULL, overall untouched. */
async function unbackfill(userId: string, answerId: string) {
  await getDb()
    .update(feedback)
    .set({ overallCore: null })
    .where(and(eq(feedback.answerId, answerId), eq(feedback.userId, userId)));
}

let sessionA = "";
let sessionAOld = "";

before(async () => {
  if (skip) return;
  userA = await newUser("a");
  userB = await newUser("b");

  // A: one fresh answer. 6/6/6 + pronunciation 7 -> overall 6.5, core 6.0.
  sessionA = await newSession(userA);
  await answer(userA, sessionA, scored({ fluency: 6, lexical: 6, grammar: 6, pronunciation: 7 }, 6.5));

  // A: an older session whose only row is not backfilled yet.
  sessionAOld = await newSession(userA);
  const old = await answer(userA, sessionAOld, scored({ fluency: 5, lexical: 5, grammar: 5, pronunciation: 5 }, 5));
  await unbackfill(userA, old);

  // B: very different numbers, so any leak into A's aggregates shows.
  const sessionB = await newSession(userB);
  await answer(userB, sessionB, scored({ fluency: 8.5, lexical: 8.5, grammar: 8.5, pronunciation: 9 }, 8.5));
});

after(async () => {
  if (skip) return;
  const db = getDb();
  const ids = [userA, userB].filter(Boolean);
  await db.delete(mistakes).where(inArray(mistakes.userId, ids));
  await db.delete(feedback).where(inArray(feedback.userId, ids));
  await db.delete(answers).where(inArray(answers.userId, ids));
  await db.delete(sessions).where(inArray(sessions.userId, ids));
  await db.delete(users).where(inArray(users.id, ids));
});

describe("overall_core: written and read back", { skip }, () => {
  it("saveEvaluation stores overall_core next to an unchanged overall", async () => {
    const rows = await getDb()
      .select({ overall: feedback.overall, core: feedback.overallCore })
      .from(feedback)
      .innerJoin(answers, eq(answers.id, feedback.answerId))
      .where(and(eq(feedback.userId, userA), eq(answers.sessionId, sessionA)));
    assert.deepEqual(rows, [{ overall: "6.5", core: "6.0" }]);
  });

  it("the history view carries both, as strings", async () => {
    const found = await getSession(sessionA, userA);
    assert.equal(found?.answers[0].view?.overall, "6.5");
    assert.equal(found?.answers[0].view?.overallCore, "6.0");
  });
});

describe("overall_core: user isolation", { skip }, () => {
  it("A's score series never includes B's rows", async () => {
    const series = await scoreSeries(userA);
    assert.equal(series.length, 2);
    assert.ok(series.every((p) => p.overallCore === null || p.overallCore < 8), "B's 8.5 must not appear");
  });

  it("A's baseline, weekly and period averages are A's alone", async () => {
    const base = await baseline(userA);
    assert.equal(base.first.overallCore, 6, "only A's one backfilled row");
    const week = await weekComparison(userA);
    assert.equal(week.thisWeek.overallCore, 6);
    const [day] = await dailyAverages(userA);
    assert.equal(day.overallCore, 6);
    const [weekBucket] = await weeklyAverages(userA);
    assert.equal(weekBucket.overallCore, 6);
  });

  it("B sees only B's", async () => {
    const base = await baseline(userB);
    assert.equal(base.first.overallCore, 8.5);
    assert.equal(base.first.answers, 1);
    const sessionsB = await listSessions(userB);
    assert.equal(sessionsB.length, 1);
    assert.equal(sessionsB[0].overallCore, "8.5");
  });
});

describe("overall_core: rows the backfill has not reached", { skip }, () => {
  it("reads as null, never zero, while overall is still there", async () => {
    const series = await scoreSeries(userA);
    const old = series.find((p) => p.overall === 5);
    assert.ok(old, "the un-backfilled answer is still in the series");
    assert.equal(old.overallCore, null);
  });

  it("averages skip it instead of counting it as zero", async () => {
    const base = await baseline(userA);
    assert.equal(base.first.answers, 2, "both answers are in the bucket...");
    assert.equal(base.first.overall, 5.75, "...overall averages both (6.5 and 5)...");
    assert.equal(base.first.overallCore, 6, "...core averages only the backfilled one");

    const week = await weekComparison(userA);
    assert.equal(week.thisWeek.overall, 5.75);
    assert.equal(week.thisWeek.overallCore, 6);
  });

  it("the moving average over a mixed window uses the backfilled rows only", async () => {
    const series = await scoreSeries(userA);
    const latest = series[series.length - 1];
    assert.equal(latest.overallCoreMa, 6);
  });

  it("a session with no backfilled rows has a null core and a real overall", async () => {
    const rows = await listSessions(userA);
    const old = rows.find((row) => row.id === sessionAOld);
    assert.equal(old?.overall, "5.0");
    assert.equal(old?.overallCore, null);
  });

  it("the reopened view says null, and keeps the real overall", async () => {
    const found = await getSession(sessionAOld, userA);
    const view = found?.answers[0].view;
    assert.ok(view, "the answer still has a view");
    assert.equal(view.overall, "5.0");
    assert.equal(view.overallCore, null);
  });

  it("a user with no rows at all gets nulls, not zeros", async () => {
    const empty = await newUser("empty");
    try {
      const base = await baseline(empty);
      assert.equal(base.first.overallCore, null);
      const week = await weekComparison(empty);
      assert.equal(week.thisWeek.overallCore, null);
    } finally {
      await getDb().delete(users).where(eq(users.id, empty));
    }
  });
});
