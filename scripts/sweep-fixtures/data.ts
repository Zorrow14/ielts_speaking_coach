/**
 * Synthetic data for the responsive fixtures. Everything here is invented:
 * `.invalid` addresses, made-up transcripts and scores, nothing copied from a
 * database or an account. Several strings are deliberately awkward (a 60
 * character address, a 40 character unbroken word, a two digit streak) because
 * those are the strings that break layouts.
 */
import type { ActivityDay, BucketAverage, PromptWindow, RepeatedPair, ScorePoint } from "@/lib/db/progress";
import type { VocabEntry } from "@/lib/db/vocab";
import type { CriterionView, ResultView } from "@/lib/result-view";

/** 60 characters, one unbreakable token. */
export const LONG_EMAIL = "a.very.long.synthetic.learner.address.for.testing@example.invalid";
/** 40 characters, no spaces. */
export const LONG_WORD = "pneumonoultramicroscopicsilicovolcanocon";
export const LONG_PHRASE_URL = "https://example.invalid/a/very/long/path/that/never/breaks/for/layout/tests";

const FILLER_SENTENCE =
  "I think that in my hometown there are many places where people can relax after work and meet their friends. ";

export const LONG_TRANSCRIPT =
  FILLER_SENTENCE.repeat(9) + `${LONG_WORD} ${LONG_PHRASE_URL}`;

function criterion(
  key: CriterionView["key"],
  label: string,
  band: string | null,
  evidence: string[],
  details: string[] = [],
): CriterionView {
  return { key, label, band, evidence, details };
}

export const RESULT_WITH_PRONUNCIATION: ResultView = {
  criteria: [
    criterion("fluency", "Fluency and Coherence", "6.0", [
      "I think that in my hometown there are many places",
      "after work and meet their friends",
    ]),
    criterion("lexical", "Lexical Resource", "5.5", ["relax after work"], ["Range: some repetition of simple words"]),
    criterion("grammar", "Grammatical Range and Accuracy", "5.5", ["there are many places where people"], ["6 grammar errors in about 120 words"]),
    criterion(
      "pronunciation",
      "Pronunciation",
      "6.0",
      ["hometown", "relax"],
      ["Confidence: medium", "Word stress on longer words was inconsistent"],
    ),
  ],
  overall: "5.5",
  overallCore: "5.5",
  pronunciationConfidence: "medium",
  strengths: ["Answers stay on topic and give a reason.", "Good use of linking words."],
  nextSteps: [
    "Practise the article before singular countable nouns.",
    `Replace repeated simple words such as "good" with a more precise adjective.`,
  ],
  fillerNotes: ["Several 'um' pauses before key words."],
  repetitionNotes: ["The word 'people' appears nine times."],
  guardrails: [
    { code: "short_answer", message: "This answer was short, so the estimate is less reliable." },
  ],
  promptVersion: "v3.2",
  model: "synthetic-model",
  mistakes: [
    {
      category: "article",
      original: "I go to market every weekend",
      correction: "I go to the market every weekend",
      explanation: "Use the before a specific place.",
    },
    {
      category: "word_choice",
      original: LONG_WORD,
      correction: "a shorter and more natural word choice for this sentence",
      explanation: "A long explanation that goes on for a while so that the card has to wrap its text onto several lines on a narrow phone screen.",
    },
    {
      category: "preposition",
      original: "I am interested on music",
      correction: "I am interested in music",
      explanation: null,
    },
  ],
};

/** A feedback row the backfill never reached: no core overall. */
export const RESULT_NULL_CORE: ResultView = {
  ...RESULT_WITH_PRONUNCIATION,
  overall: "5.5",
  overallCore: null,
};

export const RESULT_LONG: ResultView = {
  ...RESULT_WITH_PRONUNCIATION,
  nextSteps: RESULT_WITH_PRONUNCIATION.nextSteps.concat([
    `Work on ${LONG_WORD}-style long words by splitting them into syllables and stressing the right one.`,
  ]),
};

export const QUESTION_PART1 = {
  topic: "Hometown",
  question: "Do you think the area where you live has changed a lot in the last few years?",
};

export const QUESTION_PART3_LONG = {
  topic: "Public spaces",
  question:
    "Some people say that governments should spend more money on public parks and libraries than on sports stadiums and shopping centres. To what extent do you think this is a sensible use of public money in a growing city?",
};

export const CUE_CARD = {
  topic: "A memorable journey",
  prompt: "Describe a journey you took that you still remember well.",
  bullets: [
    "where you went and who you went with",
    "how you travelled and how long it took",
    "what happened on the way",
    "and explain why this journey is so memorable for you",
  ],
};

export const RETRY_COMPARISON = {
  question: QUESTION_PART1.question,
  first: {
    answerId: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-11-20T09:00:00.000Z",
    attempt: 1,
    overallCore: 5.5,
    fluency: 5.5,
    lexical: 5.5,
    grammar: 5.5,
    durationSec: 48,
    wordCount: 96,
  },
  latest: {
    answerId: "00000000-0000-4000-8000-000000000002",
    createdAt: "2026-11-20T09:10:00.000Z",
    attempt: 2,
    overallCore: 6.0,
    fluency: 6.0,
    lexical: 5.5,
    grammar: 6.0,
    durationSec: 55,
    wordCount: 118,
  },
  delta: { overallCore: 0.5, fluency: 0.5, lexical: 0, grammar: 0.5 },
  fixed: [
    { category: "article", original: "I go to market", correction: "I go to the market", explanation: "Use the before a specific place." },
  ],
  repeated: [
    { category: "preposition", original: "interested on", correction: "interested in", explanation: "Say interested in." },
  ],
  introduced: [
    { category: "word_choice", original: LONG_WORD, correction: "a more natural phrase for that idea", explanation: null },
  ],
};

const DAYS = ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-14", "2026-11-15", "2026-11-17", "2026-11-18", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-24", "2026-11-25"];

export const SERIES: ScorePoint[] = DAYS.map((day, index) => {
  const base = 5 + (index % 5) * 0.25 + index * 0.05;
  const round = (n: number) => Math.round(n * 2) / 2;
  const withPron = index !== 4;
  return {
    answerId: `00000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
    createdAt: `${day}T08:30:00.000Z`,
    part: (index % 3) + 1,
    overall: round(base),
    overallCore: round(base),
    fluency: round(base + 0.25),
    lexical: round(base - 0.25),
    grammar: round(base),
    pronunciation: withPron ? round(base + 0.5) : null,
    overallMa: round(base),
    overallCoreMa: base,
    fluencyMa: base + 0.2,
    lexicalMa: base - 0.2,
    grammarMa: base,
    pronunciationMa: withPron ? base + 0.4 : null,
    promptVersion: index < 7 ? "v3.1" : "v3.2",
  };
});

export const ACTIVITY: ActivityDay[] = DAYS.map((day, index) => ({ day, answers: 1 + (index % 4) }));

export const PROMPT_WINDOWS: PromptWindow[] = [
  { promptVersion: "v3.1", model: "synthetic-model", firstAt: "2026-11-10T08:30:00.000Z", lastAt: "2026-11-18T08:30:00.000Z", answers: 7 },
  { promptVersion: "v3.2", model: "synthetic-model", firstAt: "2026-11-20T08:30:00.000Z", lastAt: "2026-11-25T08:30:00.000Z", answers: 5 },
];

export const BUCKET_FIRST: BucketAverage = {
  answers: 5,
  overall: 5.2,
  overallCore: 5.15,
  fluency: 5.4,
  lexical: 5.0,
  grammar: 5.05,
  pronunciation: 5.6,
};
export const BUCKET_RECENT: BucketAverage = {
  answers: 5,
  overall: 5.9,
  overallCore: 5.85,
  fluency: 6.1,
  lexical: 5.7,
  grammar: 5.75,
  pronunciation: 6.0,
};
export const BUCKET_LAST_WEEK: BucketAverage = { ...BUCKET_FIRST, answers: 4, overallCore: 5.5 };

export const REPEATED: RepeatedPair[] = [
  {
    category: "article",
    original: "I go to market",
    correction: "I go to the market",
    explanation: "Use the before a specific place.",
    total: 7,
    last7: 4,
    previous7: 3,
    change: 1,
    latestAnswerId: "00000000-0000-4000-8000-000000000103",
    latestAt: "2026-11-25T08:30:00.000Z",
  },
  {
    category: "word_choice",
    original: LONG_WORD,
    correction: "a shorter and more natural word choice for this sentence",
    explanation: "A long explanation that wraps onto several lines on a narrow phone screen.",
    total: 3,
    last7: 1,
    previous7: 2,
    change: -1,
    latestAnswerId: "00000000-0000-4000-8000-000000000104",
    latestAt: "2026-11-24T08:30:00.000Z",
  },
];

export const VOCAB: VocabEntry[] = [
  {
    id: "00000000-0000-4000-8000-000000000201",
    phrase: "a breath of fresh air",
    meaning: "something new and refreshing",
    example: "Moving to a smaller town was a breath of fresh air.",
    sourceAnswerId: "00000000-0000-4000-8000-000000000103",
    nextReview: "2026-11-27T00:00:00.000Z",
    intervalDays: 3,
    reviewCount: 2,
    createdAt: "2026-11-20T08:00:00.000Z",
  },
  {
    id: "00000000-0000-4000-8000-000000000202",
    phrase: LONG_WORD,
    meaning: "a very long made-up word used to test wrapping inside a list item on a phone",
    example: null,
    sourceAnswerId: null,
    nextReview: null,
    intervalDays: 1,
    reviewCount: 0,
    createdAt: "2026-11-21T08:00:00.000Z",
  },
];

/** A settings summary with a 60 character address (no practice data). */
export const SETTINGS_SUMMARY = {
  email: LONG_EMAIL,
  emailVerified: true,
  createdAt: "2026-10-01T00:00:00.000Z",
  role: "admin" as const,
  methods: [
    { provider: "github" as const, createdAt: "2026-10-01T00:00:00.000Z" },
    { provider: "credentials" as const, createdAt: "2026-10-02T00:00:00.000Z" },
  ],
  hasPassword: true,
};
