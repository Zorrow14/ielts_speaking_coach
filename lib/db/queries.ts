/**
 * Every query in here filters by user_id, including the ones that could get
 * away with filtering by a child key alone.
 *
 * Note on atomicity: the neon-http driver has no interactive transactions
 * (`db.transaction()` throws). `db.batch()` does run its statements inside one
 * Neon HTTP transaction, so saveEvaluation generates its own UUIDs up front -
 * that makes the inserts independent of each other and lets them go in a
 * single atomic batch.
 */
import { randomUUID } from "node:crypto";
import type { BatchItem } from "drizzle-orm/batch";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "./index";
import { pgErrorInfo } from "./pg-error";
import { answers, feedback, mistakes, sessions } from "./schema";
import { evaluationSchema, type Evaluation, type Part } from "../schemas";
import {
  buildResultView,
  type ResultView,
  type ScoresForView,
} from "../result-view";
import type { Scored } from "../scoring";
import type { EvaluationProvenance } from "../gemini";

/** Topics from the user's recent sessions, used to steer the next question away. */
export async function recentTopics(
  userId: string,
  limit = 12,
): Promise<string[]> {
  const db = getDb();
  const rows = await db
    .select({ topic: sessions.topic })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNotNull(sessions.topic)))
    .orderBy(desc(sessions.startedAt))
    .limit(limit);

  const seen = new Set<string>();
  for (const row of rows) {
    const topic = row.topic?.trim();
    if (topic) seen.add(topic);
  }
  return [...seen];
}

/** Creates the session row for a new attempt. */
export async function createSession(input: {
  userId: string;
  part: Part;
  topic: string | null;
}): Promise<string> {
  const db = getDb();
  const [row] = await db
    .insert(sessions)
    .values({ userId: input.userId, part: input.part, topic: input.topic })
    .returning({ id: sessions.id });
  if (!row) throw new Error("Could not create the practice session.");
  return row.id;
}

/** Confirms a session belongs to this user before anything is written to it. */
export async function sessionBelongsToUser(
  sessionId: string,
  userId: string,
): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .limit(1);
  return Boolean(row);
}

/** The session passed to saveEvaluation is not this user's (or does not exist). */
export class SessionNotOwnedError extends Error {
  constructor() {
    super("That session does not belong to this user.");
    this.name = "SessionNotOwnedError";
  }
}

/**
 * Writes the answer, its feedback and its mistakes in one atomic batch.
 * Returns the new answer id. Throws SessionNotOwnedError, writing nothing,
 * when the session is not this user's.
 */
export async function saveEvaluation(input: {
  userId: string;
  sessionId: string;
  question: string;
  durationSec: number;
  evaluation: Evaluation;
  /** Bands and overall computed in lib/scoring.ts, not by the model. */
  scored: Scored;
  provenance: EvaluationProvenance;
  /** Idempotency key from the browser; the unique index rejects a repeat. */
  clientToken?: string | null;
  /**
   * The answer this one is a second go at, if any. Resolved to the ROOT
   * attempt before insert, so retry-of-a-retry still points at the original.
   */
  retryOfAnswerId?: string | null;
}): Promise<string> {
  const db = getDb();
  const answerId = randomUUID();
  const transcript = input.evaluation.transcript.trim();
  const wordCount = transcript ? transcript.split(/\s+/).length : 0;
  const { bands } = input.scored;

  // Flatten the chain: a retry of a retry belongs to the original attempt.
  // Keeping retry_of_answer_id one level deep makes "exclude retries" a plain
  // `is null` test everywhere instead of a recursive CTE.
  const retryOf = input.retryOfAnswerId
    ? await rootAttemptId(input.userId, input.retryOfAnswerId)
    : null;

  // Typed as BatchItem because the statements target different tables.
  const writes: Array<BatchItem<"pg">> = [
    // Ownership in SQL: the row exists only if the session is this user's.
    // For anyone else's session nothing is inserted, and the feedback insert
    // below then fails its answer_id FK, which aborts the whole batch.
    db.execute(sql`
      insert into answers
        (id, session_id, user_id, question, transcript, duration_sec,
         word_count, client_token, retry_of_answer_id)
      select ${answerId}::uuid, s.id, ${input.userId}::uuid, ${input.question},
             ${transcript}, ${input.durationSec}::int, ${wordCount}::int,
             ${input.clientToken ?? null}::text, ${retryOf}::uuid
      from sessions s
      where s.id = ${input.sessionId}::uuid and s.user_id = ${input.userId}::uuid
    `),
    db.insert(feedback).values({
      id: randomUUID(),
      answerId,
      userId: input.userId,
      fluency: bands.fluency.toFixed(1),
      lexical: bands.lexical.toFixed(1),
      grammar: bands.grammar.toFixed(1),
      pronunciationEst:
        bands.pronunciation === null ? null : bands.pronunciation.toFixed(1),
      pronunciationConfidence: input.evaluation.pronunciation.confidence,
      overall: input.scored.overall.toFixed(1),
      overallCore: input.scored.overallCore.toFixed(1),
      strengths: input.evaluation.strengths,
      nextSteps: input.evaluation.next_steps,
      evidence: {
        fluency: input.evaluation.fluency.evidence,
        lexical: input.evaluation.lexical.evidence,
        grammar: input.evaluation.grammar.evidence,
        pronunciation: input.evaluation.pronunciation.evidence,
      },
      guardrails: input.scored.guardrails,
      promptVersion: input.provenance.promptVersion,
      model: input.provenance.model,
      rawJson: input.evaluation,
    }),
  ];

  for (const mistake of input.evaluation.mistakes) {
    writes.push(
      db.insert(mistakes).values({
        id: randomUUID(),
        answerId,
        userId: input.userId,
        category: mistake.category,
        original: mistake.original,
        correction: mistake.correction,
        explanation: mistake.explanation,
      }),
    );
  }

  // db.batch requires a non-empty tuple; writes always holds at least two.
  try {
    await db.batch(writes as [BatchItem<"pg">, ...Array<BatchItem<"pg">>]);
  } catch (error) {
    // The answer insert matched no session of this user, so the feedback row
    // had no answer to point at. Nothing was written.
    const { code, constraint } = pgErrorInfo(error);
    if (code === "23503" && constraint === "feedback_answer_id_answers_id_fk") {
      throw new SessionNotOwnedError();
    }
    throw error;
  }
  return answerId;
}

export type HistorySession = {
  id: string;
  part: number;
  topic: string | null;
  startedAt: Date;
  answerCount: number;
  /** Mean of the answers' overall bands, all four criteria. Unchanged. */
  overall: string | null;
  /**
   * Mean of overall_core over the answers that have it. Null when none of the
   * session's rows have been backfilled yet.
   */
  overallCore: string | null;
  /**
   * Whether any marked answer in the session has a pronunciation figure. The
   * history list shows the overall-with-pronunciation only when it does.
   */
  hasPronunciation: boolean;
};

/** Session list for the history page: newest first. */
export async function listSessions(
  userId: string,
  limit = 50,
): Promise<HistorySession[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: sessions.id,
      part: sessions.part,
      topic: sessions.topic,
      startedAt: sessions.startedAt,
      answerCount: sql<number>`count(distinct ${answers.id})::int`,
      overall: sql<string | null>`round(avg(${feedback.overall}), 1)::text`,
      overallCore: sql<string | null>`round(avg(${feedback.overallCore}), 1)::text`,
      hasPronunciation: sql<boolean>`coalesce(bool_or(${feedback.pronunciationEst} is not null), false)`,
    })
    .from(sessions)
    .leftJoin(
      answers,
      and(eq(answers.sessionId, sessions.id), eq(answers.userId, userId)),
    )
    .leftJoin(
      feedback,
      and(eq(feedback.answerId, answers.id), eq(feedback.userId, userId)),
    )
    .where(eq(sessions.userId, userId))
    .groupBy(sessions.id, sessions.part, sessions.topic, sessions.startedAt)
    .orderBy(desc(sessions.startedAt))
    .limit(limit);

  return rows;
}

export type SavedAnswer = {
  id: string;
  question: string;
  transcript: string;
  durationSec: number | null;
  wordCount: number | null;
  createdAt: Date;
  /**
   * The same view the live result screen renders, rebuilt from storage: final
   * bands from the feedback columns, supporting detail from the stored model
   * output. Null when the answer has no saved marking.
   */
  view: ResultView | null;
};

/** One session with every saved answer and its rebuilt result view. */
export async function getSession(
  sessionId: string,
  userId: string,
): Promise<{
  session: { id: string; part: number; topic: string | null; startedAt: Date };
  answers: SavedAnswer[];
} | null> {
  const db = getDb();

  const [sessionRow] = await db
    .select({
      id: sessions.id,
      part: sessions.part,
      topic: sessions.topic,
      startedAt: sessions.startedAt,
    })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .limit(1);
  if (!sessionRow) return null;

  const answerRows = await db
    .select({
      id: answers.id,
      question: answers.question,
      transcript: answers.transcript,
      durationSec: answers.durationSec,
      wordCount: answers.wordCount,
      createdAt: answers.createdAt,
      fluency: feedback.fluency,
      lexical: feedback.lexical,
      grammar: feedback.grammar,
      pronunciationEst: feedback.pronunciationEst,
      overall: feedback.overall,
      overallCore: feedback.overallCore,
      guardrails: feedback.guardrails,
      promptVersion: feedback.promptVersion,
      model: feedback.model,
      rawJson: feedback.rawJson,
    })
    .from(answers)
    .leftJoin(
      feedback,
      and(eq(feedback.answerId, answers.id), eq(feedback.userId, userId)),
    )
    .where(and(eq(answers.sessionId, sessionId), eq(answers.userId, userId)))
    .orderBy(answers.createdAt);

  return {
    session: sessionRow,
    answers: answerRows.map((row) => ({
      id: row.id,
      question: row.question,
      transcript: row.transcript,
      durationSec: row.durationSec,
      wordCount: row.wordCount,
      createdAt: row.createdAt,
      view: rebuildView(row),
    })),
  };
}

/**
 * Rebuilds a result view from one joined feedback row.
 *
 * The stored model output is re-validated rather than trusted: it was valid
 * when written, but the schema can move underneath it, and a feedback row from
 * an older prompt version should degrade to "no saved marking" rather than
 * crash the history page.
 */
function rebuildView(row: {
  fluency: string | null;
  lexical: string | null;
  grammar: string | null;
  pronunciationEst: string | null;
  overall: string | null;
  overallCore: string | null;
  guardrails: Array<{ code: string; message: string }> | null;
  promptVersion: string | null;
  model: string | null;
  rawJson: unknown;
}): ResultView | null {
  if (row.overall === null || row.fluency === null) return null;

  const parsed = evaluationSchema.safeParse(row.rawJson);
  if (!parsed.success) return null;

  return buildResultView({
    evaluation: parsed.data,
    scored: {
      bands: {
        fluency: Number(row.fluency),
        lexical: Number(row.lexical ?? row.fluency),
        grammar: Number(row.grammar ?? row.fluency),
        pronunciation:
          row.pronunciationEst === null ? null : Number(row.pronunciationEst),
      },
      overall: Number(row.overall),
      // Null until the 0007 backfill reaches this row: passed through as
      // null rather than recomputed here, so "not computed" stays visible.
      overallCore: row.overallCore === null ? null : Number(row.overallCore),
      guardrails: (row.guardrails ?? []) as Scored["guardrails"],
    } satisfies ScoresForView,
    provenance: {
      promptVersion: row.promptVersion ?? "unknown",
      model: row.model ?? "unknown",
    },
  });
}

/**
 * One answer with the part it belongs to, for the model-answer route.
 * Filtered by user_id on both tables, so another user's id looks like a miss.
 */
export async function getAnswerForUser(
  answerId: string,
  userId: string,
): Promise<{ question: string; transcript: string; part: Part } | null> {
  const db = getDb();
  const [row] = await db
    .select({
      question: answers.question,
      transcript: answers.transcript,
      part: sessions.part,
    })
    .from(answers)
    .innerJoin(
      sessions,
      and(eq(sessions.id, answers.sessionId), eq(sessions.userId, userId)),
    )
    .where(and(eq(answers.id, answerId), eq(answers.userId, userId)))
    .limit(1);

  if (!row) return null;
  // The part column is constrained to 1-3 by sessions_part_valid.
  return { ...row, part: row.part as Part };
}

/**
 * One answer with its rebuilt result view, for deep links from the mistake
 * history. Filtered by user_id on both tables.
 */
export async function getAnswerDetail(
  answerId: string,
  userId: string,
): Promise<{
  answer: SavedAnswer;
  session: { id: string; part: number; topic: string | null };
} | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: answers.id,
      question: answers.question,
      transcript: answers.transcript,
      durationSec: answers.durationSec,
      wordCount: answers.wordCount,
      createdAt: answers.createdAt,
      sessionId: sessions.id,
      part: sessions.part,
      topic: sessions.topic,
      fluency: feedback.fluency,
      lexical: feedback.lexical,
      grammar: feedback.grammar,
      pronunciationEst: feedback.pronunciationEst,
      overall: feedback.overall,
      overallCore: feedback.overallCore,
      guardrails: feedback.guardrails,
      promptVersion: feedback.promptVersion,
      model: feedback.model,
      rawJson: feedback.rawJson,
    })
    .from(answers)
    .innerJoin(
      sessions,
      and(eq(sessions.id, answers.sessionId), eq(sessions.userId, userId)),
    )
    .leftJoin(
      feedback,
      and(eq(feedback.answerId, answers.id), eq(feedback.userId, userId)),
    )
    .where(and(eq(answers.id, answerId), eq(answers.userId, userId)))
    .limit(1);

  if (!row) return null;

  return {
    answer: {
      id: row.id,
      question: row.question,
      transcript: row.transcript,
      durationSec: row.durationSec,
      wordCount: row.wordCount,
      createdAt: row.createdAt,
      view: rebuildView(row),
    },
    session: { id: row.sessionId, part: row.part, topic: row.topic },
  };
}

/** Postgres unique-violation, raised when the same client token is saved twice. */
export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  if (code === "23505") return true;
  const message = error instanceof Error ? error.message : "";
  return /duplicate key value|unique constraint/i.test(message);
}

export type SavedResult = {
  answerId: string;
  sessionId: string;
  question: string;
  transcript: string;
  durationSec: number | null;
  wordCount: number | null;
  view: ResultView | null;
};

/**
 * Looks up an already-marked answer by its idempotency token.
 *
 * This is what makes /api/evaluate safe to retry: a double tap, or a retry
 * after a timeout where the first request actually succeeded, finds the
 * existing result instead of paying for a second evaluation.
 */
export async function getAnswerByClientToken(
  userId: string,
  clientToken: string,
): Promise<SavedResult | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: answers.id,
      sessionId: answers.sessionId,
      question: answers.question,
      transcript: answers.transcript,
      durationSec: answers.durationSec,
      wordCount: answers.wordCount,
      fluency: feedback.fluency,
      lexical: feedback.lexical,
      grammar: feedback.grammar,
      pronunciationEst: feedback.pronunciationEst,
      overall: feedback.overall,
      overallCore: feedback.overallCore,
      guardrails: feedback.guardrails,
      promptVersion: feedback.promptVersion,
      model: feedback.model,
      rawJson: feedback.rawJson,
    })
    .from(answers)
    .leftJoin(
      feedback,
      and(eq(feedback.answerId, answers.id), eq(feedback.userId, userId)),
    )
    .where(
      and(eq(answers.userId, userId), eq(answers.clientToken, clientToken)),
    )
    .limit(1);

  if (!row) return null;

  return {
    answerId: row.id,
    sessionId: row.sessionId,
    question: row.question,
    transcript: row.transcript,
    durationSec: row.durationSec,
    wordCount: row.wordCount,
    view: rebuildView(row),
  };
}

// --- Retry and comparison (feature A) --------------------------------------

/**
 * The original attempt behind an answer id, scoped to the user.
 *
 * Returns the id itself when it is already an original. Returns null when the
 * id is not this user's, which is what stops a retry being attached to
 * somebody else's answer: the insert then stores null rather than a foreign
 * row. One level is enough because every retry is stored flat.
 */
export async function rootAttemptId(
  userId: string,
  answerId: string,
): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ id: answers.id, retryOf: answers.retryOfAnswerId })
    .from(answers)
    .where(and(eq(answers.id, answerId), eq(answers.userId, userId)))
    .limit(1);
  if (!row) return null;
  return row.retryOf ?? row.id;
}

export type AttemptScores = {
  answerId: string;
  createdAt: string;
  attempt: number;
  overall: number | null;
  /** Fluency, lexical and grammar only. Null until backfilled. */
  overallCore: number | null;
  fluency: number | null;
  lexical: number | null;
  grammar: number | null;
  pronunciation: number | null;
  durationSec: number | null;
  wordCount: number | null;
  transcript: string;
  mistakes: Array<{
    category: string;
    original: string;
    correction: string;
    explanation: string | null;
  }>;
};

export type RetryComparison = {
  question: string;
  first: AttemptScores;
  latest: AttemptScores;
  /** Deltas, latest minus first. Null where either side has no band. */
  delta: {
    overall: number | null;
    overallCore: number | null;
    fluency: number | null;
    lexical: number | null;
    grammar: number | null;
  };
  /** In the first attempt, gone from the latest. */
  fixed: AttemptScores["mistakes"];
  /** Present in both, matched on the folded original text. */
  repeated: AttemptScores["mistakes"];
  /** New in the latest attempt. */
  introduced: AttemptScores["mistakes"];
};

/** Case and whitespace folded, matching how repeated mistakes group in SQL. */
function fold(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Two attempts at one question, side by side.
 *
 * `answerId` may be either attempt; the root is resolved first, so the
 * comparison is the same whichever one the UI happens to be showing. Every
 * statement filters by user_id.
 */
export async function getRetryComparison(
  userId: string,
  answerId: string,
): Promise<RetryComparison | null> {
  const db = getDb();
  const rootId = await rootAttemptId(userId, answerId);
  if (!rootId) return null;

  const result = await db.execute(sql`
    select
      a.id, a.question, a.transcript, a.duration_sec, a.word_count,
      a.created_at, a.retry_of_answer_id,
      f.overall, f.overall_core, f.fluency, f.lexical, f.grammar, f.pronunciation_est,
      coalesce(
        (select jsonb_agg(jsonb_build_object(
            'category', m.category,
            'original', m.original,
            'correction', m.correction,
            'explanation', m.explanation)
          order by m.created_at)
         from mistakes m
         where m.answer_id = a.id and m.user_id = ${userId}),
        '[]'::jsonb
      ) as mistakes
    from answers a
      join feedback f on f.answer_id = a.id and f.user_id = ${userId}
    where a.user_id = ${userId}
      and (a.id = ${rootId} or a.retry_of_answer_id = ${rootId})
    order by a.created_at
  `);

  if (result.rows.length < 2) return null;

  const attempts: AttemptScores[] = result.rows.map((row, index) => {
    const r = row as Record<string, unknown>;
    return {
      answerId: String(r.id),
      createdAt: new Date(r.created_at as string).toISOString(),
      attempt: index + 1,
      overall: numOrNull(r.overall),
      overallCore: numOrNull(r.overall_core),
      fluency: numOrNull(r.fluency),
      lexical: numOrNull(r.lexical),
      grammar: numOrNull(r.grammar),
      pronunciation: numOrNull(r.pronunciation_est),
      durationSec: r.duration_sec === null ? null : Number(r.duration_sec),
      wordCount: r.word_count === null ? null : Number(r.word_count),
      transcript: String(r.transcript ?? ""),
      mistakes: (r.mistakes ?? []) as AttemptScores["mistakes"],
    };
  });

  const first = attempts[0];
  const latest = attempts[attempts.length - 1];

  const firstKeys = new Set(first.mistakes.map((m) => fold(m.original)));
  const latestKeys = new Set(latest.mistakes.map((m) => fold(m.original)));

  const diff = (a: number | null, b: number | null) =>
    a === null || b === null ? null : Math.round((a - b) * 10) / 10;

  return {
    question: String((result.rows[0] as Record<string, unknown>).question ?? ""),
    first,
    latest,
    delta: {
      overall: diff(latest.overall, first.overall),
      overallCore: diff(latest.overallCore, first.overallCore),
      fluency: diff(latest.fluency, first.fluency),
      lexical: diff(latest.lexical, first.lexical),
      grammar: diff(latest.grammar, first.grammar),
    },
    fixed: first.mistakes.filter((m) => !latestKeys.has(fold(m.original))),
    repeated: latest.mistakes.filter((m) => firstKeys.has(fold(m.original))),
    introduced: latest.mistakes.filter((m) => !firstKeys.has(fold(m.original))),
  };
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
