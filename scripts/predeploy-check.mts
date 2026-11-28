/**
 * The predeploy schema gate. Wired as npm's `prebuild`, so `npm run build`
 * runs it first - and Vercel's build command for this project is
 * `npm run build`. A non-zero exit fails the build, and a failed build leaves
 * the previous production deployment serving.
 *
 * The decisions are in lib/deploy-gate.ts (pure, unit-tested). This file only
 * gathers the environment, asks the database once, and prints the verdict.
 *
 *   npm run build                                  # local: prints "skipped"
 *   node scripts/predeploy-check.mts --simulate=behind
 *   node scripts/predeploy-check.mts --simulate=in-sync
 *
 * --simulate=<in-sync|behind|ahead|no-table|unreachable|timeout|no-url|skip>
 * runs the production path with a made-up database answer built from the
 * real journal. It never connects to anything and reads no DATABASE_URL.
 *
 * SKIP_DB_CHECK=1 bypasses the gate with a loud warning. Emergency only: see
 * DEPLOY.md section 4.
 *
 * Unlike db:check, this does NOT load .env.local. On Vercel the environment
 * is injected; locally VERCEL_ENV is unset and the gate skips before it
 * would need a connection string. That keeps a stray local build from ever
 * probing a database at all.
 *
 * Never prints DATABASE_URL, its host, or driver error text.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { neon } from "@neondatabase/serverless";
import {
  decideGate,
  isMissingTableError,
  needsProbe,
  PREDEPLOY_TIMEOUT_SECONDS,
  type GateEnv,
  type GateProbe,
} from "../lib/deploy-gate.ts";
import {
  compareSchemaState,
  type AppliedMigration,
  type JournalEntry,
} from "../lib/schema-state.ts";

const PREFIX = "predeploy:";

const journal = (
  JSON.parse(
    readFileSync(join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8"),
  ) as { entries: JournalEntry[] }
).entries;

const SCENARIOS = [
  "in-sync",
  "behind",
  "ahead",
  "no-table",
  "unreachable",
  "timeout",
  "no-url",
  "skip",
] as const;
type Scenario = (typeof SCENARIOS)[number];

function simulated(scenario: Scenario): { env: GateEnv; probe?: GateProbe } {
  const env: GateEnv = {
    vercelEnv: "production",
    databaseUrlSet: scenario !== "no-url",
    skipFlag: scenario === "skip" ? "1" : undefined,
  };
  const rows = (entries: JournalEntry[]): AppliedMigration[] =>
    entries.map((entry) => ({ created_at: entry.when }));

  switch (scenario) {
    case "in-sync":
      return { env, probe: { kind: "answered", state: compareSchemaState(journal, rows(journal)), missingTable: false } };
    case "behind":
      // Production one migration short: the 28 Nov shape.
      return { env, probe: { kind: "answered", state: compareSchemaState(journal, rows(journal.slice(0, -1))), missingTable: false } };
    case "ahead":
      return {
        env,
        probe: {
          kind: "answered",
          state: compareSchemaState(journal, [...rows(journal), { created_at: Date.now() }]),
          missingTable: false,
        },
      };
    case "no-table":
      return { env, probe: { kind: "answered", state: compareSchemaState(journal, []), missingTable: true } };
    case "unreachable":
      return { env, probe: { kind: "unreachable" } };
    case "timeout":
      return { env, probe: { kind: "timeout", seconds: PREDEPLOY_TIMEOUT_SECONDS } };
    case "no-url":
    case "skip":
      return { env };
  }
}

async function probeDatabase(url: string): Promise<GateProbe> {
  const query = (async (): Promise<GateProbe> => {
    try {
      const sql = neon(url);
      const applied = (await sql`
        select created_at from drizzle.__drizzle_migrations order by created_at
      `) as AppliedMigration[];
      return { kind: "answered", state: compareSchemaState(journal, applied), missingTable: false };
    } catch (error) {
      if (isMissingTableError(error)) {
        return { kind: "answered", state: compareSchemaState(journal, []), missingTable: true };
      }
      // Deliberately discarded: the message can contain the host.
      return { kind: "unreachable" };
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<GateProbe>((resolve) => {
    timer = setTimeout(
      () => resolve({ kind: "timeout", seconds: PREDEPLOY_TIMEOUT_SECONDS }),
      PREDEPLOY_TIMEOUT_SECONDS * 1000,
    );
  });

  const result = await Promise.race([query, timeout]);
  clearTimeout(timer);
  return result;
}

const simulateArg = process.argv.find((arg) => arg.startsWith("--simulate="));

let env: GateEnv;
let probe: GateProbe | undefined;

if (simulateArg) {
  const scenario = simulateArg.slice("--simulate=".length) as Scenario;
  if (!SCENARIOS.includes(scenario)) {
    console.error(`${PREFIX} unknown scenario. Use one of: ${SCENARIOS.join(", ")}`);
    process.exit(2);
  }
  console.log(`${PREFIX} [SIMULATION: ${scenario}] no database is contacted.`);
  ({ env, probe } = simulated(scenario));
} else {
  env = {
    vercelEnv: process.env.VERCEL_ENV,
    databaseUrlSet: Boolean(process.env.DATABASE_URL),
    skipFlag: process.env.SKIP_DB_CHECK,
  };
  if (needsProbe(env)) {
    console.log(`${PREFIX} production build: checking the production schema (${journal.length} migrations in this build)...`);
    probe = await probeDatabase(process.env.DATABASE_URL as string);
  }
}

const decision = decideGate(env, probe);
const print = decision.exitCode === 0 ? console.log : console.error;
for (const line of decision.lines) print(`${PREFIX} ${line}`);

// Exit explicitly: a timed-out query may still hold a socket open.
process.exit(decision.exitCode);
