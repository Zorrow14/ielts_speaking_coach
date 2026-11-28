/**
 * One-off backfill for feedback.overall_core (migration 0007).
 *
 *   node scripts/backfill-overall-core.mts            # dry run: counts only
 *   node scripts/backfill-overall-core.mts --apply    # write
 *
 * Targets DATABASE_URL, loaded the same way as db:check: an explicit value in
 * the shell wins over .env.local. It says which of the two it used, and never
 * prints the value, the host, or a driver error.
 *
 * The arithmetic is NOT re-implemented in SQL. Each row's final fluency,
 * lexical and grammar bands are read, and computeOverallCore() from
 * lib/scoring.ts - the exact function score() uses for new answers - computes
 * the value in TypeScript. SQL only carries the results back.
 *
 * Safe to re-run, and safe to run while the app is live:
 *   - it only touches rows where overall_core IS NULL, and the UPDATE repeats
 *     that condition, so it can never overwrite a value written by the app
 *     (or by an earlier run) in the meantime;
 *   - each chunk is a single UPDATE statement, so a chunk is all or nothing;
 *   - it never changes `overall` or any other column.
 *
 * Prints counts and band distributions only. No transcript, no user id, no
 * learner text.
 */
import { neon } from "@neondatabase/serverless";
import { computeOverallCore } from "../lib/scoring.ts";

const APPLY = process.argv.includes("--apply");
const CHUNK = 200;

const fromShell = Boolean(process.env.DATABASE_URL);
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local; the shell must provide DATABASE_URL.
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("backfill: DATABASE_URL is not set.");
  process.exit(2);
}

console.log(`\n  backfill overall_core - ${APPLY ? "APPLY" : "dry run (pass --apply to write)"}`);
console.log(`  target: DATABASE_URL from ${fromShell ? "the shell" : ".env.local"}\n`);

const sql = neon(url);

type Row = { id: string; user_id: string; fluency: string; lexical: string; grammar: string; overall: string };

function fail(message: string): never {
  console.error(`  backfill: ${message}`);
  process.exit(2);
}

let rows: Row[];
try {
  rows = (await sql`
    select id, user_id, fluency, lexical, grammar, overall
    from feedback
    where overall_core is null
    order by created_at
  `) as Row[];
} catch (error) {
  const code = (error as { code?: unknown })?.code;
  if (code === "42703") fail("feedback.overall_core does not exist. Apply migration 0007 first.");
  fail("could not query the database. Check DATABASE_URL and the branch.");
}

const [{ total }] = (await sql`select count(*)::int as total from feedback`) as Array<{ total: number }>;

const isBand = (n: number) => Number.isFinite(n) && n >= 0 && n <= 9 && Number.isInteger(n * 2);

const updates: Array<{ id: string; userId: string; core: string }> = [];
let invalid = 0;
let sameAsOverall = 0;
const distribution = new Map<string, number>();

for (const row of rows) {
  const bands = { fluency: Number(row.fluency), lexical: Number(row.lexical), grammar: Number(row.grammar) };
  if (!isBand(bands.fluency) || !isBand(bands.lexical) || !isBand(bands.grammar)) {
    invalid += 1;
    continue;
  }
  const core = computeOverallCore(bands).toFixed(1);
  if (core === Number(row.overall).toFixed(1)) sameAsOverall += 1;
  distribution.set(core, (distribution.get(core) ?? 0) + 1);
  updates.push({ id: row.id, userId: row.user_id, core });
}

console.log(`  feedback rows in total       : ${total}`);
console.log(`  already have overall_core    : ${total - rows.length}`);
console.log(`  need a value                 : ${rows.length}`);
console.log(`  computable                   : ${updates.length}`);
if (invalid > 0) console.log(`  SKIPPED, band out of range   : ${invalid}`);
console.log(`  core equals overall          : ${sameAsOverall} of ${updates.length}`);
if (distribution.size > 0) {
  const shown = [...distribution.entries()].sort(([a], [b]) => Number(a) - Number(b));
  console.log(`  overall_core distribution    : ${shown.map(([band, n]) => `${band}x${n}`).join("  ")}`);
}

// The success paths end by falling off the bottom rather than calling
// process.exit(): on Windows, exiting while undici is still closing a socket
// trips a libuv assertion and turns a successful run into a crash code.
if (!APPLY) {
  console.log("\n  Dry run: nothing written.\n");
} else {
  await apply();
}

async function apply() {
  let written = 0;
  for (let start = 0; start < updates.length; start += CHUNK) {
    const chunk = updates.slice(start, start + CHUNK);
    const result = (await sql`
      update feedback f
         set overall_core = v.core
        from (
          select unnest(${chunk.map((u) => u.id)}::uuid[])     as id,
                 unnest(${chunk.map((u) => u.userId)}::uuid[]) as user_id,
                 unnest(${chunk.map((u) => u.core)}::numeric[]) as core
        ) v
       where f.id = v.id
         and f.user_id = v.user_id
         and f.overall_core is null
      returning f.id
    `) as Array<{ id: string }>;
    written += result.length;
  }

  const [{ remaining }] = (await sql`
    select count(*)::int as remaining from feedback where overall_core is null
  `) as Array<{ remaining: number }>;

  console.log(`\n  written                      : ${written}`);
  console.log(`  still null afterwards        : ${remaining}${remaining > 0 ? " (rows with out-of-range bands, or written by old code since - re-run)" : ""}\n`);
}
