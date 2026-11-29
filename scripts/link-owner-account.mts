/**
 * Attaches an existing `users` row (the owner's history) to a GitHub account
 * and makes it admin. MULTI_USER.md section 1.
 *
 *   node scripts/link-owner-account.mts --github-id 12345 --user-id <uuid>
 *   node scripts/link-owner-account.mts --github-id 12345 --email me@example.com
 *   ... --apply      # without it, nothing is written
 *
 * - `--github-id` is the numeric id (https://api.github.com/users/<login>,
 *   field "id"), not the login. Required.
 * - Exactly one of `--user-id` or `--email`.
 * - Dry run by default. It refuses on zero or several matches, and when the
 *   GitHub id is already linked to a different user, or the user already has
 *   a different GitHub account.
 * - Idempotent: running --apply twice changes nothing the second time.
 *
 * Output is counts and ids only. It prints the database ENDPOINT id (so the
 * operator can see which database this is) and never the connection string.
 * An email is never printed.
 *
 * Self-contained on purpose (Node type stripping, no imports from lib/).
 */
import { parseArgs } from "node:util";
import { neon } from "@neondatabase/serverless";

// loadEnvFile never overwrites a variable that is already set, so a
// DATABASE_URL exported in the shell wins over .env.local (checked with a
// scratch script). The endpoint printed below shows which one was used.
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local; DATABASE_URL is expected in the environment.
}

/** Ends the run without process.exit, which can trip a libuv assertion on Windows. */
class Done extends Error {}

/** For failures before any connection exists, where process.exit is safe. */
function die(message: string, code: number): never {
  console.error(`link-owner-account: ${message}`);
  process.exit(code);
}

function fail(message: string, code = 1): never {
  console.error(`link-owner-account: ${message}`);
  process.exitCode = code;
  throw new Done();
}

const { values } = parseArgs({
  options: {
    "github-id": { type: "string" },
    "user-id": { type: "string" },
    email: { type: "string" },
    apply: { type: "boolean", default: false },
  },
  strict: true,
});

const githubId = values["github-id"];
const userIdArg = values["user-id"];
const emailArg = values.email;

if (!githubId || !/^[0-9]{1,20}$/.test(githubId)) {
  die("--github-id is required and must be the numeric GitHub id.", 2);
}
if ((userIdArg ? 1 : 0) + (emailArg ? 1 : 0) !== 1) {
  die("pass exactly one of --user-id or --email.", 2);
}
if (
  userIdArg &&
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userIdArg)
) {
  die("--user-id is not a uuid.", 2);
}

const url = process.env.DATABASE_URL;
if (!url) die("DATABASE_URL is not set.", 2);

// The endpoint id is the first label of the host. It identifies the database
// without being a credential.
let endpoint = "unknown";
try {
  endpoint = new URL(url).hostname.split(".")[0].replace("-pooler", "");
} catch {
  die("DATABASE_URL is not a valid URL.", 2);
}
console.log(`\n  target endpoint : ${endpoint}`);
console.log(`  mode            : ${values.apply ? "APPLY" : "dry run (nothing is written)"}\n`);

const sql = neon(url);

try {
  const matches = userIdArg
    ? await sql`select id, role from users where id = ${userIdArg}::uuid`
    : await sql`select id, role from users where lower(email) = ${emailArg!.toLowerCase()}`;

  if (matches.length === 0) {
    fail("REFUSED: no user matches. Nothing to link.");
  }
  if (matches.length > 1) {
    fail(`REFUSED: ${matches.length} users match. Use --user-id to pick one.`);
  }
  const user = matches[0] as { id: string; role: string };

  const [counts] = await sql`
    select
      (select count(*) from sessions where user_id = ${user.id})::int as sessions,
      (select count(*) from answers where user_id = ${user.id})::int as answers,
      (select count(*) from feedback where user_id = ${user.id})::int as feedback,
      (select count(*) from mistakes where user_id = ${user.id})::int as mistakes,
      (select count(*) from vocab_notebook where user_id = ${user.id})::int as vocab
  `;

  const owner = await sql`
    select user_id from accounts
    where provider = 'github' and provider_account_id = ${githubId}
  `;
  const own = await sql`
    select provider_account_id from accounts
    where provider = 'github' and user_id = ${user.id}
  `;

  console.log(`  matched user    : ${user.id}`);
  console.log(`  current role    : ${user.role}`);
  console.log(
    `  data under it   : ${counts.sessions} sessions, ${counts.answers} answers, ` +
      `${counts.feedback} feedback, ${counts.mistakes} mistakes, ${counts.vocab} vocab`,
  );

  if (owner.length > 0 && (owner[0] as { user_id: string }).user_id !== user.id) {
    fail(
      `REFUSED: GitHub id ${githubId} is already linked to a different user ` +
        `(${(owner[0] as { user_id: string }).user_id}).`,
    );
  }
  if (own.length > 0 && (own[0] as { provider_account_id: string }).provider_account_id !== githubId) {
    fail("REFUSED: this user already has a DIFFERENT GitHub account linked.");
  }

  const alreadyLinked = owner.length > 0;
  const alreadyAdmin = user.role === "admin";
  console.log(`  github account  : ${alreadyLinked ? `already linked to ${user.id}` : "not linked yet"}`);

  console.log("\n  planned changes :");
  console.log(
    alreadyLinked
      ? "    - (none) accounts row for github already exists"
      : `    - insert accounts (github, ${githubId}) for ${user.id}`,
  );
  console.log(
    alreadyAdmin ? "    - (none) role is already admin" : "    - set role = 'admin'",
  );

  if (!values.apply) {
    console.log("\n  Dry run only. Re-run with --apply to write.\n");
    throw new Done();
  }

  // One statement. The insert is targeted at the (provider, account id)
  // key only: an identical existing row is a no-op (idempotent), but a clash
  // on (user, provider) - this user already has another GitHub - aborts the
  // whole statement. The promotion happens only if the link exists for THIS
  // user, whether inserted now or already present.
  await sql`
    with link as (
      insert into accounts (user_id, provider, provider_account_id)
      values (${user.id}::uuid, 'github', ${githubId})
      on conflict (provider, provider_account_id) do nothing
      returning user_id
    )
    update users set role = 'admin'
    where id = ${user.id}::uuid
      and (
        exists (select 1 from link)
        or exists (
          select 1 from accounts
          where provider = 'github' and provider_account_id = ${githubId}
            and user_id = ${user.id}::uuid
        )
      )
  `;

  const [after] = await sql`
    select
      (select count(*) from accounts
         where provider = 'github' and provider_account_id = ${githubId}
           and user_id = ${user.id})::int as linked,
      (select role from users where id = ${user.id}) as role
  `;
  console.log(
    `\n  result          : linked to ${user.id}: ${after.linked === 1 ? "yes" : "NO"}, role ${after.role}\n`,
  );
  process.exitCode = after.linked === 1 && after.role === "admin" ? 0 : 1;
} catch (error) {
  if (error instanceof Done) {
    // already reported
  } else {
  // Never print the driver's message: it can carry the host.
    const name = error instanceof Error ? error.name : "error";
    console.error(`link-owner-account: the database step failed (${name}).`);
    process.exitCode = 2;
  }
}

// Let the HTTP client's sockets settle before the loop drains; exiting with
// them mid-close trips a libuv assertion on Windows.
await new Promise((resolve) => setTimeout(resolve, 250));
