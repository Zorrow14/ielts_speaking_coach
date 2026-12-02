/**
 * The fixture pages for the responsive sweep (RESPONSIVE_PLAN.md D-ii).
 *
 * Each fixture is the content of a signed-in screen, rendered from SYNTHETIC
 * data, inside the same shell the real layout builds (see document.tsx).
 *
 * HOW FAITHFUL EACH ONE IS. This matters, because a measurement is only as
 * good as the markup it was taken from:
 *
 *   REAL      the component itself, imported from components/ or app/. Changes
 *             to it show up here with no edit.
 *   COPY      JSX copied from a server page that needs the database to render
 *             (app/page.tsx, progress, weekly, mistakes, vocab, settings), with
 *             fixture data in place of queries. A copy CAN DRIFT from the real
 *             page. The generator records a hash of each copied source file in
 *             fixtures.json and warns when it changes (see `copies` below); the
 *             wrapping <main> class is read from the real file each run.
 *   STATIC    markup of a stateful part (the recording dock while recording,
 *             the practice header, QuestionPanel) written to match the exact
 *             class structure of components/PracticeSession.tsx and
 *             components/Recorder.tsx, because those cannot be put in a state
 *             without a microphone. The plan accepts this drift risk.
 *
 * Never imported by app code. Bundled by esbuild only (scripts/sweep-fixtures.mts).
 */
import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import ErrorBoundaryPage from "@/app/error";
import NotFoundPage from "@/app/not-found";
import FirstRunNotice from "@/components/FirstRunNotice";
import Icon from "@/components/Icon";
import PrepRing from "@/components/PrepRing";
import Recorder from "@/components/Recorder";
import ResultCard from "@/components/ResultCard";
import SaveToNotebook from "@/components/SaveToNotebook";
import SegmentedField from "@/components/SegmentedField";
import VocabList from "@/components/VocabList";
import VocabReview from "@/components/VocabReview";
import { MAX_RECORDING_MS, PART2_PREP_MS, PART2_SOFT_LIMIT_MS, formatClock } from "@/lib/audio";
import { DAY_FORMAT } from "@/lib/time";
import {
  BUCKET_FIRST,
  BUCKET_LAST_WEEK,
  BUCKET_RECENT,
  CUE_CARD,
  LONG_EMAIL,
  LONG_TRANSCRIPT,
  LONG_WORD,
  QUESTION_PART1,
  QUESTION_PART3_LONG,
  REPEATED,
  RESULT_LONG,
  RESULT_NULL_CORE,
  RESULT_WITH_PRONUNCIATION,
  SETTINGS_SUMMARY,
  VOCAB,
} from "./data";

export type Fixture = {
  name: string;
  title: string;
  /** What the Nav should mark as current. */
  pathname: string;
  admin: boolean;
  main: ReactNode;
  /** A browser bundle in js/ that renders into #fixture-root. */
  hydrate?: "progress" | "retry";
  /** Open the More sheet on load (a tiny inline script). */
  openSheet?: boolean;
  /** The A10 dock criterion applies. */
  dock?: boolean;
  /** Fixture-only clicks performed before measuring, in order. */
  clicks?: string[];
  /** A selector that must exist before measuring. */
  waitFor?: string;
  /** The "main control" for the zoom function check (trial click). */
  mainControl?: string;
  real: string[];
  /** Source files whose JSX was copied; hashed in fixtures.json. */
  copies: string[];
  static?: string[];
};

export type Ctx = {
  /** The className of the first <main> in a real page file, or the fallback. */
  mainClass: (file: string, fallback: string) => string;
};

const noop = () => undefined;

// ---------------------------------------------------------------------------
// Practice pieces (STATIC copies of PracticeSession / Recorder structure)
// ---------------------------------------------------------------------------

function PracticePage({
  part,
  status,
  tone,
  children,
  eyebrow,
  total,
  current,
}: {
  part: 1 | 2 | 3;
  status: string;
  tone: "neutral" | "accent" | "danger" | "success" | "warning";
  children: ReactNode;
  eyebrow: string;
  total: number;
  current: number;
}) {
  return (
    <main className="shell">
      <header className="practice-page__header">
        <div className="shell__header">
          <p className="eyebrow">Speaking practice</p>
          <h1>Part {part}</h1>
        </div>
        <Link className="button button--ghost" href="/practice">
          Leave session
        </Link>
      </header>
      <p className="practice-page__note">
        Scores are AI estimates, not official IELTS bands. Your audio is sent for marking and never
        stored.
      </p>
      <div className="practice">
        <header className="practice__header">
          <div className="practice__meta">
            <p className="eyebrow">{eyebrow}</p>
            {total > 1 ? (
              <ol className="practice__steps" aria-hidden="true">
                {Array.from({ length: total }, (_, index) => (
                  <li
                    key={index}
                    className={index < current - 1 ? "is-done" : index === current - 1 ? "is-current" : undefined}
                  />
                ))}
              </ol>
            ) : null}
          </div>
          <p className={`status status--${tone}`} role="status" aria-live="polite">
            <span className="status__dot" aria-hidden="true" />
            {status}
          </p>
        </header>
        {children}
      </div>
    </main>
  );
}

function QuestionPanel({ part, long }: { part: 1 | 2 | 3; long?: boolean }) {
  if (part === 2) {
    return (
      <section className="cue-card" aria-labelledby="cue-card-prompt">
        <p className="eyebrow">Cue card &middot; {CUE_CARD.topic}</p>
        <h2 id="cue-card-prompt" className="cue-card__prompt">
          {CUE_CARD.prompt}
        </h2>
        <p className="cue-card__say">You should say:</p>
        <ul className="cue-card__bullets">
          {CUE_CARD.bullets.map((bullet, index) => (
            <li key={index}>{bullet}</li>
          ))}
        </ul>
      </section>
    );
  }
  const q = long ? QUESTION_PART3_LONG : QUESTION_PART1;
  return (
    <section className="question-sheet">
      <p className="eyebrow">{q.topic}</p>
      <h2 className="question-sheet__text">{q.question}</h2>
    </section>
  );
}

function IdleDock() {
  return (
    <section className="dock">
      <Recorder onComplete={noop} onRecordingChange={undefined} label="Start recording" />
      <p className="dock__hint">
        <span className="dock__hint-long">
          Stops automatically at three minutes. Audio is sent for marking and never saved. Keep the
          screen on and this tab open while you speak.
        </span>
        <span className="dock__hint-short" aria-hidden="true">
          Audio is never saved.
        </span>
      </p>
    </section>
  );
}

/** The `.recording` branch of Recorder, with the level meter running. */
function RecordingDock({ part, softLimit }: { part: 1 | 2 | 3; softLimit: boolean }) {
  const elapsed = softLimit ? 2 * 60 * 1000 + 8000 : 37_000;
  const progress = Math.min(1, elapsed / MAX_RECORDING_MS);
  return (
    <section className="dock dock--recording">
      <div className="recorder">
        <p className="visually-hidden" role="status" aria-live="polite" />
        <div className="recording">
          <div className="recording__status">
            <span className="recording__badge">
              <span className="recorder__dot" aria-hidden="true" />
              Recording
            </span>
            <span className="recording__clock" aria-hidden="true">
              {formatClock(elapsed)}
            </span>
          </div>
          <div className="level-meter" aria-hidden="true">
            {Array.from({ length: 7 }, (_, index) => (
              <span key={index} className="level-meter__bar" />
            ))}
          </div>
          <div className="recording__track" aria-hidden="true">
            <span className="recording__fill" style={{ "--progress": progress.toFixed(4) } as CSSProperties} />
            {part === 2 ? (
              <span
                className="recording__marker"
                style={{ "--at": (PART2_SOFT_LIMIT_MS / MAX_RECORDING_MS).toFixed(4) } as CSSProperties}
              />
            ) : null}
          </div>
          <p className="recording__limit" aria-hidden="true">
            Stops automatically in {formatClock(MAX_RECORDING_MS - elapsed)}
          </p>
          {softLimit ? (
            <p className="alert alert--soft" role="status">
              You have passed two minutes. Finish your point and stop.
            </p>
          ) : null}
          <button type="button" className="button button--large button--block">
            <Icon name="stop" />
            Stop and submit
          </button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Table helpers shared by the progress and weekly copies
// ---------------------------------------------------------------------------

const CRITERIA_ROWS = [
  { key: "overallCore", label: "Overall (fluency, vocabulary, grammar)" },
  { key: "fluency", label: "Fluency and Coherence" },
  { key: "lexical", label: "Lexical Resource" },
  { key: "grammar", label: "Grammatical Range" },
  { key: "overall", label: "With pronunciation indicator" },
  { key: "pronunciation", label: "Pronunciation (indicator)" },
] as const;

const fmt = (value: number | null) => (value === null ? "n/a" : value.toFixed(2));
const change = (from: number | null, to: number | null) =>
  from === null || to === null ? "n/a" : `${to - from > 0 ? "+" : ""}${(to - from).toFixed(2)}`;

const CATEGORY_LABEL: Record<string, string> = {
  article: "Articles",
  word_choice: "Word choice",
  preposition: "Prepositions",
};

// ---------------------------------------------------------------------------
// The fixtures
// ---------------------------------------------------------------------------

export function makeFixtures(ctx: Ctx): Fixture[] {
  const resultPage = (view: typeof RESULT_WITH_PRONUNCIATION, transcript: string, question: string) => (
    <main className="shell">
      <header className="practice-page__header">
        <div className="shell__header">
          <p className="eyebrow">Speaking practice</p>
          <h1>Part 1</h1>
        </div>
        <Link className="button button--ghost" href="/practice">
          Leave session
        </Link>
      </header>
      <div className="practice">
        <ResultCard
          answerId="00000000-0000-4000-8000-000000000001"
          question={question}
          transcript={transcript}
          durationSec={64}
          wordCount={132}
          view={view}
        />
        <div className="practice__actions">
          <button type="button" className="button button--large">
            Next question
            <Icon name="arrowRight" />
          </button>
          <button type="button" className="button button--quiet button--large">
            <Icon name="refresh" />
            Try this question again
          </button>
        </div>
      </div>
    </main>
  );

  const navMain = (
    <main className="shell">
      <header className="shell__header">
        <h1>Navigation</h1>
        <p className="muted">A page with only the shell, for measuring the sidebar, bottom bar and sheet.</p>
      </header>
      <section className="card">
        <p>Body.</p>
      </section>
    </main>
  );

  const fixtures: Fixture[] = [
    // ---- results ----
    {
      name: "result-pron",
      title: "Result with pronunciation",
      pathname: "/practice/1",
      admin: false,
      main: resultPage(RESULT_WITH_PRONUNCIATION, "I think my town has changed. It is bigger now.", QUESTION_PART1.question),
      mainControl: ".practice__actions .button",
      real: ["components/ResultCard.tsx", "components/ModelAnswer.tsx", "components/SaveToNotebook.tsx"],
      copies: ["components/PracticeSession.tsx"],
      static: ["the practice page header and the practice__actions row"],
    },
    {
      name: "result-null-core",
      title: "Result with a null core overall",
      pathname: "/practice/1",
      admin: false,
      main: resultPage(RESULT_NULL_CORE, "A short transcript.", QUESTION_PART1.question),
      real: ["components/ResultCard.tsx"],
      copies: ["components/PracticeSession.tsx"],
      static: ["the practice page header and the practice__actions row"],
    },
    {
      name: "result-long",
      title: "Result with long transcript, long strings and a 40 character word",
      pathname: "/practice/1",
      admin: false,
      main: resultPage(RESULT_LONG, LONG_TRANSCRIPT, `${QUESTION_PART3_LONG.question} ${LONG_WORD}`),
      real: ["components/ResultCard.tsx"],
      copies: ["components/PracticeSession.tsx"],
      static: ["the practice page header and the practice__actions row"],
    },
    {
      name: "retry-compare",
      title: "Retry comparison (real component, fetch stubbed in the page)",
      pathname: "/practice/1",
      admin: false,
      main: (
        <main className="shell">
          <header className="shell__header">
            <h1>Retry</h1>
          </header>
          <div className="practice">
            <div id="fixture-root" style={{ display: "contents" }} />
          </div>
        </main>
      ),
      hydrate: "retry",
      waitFor: ".compare__table",
      real: ["components/RetryComparison.tsx"],
      copies: [],
      static: ["the page wrapper"],
    },

    // ---- practice ----
    {
      name: "practice-p1-idle",
      title: "Part 1, dock idle",
      pathname: "/practice/1",
      admin: false,
      dock: true,
      mainControl: ".record-button",
      main: (
        <PracticePage part={1} status="Ready to record" tone="neutral" eyebrow="Part 1 · Question 2 of 4" total={4} current={2}>
          <QuestionPanel part={1} />
          <IdleDock />
        </PracticePage>
      ),
      real: ["components/Recorder.tsx"],
      copies: ["components/PracticeSession.tsx"],
      static: ["PracticePage header", "QuestionPanel", "the dock hint"],
    },
    {
      name: "practice-p1-recording",
      title: "Part 1, dock recording",
      pathname: "/practice/1",
      admin: false,
      dock: true,
      main: (
        <PracticePage part={1} status="Recording" tone="danger" eyebrow="Part 1 · Question 2 of 4" total={4} current={2}>
          <QuestionPanel part={1} />
          <RecordingDock part={1} softLimit={false} />
        </PracticePage>
      ),
      real: [],
      copies: ["components/PracticeSession.tsx", "components/Recorder.tsx"],
      static: ["the whole recording dock (Recorder cannot be put in its recording state without a microphone)"],
    },
    {
      name: "practice-p3-idle",
      title: "Part 3, long question, dock idle",
      pathname: "/practice/3",
      admin: false,
      dock: true,
      mainControl: ".record-button",
      main: (
        <PracticePage part={3} status="Ready to record" tone="neutral" eyebrow="Part 3 · Question 1 of 4" total={4} current={1}>
          <QuestionPanel part={3} long />
          <IdleDock />
        </PracticePage>
      ),
      real: ["components/Recorder.tsx"],
      copies: ["components/PracticeSession.tsx"],
      static: ["PracticePage header", "QuestionPanel", "the dock hint"],
    },
    {
      name: "practice-p2-prep",
      title: "Part 2, preparation minute (PrepRing)",
      pathname: "/practice/2",
      admin: false,
      mainControl: ".prep__text .button",
      main: (
        <PracticePage part={2} status="Preparation" tone="accent" eyebrow="Part 2 · Long turn" total={1} current={1}>
          <QuestionPanel part={2} />
          <section className="card prep">
            <PrepRing msLeft={45_000} totalMs={PART2_PREP_MS} />
            <div className="prep__text">
              <h3>Preparation time</h3>
              <p className="muted">Make notes on paper if you like. You then speak for up to two minutes.</p>
              <button type="button" className="button button--quiet">
                Skip preparation
              </button>
            </div>
          </section>
        </PracticePage>
      ),
      real: ["components/PrepRing.tsx"],
      copies: ["components/PracticeSession.tsx"],
      static: ["PracticePage header", "QuestionPanel", "the prep card wrapper"],
    },
    {
      name: "practice-p2-idle",
      title: "Part 2, cue card, dock idle",
      pathname: "/practice/2",
      admin: false,
      dock: true,
      mainControl: ".record-button",
      main: (
        <PracticePage part={2} status="Ready to record" tone="neutral" eyebrow="Part 2 · Long turn" total={1} current={1}>
          <QuestionPanel part={2} />
          <IdleDock />
        </PracticePage>
      ),
      real: ["components/Recorder.tsx"],
      copies: ["components/PracticeSession.tsx"],
      static: ["PracticePage header", "QuestionPanel", "the dock hint"],
    },
    {
      name: "practice-p2-recording",
      title: "Part 2, cue card, dock recording",
      pathname: "/practice/2",
      admin: false,
      dock: true,
      main: (
        <PracticePage part={2} status="Recording" tone="danger" eyebrow="Part 2 · Long turn" total={1} current={1}>
          <QuestionPanel part={2} />
          <RecordingDock part={2} softLimit={false} />
        </PracticePage>
      ),
      real: [],
      copies: ["components/PracticeSession.tsx", "components/Recorder.tsx"],
      static: ["the whole recording dock"],
    },
    {
      name: "practice-p2-recording-soft",
      title: "Part 2, cue card, dock recording past two minutes (tallest dock)",
      pathname: "/practice/2",
      admin: false,
      dock: true,
      main: (
        <PracticePage part={2} status="Recording" tone="danger" eyebrow="Part 2 · Long turn" total={1} current={1}>
          <QuestionPanel part={2} />
          <RecordingDock part={2} softLimit />
        </PracticePage>
      ),
      real: [],
      copies: ["components/PracticeSession.tsx", "components/Recorder.tsx"],
      static: ["the whole recording dock, with the soft-limit alert"],
    },

    // ---- navigation ----
    { name: "nav-member", title: "Nav, member", pathname: "/", admin: false, main: navMain, real: ["components/Nav.tsx", "components/ThemeToggle.tsx"], copies: [] },
    { name: "nav-admin", title: "Nav, admin (tallest sidebar)", pathname: "/admin", admin: true, main: navMain, real: ["components/Nav.tsx", "components/ThemeToggle.tsx"], copies: [] },
    {
      name: "nav-member-sheet",
      title: "Nav, member, More sheet open",
      pathname: "/",
      admin: false,
      openSheet: true,
      main: navMain,
      real: ["components/Nav.tsx", "components/ThemeToggle.tsx"],
      copies: [],
    },
    {
      name: "nav-admin-sheet",
      title: "Nav, admin, More sheet open (five links)",
      pathname: "/admin",
      admin: true,
      openSheet: true,
      main: navMain,
      real: ["components/Nav.tsx", "components/ThemeToggle.tsx"],
      copies: [],
    },

    // ---- home (COPY of app/page.tsx) ----
    {
      name: "home",
      title: "Home (copy of app/page.tsx with a two digit streak)",
      pathname: "/",
      admin: false,
      mainControl: ".home__hero .button",
      main: (
        <main className={ctx.mainClass("app/page.tsx", "shell home")}>
          <FirstRunNotice returnTo="/" />
          <header className="home__hero">
            <p className="eyebrow">Tuesday 25 November</p>
            <h1>Good evening</h1>
            <p className="home__status">Answer one question today to keep your 14-day streak.</p>
            <Link className="button button--large" href="/practice">
              <Icon name="mic" />
              Start today&apos;s practice
            </Link>
          </header>

          <div className="home__grid">
            <section className="card home__streak" aria-labelledby="streak-title">
              <div className="home__streak-figure">
                <Icon name="flame" />
                <span className="home__streak-number">14</span>
              </div>
              <div>
                <h2 id="streak-title" className="home__card-title">
                  days in a row
                </h2>
                <p className="muted">Practise today to keep it going.</p>
              </div>
            </section>

            <section className="card home__focus" aria-labelledby="focus-title">
              <p id="focus-title" className="eyebrow">
                Today&apos;s focus
              </p>
              <p className="home__focus-pair">
                <s>{REPEATED[0].original}</s>
                <Icon name="arrowRight" className="home__focus-arrow" />
                <strong>{REPEATED[0].correction}</strong>
              </p>
              <p className="muted">
                <span className="badge">{REPEATED[0].category.replace(/_/g, " ")}</span> Made{" "}
                {REPEATED[0].last7 + REPEATED[0].previous7} times in the last two weeks.
              </p>
              <Link className="button button--ghost" href="/mistakes">
                See all repeated mistakes
                <Icon name="arrowRight" />
              </Link>
            </section>
          </div>

          <section className="home__parts" aria-labelledby="parts-title">
            <h2 id="parts-title">Practise a part</h2>
            <ul className="part-list" role="list">
              {[
                { part: 1, title: "Part 1", blurb: "Four short questions on everyday topics.", length: "About 4 minutes" },
                { part: 2, title: "Part 2", blurb: "One cue card: a minute to prepare, two to speak.", length: "About 4 minutes" },
                { part: 3, title: "Part 3", blurb: "Follow-up discussion built from what you say.", length: "About 5 minutes" },
              ].map((entry) => (
                <li key={entry.part}>
                  <Link className="card card--link part-card" href={`/practice/${entry.part}`}>
                    <span className="part-card__number" aria-hidden="true">
                      {entry.part}
                    </span>
                    <span className="part-card__text">
                      <span className="part-card__title">{entry.title}</span>
                      <span className="muted">{entry.blurb}</span>
                    </span>
                    <span className="part-card__length muted">{entry.length}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <footer className="home__footer">
            <p className="muted">Scores are AI estimates, not official IELTS bands.</p>
            <form className="home__signout">
              <span className="muted home__signout-email">Signed in as {LONG_EMAIL}</span>
              <button type="submit" className="button button--ghost button--tiny">
                Sign out
              </button>
            </form>
          </footer>
        </main>
      ),
      real: ["components/FirstRunNotice.tsx", "components/Icon.tsx"],
      copies: ["app/page.tsx"],
      static: ["everything in <main> except FirstRunNotice and Icon"],
    },

    // ---- progress (COPY of app/progress/page.tsx + hydrated ProgressCharts) ----
    ...(["progress", "progress-table-open"] as const).map(
      (name): Fixture => ({
        name,
        title:
          name === "progress"
            ? "Progress, charts drawn by Chart.js (hydrated), table closed"
            : "Progress, with the Every answer table open",
        pathname: "/progress",
        admin: false,
        hydrate: "progress",
        waitFor: "canvas",
        clicks: name === "progress" ? [] : [".card button[aria-expanded]"],
        mainControl: ".filters .chip",
        main: (
          <main className={ctx.mainClass("app/progress/page.tsx", "shell")}>
            <header className="shell__header">
              <h1>Progress</h1>
              <p className="muted">
                Every score here is an AI estimate, not an official IELTS band. Days are counted in Asia/Kuala
                Lumpur.
              </p>
            </header>

            <nav className="filters" aria-label="Filter by part">
              <Link className="chip chip--active" href="/progress" aria-current="page">
                All parts
              </Link>
              <Link className="chip" href="/progress?part=1">
                Part 1
              </Link>
              <Link className="chip" href="/progress?part=2">
                Part 2
              </Link>
              <Link className="chip" href="/progress?part=3">
                Part 3
              </Link>
            </nav>

            <section className="card">
              <h2>Practice streak</h2>
              <p className="big-clock">14 days</p>
              <p className="muted">Consecutive days with at least one answer, ending today or yesterday.</p>
            </section>

            <section className="card">
              <h2>Baseline vs now</h2>
              <p className="estimate-note">AI estimates, not official IELTS bands.</p>
              <p className="muted">Your first 5 marked answers against your most recent 5.</p>
              <div className="table-scroll" role="region" tabIndex={0} aria-label="Average scores by criterion, scrollable">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Criterion</th>
                      <th scope="col">First 5</th>
                      <th scope="col">Last 5</th>
                      <th scope="col">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CRITERIA_ROWS.map(({ key, label }) => (
                      <tr key={key}>
                        <th scope="row">{label}</th>
                        <td>{fmt(BUCKET_FIRST[key])}</td>
                        <td>{fmt(BUCKET_RECENT[key])}</td>
                        <td>{change(BUCKET_FIRST[key], BUCKET_RECENT[key])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* ProgressCharts' cards are direct children of <main> in the real page;
                display: contents keeps this wrapper out of the layout. */}
            <div id="fixture-root" style={{ display: "contents" }} />
          </main>
        ),
        real: ["components/ProgressCharts.tsx (hydrated, Chart.js really draws)"],
        copies: ["app/progress/page.tsx"],
        static: ["the header, filter links, streak card and Baseline vs now card"],
      }),
    ),

    // ---- weekly (COPY) ----
    {
      name: "weekly",
      title: "Weekly report (copy of app/weekly/page.tsx)",
      pathname: "/weekly",
      admin: false,
      mainControl: ".card .button",
      main: (
        <main className={ctx.mainClass("app/weekly/page.tsx", "shell")}>
          <header className="shell__header">
            <h1>Weekly report</h1>
            <p className="muted">The last 7 days. All scores are AI estimates, not official IELTS bands.</p>
          </header>

          <section className="card">
            <h2>9 answers this week</h2>
            <p className="muted">4 the week before &middot; current streak 14 days</p>
          </section>

          <section className="card">
            <h2>This week vs last week vs baseline</h2>
            <p className="estimate-note">AI estimates, not official IELTS bands.</p>
            <p className="muted">This week: 9 answers. Last week: 4. Baseline: your first 5 ever.</p>
            <div className="table-scroll" role="region" tabIndex={0} aria-label="Weekly scores by criterion, scrollable">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Criterion</th>
                    <th scope="col">This week</th>
                    <th scope="col">Last week</th>
                    <th scope="col">Change</th>
                    <th scope="col">Baseline</th>
                    <th scope="col">vs baseline</th>
                  </tr>
                </thead>
                <tbody>
                  {CRITERIA_ROWS.map(({ key, label }) => (
                    <tr key={key}>
                      <th scope="row">{label}</th>
                      <td>{fmt(BUCKET_RECENT[key])}</td>
                      <td>{fmt(BUCKET_LAST_WEEK[key])}</td>
                      <td>{change(BUCKET_LAST_WEEK[key], BUCKET_RECENT[key])}</td>
                      <td>{fmt(BUCKET_FIRST[key])}</td>
                      <td>{change(BUCKET_FIRST[key], BUCKET_RECENT[key])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card">
            <h2>Most repeated mistakes this week</h2>
            <ol className="bullets bullets--ranked">
              {REPEATED.map((row) => (
                <li key={row.category}>
                  <strong>{CATEGORY_LABEL[row.category]}</strong> &mdash; {row.last7} this week, {row.previous7} the
                  week before
                  {row.change < 0 ? <span className="muted"> (fading)</span> : <span className="muted"> (up)</span>}
                </li>
              ))}
            </ol>
            <Link className="button button--quiet" href="/mistakes">
              All mistakes
            </Link>
          </section>

          <section className="card card--priority">
            <h2>Three things to focus on</h2>
            <p className="muted">
              Worked out from your own saved results. No new AI call, so you can check every number behind them.
            </p>
            <ol className="bullets bullets--ranked">
              {["Fix the article before specific places", "Add one linking phrase per answer", "Keep the streak going"].map(
                (title, index) => (
                  <li key={index}>
                    {title}
                    <p className="muted">Because of a number taken from your own saved answers this week.</p>
                  </li>
                ),
              )}
            </ol>
          </section>
        </main>
      ),
      real: [],
      copies: ["app/weekly/page.tsx"],
      static: ["everything in <main>"],
    },

    // ---- mistakes (COPY) ----
    {
      name: "mistakes",
      title: "Mistakes with the filter panel and applied chips (copy of app/mistakes/page.tsx)",
      pathname: "/mistakes",
      admin: false,
      mainControl: ".filter-panel__actions .button",
      main: (
        <main className={ctx.mainClass("app/mistakes/page.tsx", "shell")}>
          <header className="shell__header">
            <h1>Mistakes</h1>
            <p className="muted">The same correction made more than once is the one worth practising.</p>
          </header>

          <section className="card card--priority">
            <h2>Fix these first</h2>
            <p className="muted">Most repeated in the last 14 days. Mistakes you have stopped making are not listed.</p>
            <ol className="bullets bullets--ranked">
              {REPEATED.map((pair, index) => (
                <li key={index}>
                  <strong>{pair.total}&times;</strong> <s>{pair.original}</s> &rarr; <strong>{pair.correction}</strong>
                  <span className="tag">{CATEGORY_LABEL[pair.category]}</span>
                  {pair.explanation ? <p className="muted">{pair.explanation}</p> : null}
                </li>
              ))}
            </ol>
          </section>

          <form className="card filter-panel" method="get" aria-labelledby="filter-title">
            <div className="filter-panel__head">
              <h2 id="filter-title" className="filter-panel__title">
                <Icon name="sliders" />
                Filter
              </h2>
              <p className="filter-panel__count" aria-live="polite">
                2 corrections match
              </p>
            </div>
            <div className="filter-panel__grid">
              <div className="filter-panel__group filter-panel__group--full">
                <SegmentedField
                  name="part"
                  legend="Part"
                  options={[
                    { value: "", label: "All" },
                    { value: "1", label: "Part 1" },
                    { value: "2", label: "Part 2" },
                    { value: "3", label: "Part 3" },
                  ]}
                  value="1"
                />
              </div>
              <div className="filter-panel__group">
                <label className="field__label" htmlFor="category">
                  Category
                </label>
                <span className="select">
                  <select id="category" name="category" className="input" defaultValue="">
                    <option value="">All categories</option>
                    <option value="article">Articles</option>
                  </select>
                </span>
              </div>
              <div className="filter-panel__group" role="group" aria-labelledby="dates-label">
                <span id="dates-label" className="field__label">
                  Dates
                </span>
                <div className="date-range">
                  <label className="date-range__field" htmlFor="from">
                    <span className="date-range__label">From</span>
                    <input id="from" name="from" type="date" className="input" defaultValue="2026-11-01" />
                  </label>
                  <label className="date-range__field" htmlFor="to">
                    <span className="date-range__label">To</span>
                    <input id="to" name="to" type="date" className="input" defaultValue="" />
                  </label>
                </div>
              </div>
            </div>
            <div className="filter-panel__actions">
              <button type="submit" className="button">
                Apply filters
              </button>
              <Link className="button button--ghost" href="/mistakes">
                Clear all
              </Link>
              <ul className="filter-chips" aria-label="Applied filters">
                {["Part 1", "From 1 Nov", "Prepositions and articles together"].map((label) => (
                  <li key={label}>
                    <Link
                      className="chip chip--active chip--removable"
                      href="/mistakes"
                      aria-label={`Remove filter: ${label}`}
                    >
                      {label}
                      <Icon name="close" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </form>

          <section className="card">
            <h2>By category</h2>
            <div className="table-scroll" role="region" tabIndex={0} aria-label="Mistakes by category, scrollable">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Total</th>
                    <th scope="col">Last 7 days</th>
                    <th scope="col">Previous 7</th>
                    <th scope="col">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {REPEATED.map((row) => (
                    <tr key={row.category}>
                      <th scope="row">{CATEGORY_LABEL[row.category]}</th>
                      <td>{row.total}</td>
                      <td>{row.last7}</td>
                      <td>{row.previous7}</td>
                      <td>
                        {row.change === 0 ? "–" : `${row.change > 0 ? "+" : ""}${row.change}`}
                        {row.change < 0 ? <span className="muted"> fading</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {REPEATED.map((pair) => (
            <section className="card" key={pair.category}>
              <h2>{CATEGORY_LABEL[pair.category]}</h2>
              <ul className="mistakes">
                <li>
                  <p>
                    <strong>{pair.total}&times; </strong>
                    <s>{pair.original}</s> &rarr; <strong>{pair.correction}</strong>
                  </p>
                  {pair.explanation ? <p className="muted">{pair.explanation}</p> : null}
                  <p className="muted">
                    Last seen {DAY_FORMAT.format(new Date(pair.latestAt))} · {pair.last7} in the last 7 days,{" "}
                    {pair.previous7} the week before{" · "}
                    <Link href={`/history/answer/${pair.latestAnswerId}`}>see the answer</Link>
                  </p>
                </li>
              </ul>
            </section>
          ))}
        </main>
      ),
      real: ["components/SegmentedField.tsx", "components/Icon.tsx"],
      copies: ["app/mistakes/page.tsx"],
      static: ["everything in <main> except SegmentedField and Icon"],
    },

    // ---- vocab (COPY) and review ----
    {
      name: "vocab",
      title: "Vocabulary with a 40 character search chip (copy of app/vocab/page.tsx)",
      pathname: "/vocab",
      admin: false,
      mainControl: ".filter-panel__actions .button",
      main: (
        <main className={ctx.mainClass("app/vocab/page.tsx", "shell")}>
          <header className="shell__header">
            <h1>Vocabulary</h1>
            <p className="muted">2 phrases saved &middot; 1 from feedback &middot; 1 due for review</p>
          </header>

          <section className="card card--priority">
            <h2>1 phrase ready to review</h2>
            <p className="muted">Try using each one in your own sentence out loud, then say whether it came easily.</p>
            <Link className="button" href="/vocab/review">
              Start reviewing
            </Link>
          </section>

          <form className="card filter-panel" method="get" role="search" aria-labelledby="find-title">
            <div className="filter-panel__head">
              <h2 id="find-title" className="filter-panel__title">
                <Icon name="search" />
                Find a phrase
              </h2>
              <p className="filter-panel__count" aria-live="polite">
                1 phrase match
              </p>
            </div>
            <div className="filter-panel__grid">
              <div className="filter-panel__group filter-panel__group--full">
                <label className="field__label" htmlFor="search">
                  Search
                </label>
                <span className="search-field">
                  <Icon name="search" />
                  <input
                    id="search"
                    name="search"
                    type="search"
                    className="input"
                    defaultValue={LONG_WORD}
                    placeholder="Phrase, meaning or example"
                    enterKeyHint="search"
                  />
                </span>
              </div>
              <div className="filter-panel__group filter-panel__group--full">
                <SegmentedField
                  name="source"
                  legend="Source"
                  options={[
                    { value: "all", label: "All" },
                    { value: "feedback", label: "From feedback" },
                    { value: "manual", label: "Added by hand" },
                  ]}
                  value="manual"
                />
              </div>
            </div>
            <div className="filter-panel__actions">
              <button type="submit" className="button">
                Search
              </button>
              <Link className="button button--ghost" href="/vocab">
                Clear all
              </Link>
              <ul className="filter-chips" aria-label="Applied filters">
                <li>
                  <Link
                    className="chip chip--active chip--removable"
                    href="/vocab"
                    aria-label={`Remove search: ${LONG_WORD}`}
                  >
                    &ldquo;{LONG_WORD}&rdquo;
                    <Icon name="close" />
                  </Link>
                </li>
                <li>
                  <Link className="chip chip--active chip--removable" href="/vocab" aria-label="Remove filter: Added by hand">
                    Added by hand
                    <Icon name="close" />
                  </Link>
                </li>
              </ul>
            </div>
          </form>

          <section className="card">
            <h2>Add a phrase</h2>
            <p className="muted">
              For something you read or heard elsewhere. Phrases from your own feedback are saved straight from the
              results screen.
            </p>
            <SaveToNotebook phrase="" label="Add a phrase by hand" />
          </section>

          <section className="card">
            <h2>All phrases</h2>
            <VocabList entries={VOCAB} />
          </section>
        </main>
      ),
      real: ["components/SegmentedField.tsx", "components/SaveToNotebook.tsx", "components/VocabList.tsx", "components/Icon.tsx"],
      copies: ["app/vocab/page.tsx"],
      static: ["everything in <main> except the four real components"],
    },
    {
      name: "vocab-review",
      title: "Vocabulary review (copy of app/vocab/review/page.tsx)",
      pathname: "/vocab/review",
      admin: false,
      mainControl: ".card .button",
      main: (
        <main className={ctx.mainClass("app/vocab/review/page.tsx", "shell")}>
          <header className="shell__header">
            <h1>Review</h1>
            <p className="muted">2 phrases due.</p>
          </header>
          <VocabReview queue={VOCAB} />
          <Link className="button button--quiet" href="/vocab">
            Back to the notebook
          </Link>
        </main>
      ),
      real: ["components/VocabReview.tsx"],
      copies: ["app/vocab/review/page.tsx"],
      static: ["the header and the back link"],
    },

    // ---- settings (COPY) ----
    {
      name: "settings",
      title: "Settings with a 60 character email (copy of app/settings/page.tsx)",
      pathname: "/settings",
      admin: true,
      mainControl: ".settings-actions .button",
      main: (
        <main className={ctx.mainClass("app/settings/page.tsx", "shell")}>
          <header className="shell__header">
            <h1>Settings</h1>
            <p className="muted">Your account, sign-in methods and data.</p>
          </header>

          <section className="card settings-section" aria-labelledby="account-title">
            <h2 id="account-title">Account</h2>
            <dl className="settings-facts">
              <div className="settings-facts__row">
                <dt>Email</dt>
                <dd className="settings-facts__email">{SETTINGS_SUMMARY.email}</dd>
              </div>
              <div className="settings-facts__row">
                <dt>Status</dt>
                <dd>
                  <span className="badge badge--success">Verified</span>
                </dd>
              </div>
              <div className="settings-facts__row">
                <dt>Member since</dt>
                <dd>{DAY_FORMAT.format(new Date(SETTINGS_SUMMARY.createdAt))}</dd>
              </div>
              <div className="settings-facts__row">
                <dt>Role</dt>
                <dd>
                  <span className="badge badge--accent">Admin</span>
                </dd>
              </div>
            </dl>
          </section>

          <section className="card settings-section" aria-labelledby="methods-title">
            <h2 id="methods-title">Sign-in methods</h2>
            <ul className="admin-list">
              {[
                { label: "GitHub", createdAt: SETTINGS_SUMMARY.methods[0].createdAt },
                { label: "Email and password", createdAt: SETTINGS_SUMMARY.methods[1].createdAt },
              ].map((method) => (
                <li key={method.label} className="admin-row">
                  <div className="admin-row__main">
                    <p className="admin-row__title">{method.label}</p>
                    <p className="muted">Linked {DAY_FORMAT.format(new Date(method.createdAt))}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="settings-actions">
              <form>
                <button type="submit" className="button button--quiet">
                  Link Google
                </button>
              </form>
            </div>
            <p className="muted">
              You can add another sign-in method only while signed in. Removing a method isn&apos;t available yet.
            </p>
          </section>

          <section className="card settings-section" aria-labelledby="password-title">
            <h2 id="password-title">Change password</h2>
            <p className="muted">Changing your password signs you out everywhere, on every device.</p>
            <form className="settings-form">
              <div className="field">
                <label htmlFor="settings-current">Current password</label>
                <input id="settings-current" name="current" type="password" autoComplete="current-password" required />
              </div>
              <div className="field">
                <label htmlFor="settings-password">New password</label>
                <input
                  id="settings-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={128}
                  required
                  aria-describedby="settings-password-hint"
                />
                <p id="settings-password-hint" className="field__hint">
                  10 to 128 characters. No other rules.
                </p>
              </div>
              <div className="field">
                <label htmlFor="settings-confirm">Confirm new password</label>
                <input
                  id="settings-confirm"
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={128}
                  required
                />
              </div>
              <div className="settings-actions">
                <button type="submit" className="button">
                  Change password and sign out
                </button>
              </div>
            </form>
          </section>

          <section className="card settings-section" aria-labelledby="data-title">
            <h2 id="data-title">Your data</h2>
            <p className="muted">
              One JSON file with your profile, practice sessions, transcripts, feedback, mistakes and vocabulary
              notebook. It never includes passwords or audio, which is never stored.
            </p>
            <div className="settings-actions">
              <a className="button button--quiet" href="/api/account/export" download>
                <Icon name="arrowRight" />
                Download all my data (JSON)
              </a>
            </div>
          </section>

          <section className="card settings-section settings-section--danger" aria-labelledby="delete-title">
            <h2 id="delete-title">Delete account</h2>
            <p>
              Deleting your account is permanent and immediate. It removes everything: your practice history,
              feedback, vocabulary notebook and sign-in methods. Nothing is kept and it cannot be undone. Download
              your data first if you want a copy.
            </p>
            <form className="settings-form">
              <div className="field">
                <label htmlFor="settings-confirm-email">Type your email to confirm</label>
                <input
                  id="settings-confirm-email"
                  name="confirmEmail"
                  type="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                />
              </div>
              <div className="settings-actions">
                <button type="submit" className="button button--danger">
                  Delete my account
                </button>
              </div>
            </form>
          </section>

          <p className="settings-links muted">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
          </p>
        </main>
      ),
      real: ["components/Icon.tsx"],
      copies: ["app/settings/page.tsx"],
      static: ["everything in <main> except Icon"],
    },

    // ---- error pages (REAL components) ----
    {
      name: "not-found",
      title: "Not found (real app/not-found.tsx)",
      pathname: "/nope",
      admin: false,
      main: <NotFoundPage />,
      mainControl: ".row .button",
      real: ["app/not-found.tsx"],
      copies: [],
    },
    {
      name: "error-page",
      title: "Error boundary (real app/error.tsx, synthetic digest)",
      pathname: "/",
      admin: false,
      main: (
        <ErrorBoundaryPage
          error={Object.assign(new Error("synthetic"), { digest: "1234567890" })}
          reset={noop}
        />
      ),
      mainControl: ".row .button",
      real: ["app/error.tsx", "components/ErrorReference.tsx"],
      copies: [],
    },
  ];
  return fixtures;
}
