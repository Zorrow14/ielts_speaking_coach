/**
 * Two-user isolation through EVERY exported query function in queries.ts,
 * progress.ts and vocab.ts, plus the two ownership gaps found in Stage 0.
 *
 * B owns the data; A asks for it. Every read must come back empty or null for
 * A, every update and delete must match nothing, and B's rows must be
 * unchanged afterwards. Each function that takes a user id is listed in
 * `covered` and a test fails if the module grows an export that is not.
 *
 * Skips without DATABASE_URL; disposable branch only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import { getDb } from "../../lib/db";
import * as queries from "../../lib/db/queries";
import * as progress from "../../lib/db/progress";
import * as vocab from "../../lib/db/vocab";
import {
  createTracker,
  evaluationFixture,
  provenance,
  scoredFixture,
  seedAnswer,
  skip,
} from "./helpers";

const t = createTracker();
let userA = "";
let userB = "";
let b: { sessionId: string; answerId: string; retryId: string; token: string };

before(async () => {
  if (skip) return;
  userA = await t.user({ label: "iso-a" });
  userB = await t.user({ label: "iso-b" });
  const token = randomUUID();
  const first = await seedAnswer(userB, { clientToken: token });
  const retry = await seedAnswer(userB, { retryOf: first.answerId });
  b = { ...first, retryId: retry.answerId, token };
  await vocab.addVocab(userB, { phrase: "b-only phrase", sourceAnswerId: first.answerId });
});

after(async () => {
  await t.cleanup();
});

describe("two-user isolation: queries.ts", { skip }, () => {
  it("recentTopics, listSessions, getSession, getAnswerForUser, getAnswerDetail, getAnswerByClientToken", async () => {
    assert.ok((await queries.recentTopics(userB)).length > 0, "B sees their topics");
    assert.deepEqual(await queries.recentTopics(userA), []);

    assert.ok((await queries.listSessions(userB)).length > 0);
    assert.deepEqual(await queries.listSessions(userA), []);

    assert.ok(await queries.getSession(b.sessionId, userB));
    assert.equal(await queries.getSession(b.sessionId, userA), null);

    assert.ok(await queries.getAnswerForUser(b.answerId, userB));
    assert.equal(await queries.getAnswerForUser(b.answerId, userA), null);

    assert.ok(await queries.getAnswerDetail(b.answerId, userB));
    assert.equal(await queries.getAnswerDetail(b.answerId, userA), null);

    assert.ok(await queries.getAnswerByClientToken(userB, b.token));
    assert.equal(await queries.getAnswerByClientToken(userA, b.token), null);
  });

  it("sessionBelongsToUser, rootAttemptId, getRetryComparison", async () => {
    assert.equal(await queries.sessionBelongsToUser(b.sessionId, userB), true);
    assert.equal(await queries.sessionBelongsToUser(b.sessionId, userA), false);

    assert.equal(await queries.rootAttemptId(userB, b.retryId), b.answerId);
    assert.equal(await queries.rootAttemptId(userA, b.retryId), null);
    assert.equal(await queries.rootAttemptId(userA, b.answerId), null);

    assert.ok(await queries.getRetryComparison(userB, b.answerId));
    assert.equal(await queries.getRetryComparison(userA, b.answerId), null);
    assert.equal(await queries.getRetryComparison(userA, b.retryId), null);
  });

  it("createSession writes under the user it is given and nobody else", async () => {
    const id = await queries.createSession({ userId: userA, part: 2, topic: "a-owned" });
    assert.equal(await queries.sessionBelongsToUser(id, userA), true);
    assert.equal(await queries.sessionBelongsToUser(id, userB), false);
  });

  it("every exported function that takes a user id is covered here", () => {
    const covered = new Set([
      "recentTopics", "createSession", "sessionBelongsToUser", "saveEvaluation",
      "listSessions", "getSession", "getAnswerForUser", "getAnswerDetail",
      "getAnswerByClientToken", "rootAttemptId", "getRetryComparison",
      "isUniqueViolation", "SessionNotOwnedError",
    ]);
    const exported = Object.keys(queries).filter((k) => typeof (queries as Record<string, unknown>)[k] === "function");
    assert.deepEqual(exported.filter((k) => !covered.has(k)), [], "new export without an isolation test");
  });
});

describe("two-user isolation: progress.ts", { skip }, () => {
  it("A sees nothing of B's scores, activity, streak or mistakes", async () => {
    const [series, daily, weekly, act, streak, cats, pairs, fix, base, prompts, week, retries] =
      await Promise.all([
        progress.scoreSeries(userA),
        progress.dailyAverages(userA),
        progress.weeklyAverages(userA),
        progress.activity(userA),
        progress.currentStreak(userA),
        progress.mistakesByCategory(userA),
        progress.repeatedPairs(userA),
        progress.fixTheseFirst(userA),
        progress.baseline(userA),
        progress.promptWindows(userA),
        progress.weekComparison(userA),
        progress.retrySeries(userA),
      ]);

    assert.deepEqual(series, []);
    assert.deepEqual(daily, []);
    assert.deepEqual(weekly, []);
    assert.equal(streak, 0);
    assert.deepEqual(cats, []);
    assert.deepEqual(pairs, []);
    assert.deepEqual(fix, []);
    assert.deepEqual(prompts, []);
    assert.deepEqual(retries, []);
    assert.ok(act.every((d) => d.answers === 0), "no activity for A");
    assert.equal(base.comparable, false, "no baseline for A");
    assert.equal(week.thisWeek.answers, 0, "no week figures for A");
    assert.equal(week.lastWeek.answers, 0);
  });

  it("the same calls DO return B's data for B (so the empties above mean something)", async () => {
    assert.ok((await progress.scoreSeries(userB)).length >= 1);
    assert.ok((await progress.dailyAverages(userB)).length >= 1);
    assert.ok((await progress.mistakesByCategory(userB)).length >= 1);
    assert.ok((await progress.activity(userB)).some((d) => d.answers > 0));
    assert.ok((await progress.currentStreak(userB)) >= 1);
    assert.ok((await progress.retrySeries(userB)).length >= 1);
  });

  it("every exported progress function is covered here", () => {
    const covered = new Set([
      "scoreSeries", "dailyAverages", "weeklyAverages", "activity", "currentStreak",
      "mistakesByCategory", "repeatedPairs", "fixTheseFirst", "baseline",
      "promptWindows", "weekComparison", "retrySeries",
    ]);
    const exported = Object.keys(progress).filter((k) => typeof (progress as Record<string, unknown>)[k] === "function");
    assert.deepEqual(exported.filter((k) => !covered.has(k)), []);
  });
});

describe("two-user isolation: vocab.ts", { skip }, () => {
  it("A cannot list, count, review, update, delete or be due B's phrases", async () => {
    const [mine] = await vocab.listVocab(userB, { search: "b-only phrase" });
    assert.ok(mine);

    assert.deepEqual(await vocab.listVocab(userA), []);
    assert.deepEqual(await vocab.dueForReview(userA), []);
    assert.deepEqual(await vocab.vocabCounts(userA), { total: 0, fromFeedback: 0, due: 0 });
    assert.equal(await vocab.recordReview(userA, mine.id, "got_it"), null);
    assert.equal(await vocab.updateVocab(userA, mine.id, { phrase: "hijack" }), null);
    assert.equal(await vocab.updateVocab(userA, mine.id, {}), null, "even a no-op update leaks nothing");
    assert.equal(await vocab.deleteVocab(userA, mine.id), false);

    const [still] = await vocab.listVocab(userB, { search: "b-only phrase" });
    assert.equal(still?.phrase, "b-only phrase");
    assert.equal(still?.reviewCount, 0, "B's review state is unchanged");
    assert.ok((await vocab.vocabCounts(userB)).total >= 1);
  });

  it("every exported vocab function is covered here", () => {
    const covered = new Set([
      "listVocab", "addVocab", "updateVocab", "deleteVocab", "dueForReview",
      "recordReview", "vocabCounts", "nextInterval",
    ]);
    const exported = Object.keys(vocab).filter((k) => typeof (vocab as Record<string, unknown>)[k] === "function");
    assert.deepEqual(exported.filter((k) => !covered.has(k)), []);
  });
});

describe("ownership gaps found in Stage 0", { skip }, () => {
  it("saveEvaluation into someone else's session throws SessionNotOwnedError and writes nothing", async () => {
    const countB = async () =>
      (
        (await getDb().execute(sql`
          select (select count(*) from answers where session_id = ${b.sessionId})::int as a,
                 (select count(*) from feedback where user_id = ${userA})::int as f,
                 (select count(*) from mistakes where user_id = ${userA})::int as m
        `)).rows[0]
      );
    const before = await countB();

    await assert.rejects(
      () =>
        queries.saveEvaluation({
          userId: userA,
          sessionId: b.sessionId, // B's session
          question: "smuggled?",
          durationSec: 30,
          evaluation: evaluationFixture(),
          scored: scoredFixture,
          provenance,
        }),
      queries.SessionNotOwnedError,
    );
    assert.deepEqual(await countB(), before, "no answer, feedback or mistake was written");

    await assert.rejects(
      () =>
        queries.saveEvaluation({
          userId: userA,
          sessionId: randomUUID(), // no such session
          question: "ghost?",
          durationSec: 30,
          evaluation: evaluationFixture(),
          scored: scoredFixture,
          provenance,
        }),
      queries.SessionNotOwnedError,
    );
  });

  it("saveEvaluation still works for the owner, including a retry of the owner's answer", async () => {
    const first = await seedAnswer(userA);
    const retry = await seedAnswer(userA, { retryOf: first.answerId });
    assert.equal(await queries.rootAttemptId(userA, retry.answerId), first.answerId);
  });

  it("addVocab with another user's sourceAnswerId stores NO source (a manual entry), not a pointer into their data", async () => {
    const entry = await vocab.addVocab(userA, {
      phrase: "tries to attach",
      sourceAnswerId: b.answerId, // B's answer
    });
    assert.equal(entry.sourceAnswerId, null);
    assert.equal(entry.phrase, "tries to attach");

    const raw = await getDb().execute(
      sql`select source_answer_id from vocab_notebook where id = ${entry.id}`,
    );
    assert.deepEqual(raw.rows[0], { source_answer_id: null });
  });

  it("addVocab keeps the owner's own sourceAnswerId, and a nonexistent one is also null", async () => {
    const own = await seedAnswer(userA);
    const linked = await vocab.addVocab(userA, { phrase: "mine", sourceAnswerId: own.answerId });
    assert.equal(linked.sourceAnswerId, own.answerId);

    const ghost = await vocab.addVocab(userA, { phrase: "ghost", sourceAnswerId: randomUUID() });
    assert.equal(ghost.sourceAnswerId, null);
  });
});

describe("module hygiene", () => {
  it("lib/db/admin.ts neither imports nor names the practice-data tables", () => {
    const src = readFileSync(join(process.cwd(), "lib", "db", "admin.ts"), "utf8");
    for (const word of ["answers", "feedback", "mistakes", "vocab_notebook", "vocabNotebook"]) {
      // Allow the word only inside the header comment, which explains the rule.
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "");
      assert.ok(!code.includes(word), `admin.ts must not mention ${word}`);
    }
  });
});
