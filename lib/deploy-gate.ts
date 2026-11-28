/**
 * The decision behind the predeploy gate (scripts/predeploy-check.mts, wired
 * as npm's `prebuild`, so it runs inside every Vercel build).
 *
 * Why it exists: on 27 Nov and again on 28 Nov 2026 a deployment went live
 * against a production database that was missing migrations, and the first
 * signal both times was a 500 in a browser. `db:check` and `/api/health` can
 * only notice after the new code is already serving. A FAILED BUILD, on the
 * other hand, leaves the previous deployment serving - so the cheapest safe
 * place to catch drift is the build itself.
 *
 * Pure: the script gathers the environment and probes the database, and this
 * file decides what that means. Every branch is unit-tested
 * (tests/unit/deploy-gate.test.ts).
 *
 * The rules, in the order they are applied:
 *
 *   1. Not a production build (local, preview)       skip, exit 0
 *   2. SKIP_DB_CHECK=1                                loud warning, exit 0
 *   3. Production with no DATABASE_URL                fail, exit 1 (fail closed)
 *   4. Database unreachable, or 10 s timeout          warn, exit 0
 *   5. Behind, including no migrations table at all   fail, exit 1
 *   6. In sync, or the database is ahead              pass, exit 0
 *
 * Rule 4 lets the build through on purpose. An unreachable database proves
 * nothing about drift, and a Neon outage must not block an unrelated
 * emergency deploy - the deployment would be broken by the outage either way.
 *
 * Messages carry migration names and counts only. Never DATABASE_URL, its
 * host, or driver error text (which can contain both).
 */
import type { SchemaState } from "./schema-state";

/** What the script read from the environment. Values, not secrets. */
export type GateEnv = {
  /** process.env.VERCEL_ENV: "production", "preview", "development" or unset. */
  vercelEnv: string | undefined;
  /** Whether DATABASE_URL is set. The value itself never reaches this file. */
  databaseUrlSet: boolean;
  /** process.env.SKIP_DB_CHECK, raw. Only "1" counts. */
  skipFlag: string | undefined;
};

/** What happened when the script asked the database. */
export type GateProbe =
  | {
      kind: "answered";
      state: SchemaState;
      /**
       * drizzle.__drizzle_migrations (or the drizzle schema) does not exist:
       * nothing has ever been migrated here. `state` is then the comparison
       * against an empty list, so it is behind by every migration.
       */
      missingTable: boolean;
    }
  | { kind: "unreachable" }
  | { kind: "timeout"; seconds: number };

export type GateOutcome = "skipped" | "bypassed" | "passed" | "warned" | "failed";

export type GateDecision = {
  outcome: GateOutcome;
  exitCode: 0 | 1;
  /** Printed one per line, prefixed by the script. Safe for a build log. */
  lines: string[];
};

export const PREDEPLOY_TIMEOUT_SECONDS = 10;

/** True when the gate has to ask the database before it can decide. */
export function needsProbe(env: GateEnv): boolean {
  return (
    env.vercelEnv === "production" && env.skipFlag !== "1" && env.databaseUrlSet
  );
}

const REMEDY = [
  "Nothing was deployed: the previous production deployment is still serving.",
  "Fix: migrate production first, then redeploy.",
  "  1. Snapshot production (DEPLOY.md section 7).",
  "  2. Apply the missing migrations to production (DEPLOY.md section 4).",
  "  3. npm run db:check against production, expect \"in sync\".",
  "  4. Vercel -> Deployments -> this build -> Redeploy.",
];

export function decideGate(env: GateEnv, probe?: GateProbe): GateDecision {
  if (env.vercelEnv !== "production") {
    return {
      outcome: "skipped",
      exitCode: 0,
      lines: [
        `skipped: VERCEL_ENV is ${env.vercelEnv ? `"${env.vercelEnv}"` : "unset"}, and the schema gate only runs for production builds.`,
      ],
    };
  }

  if (env.skipFlag === "1") {
    return {
      outcome: "bypassed",
      exitCode: 0,
      lines: [
        "!!! ============================================================ !!!",
        "!!!  SKIP_DB_CHECK=1: THE SCHEMA GATE IS BYPASSED.               !!!",
        "!!!  This production build was NOT checked against the database. !!!",
        "!!!  Emergency use only. Remove the variable as soon as the      !!!",
        "!!!  emergency deploy is live, then run npm run db:check.        !!!",
        "!!! ============================================================ !!!",
      ],
    };
  }

  const ignoredFlag =
    env.skipFlag !== undefined && env.skipFlag !== ""
      ? [`note: SKIP_DB_CHECK is set but not to "1", so it is ignored.`]
      : [];

  if (!env.databaseUrlSet) {
    return {
      outcome: "failed",
      exitCode: 1,
      lines: [
        ...ignoredFlag,
        "FAILED: this is a production build but DATABASE_URL is not set, so the schema cannot be checked.",
        "The gate fails closed: a build that silently skipped here would defeat it.",
        "Fix: Vercel -> Settings -> Environment Variables -> DATABASE_URL must be",
        "available to the Production environment, which includes the build step.",
        "Nothing was deployed: the previous production deployment is still serving.",
      ],
    };
  }

  if (!probe) {
    // A caller bug, not a state of the world. Fail rather than guess.
    return {
      outcome: "failed",
      exitCode: 1,
      lines: ["FAILED: internal error - the database was never asked."],
    };
  }

  if (probe.kind === "unreachable" || probe.kind === "timeout") {
    const why =
      probe.kind === "timeout"
        ? `did not answer within ${probe.seconds} seconds`
        : "could not be reached";
    return {
      outcome: "warned",
      exitCode: 0,
      lines: [
        ...ignoredFlag,
        `WARNING: the production database ${why}, so the schema was NOT checked.`,
        "The build continues: an unreachable database proves nothing about drift,",
        "and a Neon outage must not block an unrelated emergency deploy.",
        "After this deploy, run `npm run smoke -- <url>` and check the health row.",
      ],
    };
  }

  const { state, missingTable } = probe;
  const counts = `${state.applied}/${state.expected} migrations applied`;

  if (state.behind) {
    return {
      outcome: "failed",
      exitCode: 1,
      lines: [
        ...ignoredFlag,
        missingTable
          ? "FAILED: the production database has no migrations table - nothing has ever been migrated there."
          : `FAILED: the production database is BEHIND this build (${counts}).`,
        "Deploying would serve routes that 500 on a missing table or column.",
        "Missing, oldest first:",
        ...state.missing.map((tag) => `  - ${tag}`),
        ...REMEDY,
      ],
    };
  }

  if (state.unknown > 0) {
    return {
      outcome: "passed",
      exitCode: 0,
      lines: [
        ...ignoredFlag,
        `passed: the database is ahead of this build (${counts}, ${state.unknown} not in this build).`,
        "Normal during a rollback: older code ignores columns it does not know about.",
      ],
    };
  }

  return {
    outcome: "passed",
    exitCode: 0,
    lines: [...ignoredFlag, `passed: production schema in sync (${counts}).`],
  };
}

/**
 * Postgres SQLSTATEs that mean "no migrations table here", as opposed to "I
 * could not ask": 42P01 undefined_table, 3F000 invalid_schema_name (the
 * drizzle schema itself is missing). Matched on the code, never on message
 * text, so a "database does not exist" or an auth failure is never mistaken
 * for an empty database.
 */
export const MISSING_TABLE_CODES: ReadonlySet<string> = new Set(["42P01", "3F000"]);

export function isMissingTableError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && MISSING_TABLE_CODES.has(code);
}
