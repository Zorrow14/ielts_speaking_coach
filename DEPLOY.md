# Deploying IELTS Speaking Coach

Single-user app on Vercel, with Neon serverless Postgres and Gemini. Nothing
here needs a CI pipeline: a push to `main` deploys, and the only manual steps
are environment variables and migrations.

---

## 1. Environment variables

Set these in **Vercel → Settings → Environment Variables**, for both the
**Production** and **Preview** targets. Names only below; never paste a value
into a chat, a commit, an issue, or a log.

| Variable | What it is | Notes |
|---|---|---|
| `DATABASE_URL` | Neon pooled connection string | **Production only**, pointing at the Neon `production` branch. Since 29 Nov 2026 Preview has no `DATABASE_URL`, so a preview deploy cannot read or write real data. See section 2 for giving Preview the `dev` branch instead. |
| `AUTH_SECRET` | Auth.js session signing key | Generate with `npx auth secret`. Changing it signs everyone out. |
| `AUTH_GITHUB_ID` | GitHub OAuth app client id | One OAuth app per domain; see section 3. |
| `AUTH_GITHUB_SECRET` | GitHub OAuth app client secret | **Must be set on Preview too**, or preview logins fail. |
| `ALLOWED_GITHUB_IDS` | Comma-separated GitHub **numeric** account ids | The single-user lock. When set, it is the only check: email is ignored. See section 3a. |
| `ALLOWED_EMAILS` | **Deprecated** comma-separated email allowlist | Used only while `ALLOWED_GITHUB_IDS` is empty, and logs a deprecation warning when it decides. **Fails closed**: with both empty, nobody can sign in. |
| `GEMINI_API_KEY` | Google AI Studio key | Server only. Never referenced in client code, and a runtime guard throws if the module is ever bundled for the browser. |
| `GEMINI_MODEL` | Model id | Currently `gemini-3.5-flash-lite`. See CLAUDE.md for why, and `npm run calibrate` before changing it. |
| `DAILY_REQUEST_CAP` | Optional, default 40 | Combined daily cap across `/api/question`, `/api/evaluate` and `/api/model-answer`, per UTC day. |
| `BURST_REQUEST_CAP` | Optional, default 6 | Requests allowed per clock minute. Stops a stuck retry burning the day's allowance. |
| `USER_DAILY_EVAL_CAP` | Optional, default 10 (`multi-user` branch only) | Marked answers per non-admin user per UTC day. `0` closes it for non-admins. Admins exempt. |
| `GLOBAL_DAILY_EVAL_CAP` | Optional, default 60 (`multi-user` branch only) | Marked answers per UTC day across all non-admin users. `0` closes it. |
| `GLOBAL_DAILY_REQUEST_CAP` | Optional, default 150 (`multi-user` branch only) | Every Gemini request per UTC day across all non-admin users. Set it below the model's free-tier daily quota minus your own 40. `0` closes it. |

`AUTH_URL` is only needed if Vercel's inferred URL is wrong; normally leave it
unset.

**Do not create any `NEXT_PUBLIC_*` variable.** Anything with that prefix is
inlined into the browser bundle. A test in `tests/structure/security.test.ts`
fails if one appears.

---

## 2. Neon: production vs dev

Two branches, deliberately:

| Branch | Used by | Why |
|---|---|---|
| `production` | The Vercel Production deployment | Holds your real practice history. |
| `dev` | Local development (and, optionally, Vercel Preview) | Throwaway. `drizzle.config.ts` reads `.env.local`, so `npm run db:migrate` targets this by default. Its expiry was removed on 29 Nov 2026. |

**Preview deployments.** As of 29 Nov 2026, `DATABASE_URL` in Vercel is set
for Production only, so a preview deploy has no database at all. Its pages
that need data fail, and its `/api/health` reports `unreachable`. That is the
safe default. Preview sign-in does not work in any case, because the GitHub
OAuth app's callback is the production domain only. To give previews the `dev`
branch instead:

1. Neon → Branches → `dev` → **Connect** → copy the pooled string.
2. Vercel → Settings → Environment Variables → **Add New** → Key
   `DATABASE_URL`, paste the value, Environments: **Preview** only, Sensitive
   on → Save.
3. Redeploy a preview. The schema gate skips previews, so keep `dev` migrated
   whenever production is.

Checks worth making once:

- **Remove any TTL on `dev`** (done 29 Nov 2026). Neon creates branches with a
  30-day expiry by default, and an expired branch is deleted along with its
  data. Neon → Branches → the branch → its expiration setting.
- **Confirm which branch a connection string points at** by its host: each
  branch has its own `ep-...` endpoint. Reveal `DATABASE_URL` in Vercel and
  compare the hostname against Neon → Branches → Connect.
- **Never point Production at `dev`.** Local testing would then write into the
  same tables your progress charts read.

---

## 3. GitHub OAuth app

One app per domain. Callback URL must be exactly:

```
https://<your-vercel-domain>/api/auth/callback/github
```

A mismatch shows up as a sign-in that bounces straight back to `/login` with
no error — the most common deployment failure in this app.

For local work, a second OAuth app with `http://localhost:3000/api/auth/callback/github`.

---

## 3a. The sign-in allowlist

**Who gets in is decided by GitHub's numeric account id**, set in
`ALLOWED_GITHUB_IDS`. The id never changes and the account holder cannot edit
it. The old check, `ALLOWED_EMAILS`, trusted the email Auth.js reports. When
an account has no public email, Auth.js takes the primary (or failing that,
the first) address from GitHub's `/user/emails` **without checking that it
is verified**. The logic is `lib/allowlist.ts`:

1. `ALLOWED_GITHUB_IDS` set → allowed only if your id is listed. Email is ignored.
2. Otherwise `ALLOWED_EMAILS` set → the old email check, plus a one-line
   deprecation warning in the logs.
3. Otherwise → nobody. It fails closed.

Find an id at `https://api.github.com/users/<login>` (the `"id"` field). A
login pasted in by mistake (`Zorrow14` rather than the number) is not matched,
and it does **not** fall back to email: a typo in the stronger setting must not
quietly downgrade the lock. The logs say `contains no valid numeric id`.

### Rollout, in this order

1. **Vercel → Settings → Environment Variables**: add `ALLOWED_GITHUB_IDS`
   for **Production** (and Preview, if you sign in to previews). **Keep
   `ALLOWED_EMAILS` exactly as it is.** It is the way back if step 2 goes wrong.
2. **Test locally with your real account first.** Put the same id in
   `.env.local`, run `npm run dev`, sign in at `http://localhost:3000` (a
   private window, so an old session cookie cannot mask a refusal). Then try a
   wrong id: change one digit, restart, and confirm you are refused. Put it back.
3. **Deploy** (merge to `main`). Sign in on the production URL in a private
   window.
4. Once that works, you may delete `ALLOWED_EMAILS` from Vercel. Until you do,
   it is ignored while `ALLOWED_GITHUB_IDS` is set, so keeping it costs nothing.

### Locked out

Sign-in refused on the production URL? Vercel → Logs, path
`/api/auth/callback/github`. The line says which rule refused you (`not in
ALLOWED_GITHUB_IDS`, `contains no valid numeric id`, `neither ... is set`). It
never contains the id or the email. Then:

- **Fix the value**: Settings → Environment Variables → edit
  `ALLOWED_GITHUB_IDS` → then **redeploy** (Deployments → latest → Redeploy).
  Environment changes only take effect in a new deployment.
- **Or unset it**: delete `ALLOWED_GITHUB_IDS` and redeploy. With it unset,
  the `ALLOWED_EMAILS` fallback applies again, which is why step 1 says to
  keep it until the switch is proven.

### What changing the allowlist does NOT do

- **It does not sign anyone out.** Sessions are signed JWT cookies, and the
  allowlist is only consulted at sign-in. Removing an id from the list keeps
  that browser signed in until its session expires (Auth.js default: 30 days)
  or it signs out.
- **To sign everyone out now, rotate `AUTH_SECRET`**: generate a new one with
  `npx auth secret`, replace it in Vercel, redeploy. Every existing session
  cookie stops verifying, including yours, so you sign in again afterwards.

---

## 4. Migration procedure

Migrations are plain SQL in `drizzle/`, applied in order by `drizzle-kit`.

### The order is always: migrate production, then merge

1. **Migrate production first.** Every migration in this repo from `0003` on
   is additive, so the code that is live right now keeps working against the
   new schema. It ignores columns and tables it does not know about.
2. **Then merge or push to `main`.** Vercel builds, and the new code arrives
   at a database that already has what it needs.

The opposite order is what broke the app on 27 Nov and again on 28 Nov: new
code went live against an old schema, and the first signal was a 500.

### The build gate

`npm run build` runs `scripts/predeploy-check.mts` first (it is npm's
`prebuild`), and Vercel's build command for this project is `npm run build`.
For a **production** build it compares `drizzle/meta/_journal.json` with the
migrations recorded in the production database, and **fails the build if
production is behind**.

**A failed build deploys nothing.** The previous production deployment keeps
serving exactly as before, so a blocked deploy costs you a delay, not an outage.

| What the build log says | Meaning | Build |
|---|---|---|
| `predeploy: skipped: VERCEL_ENV is "preview"` (or unset) | Local or preview build. The gate only guards production. | continues |
| `predeploy: passed: production schema in sync (N/N ...)` | Safe to deploy. | continues |
| `predeploy: passed: the database is ahead of this build` | Normal while rolling back to an older commit. | continues |
| `predeploy: FAILED: ... BEHIND this build`, then a list of migrations | Production is missing exactly those migrations. | **fails** |
| `predeploy: FAILED: ... no migrations table` | DATABASE_URL points at a database that was never migrated, probably the wrong branch. | **fails** |
| `predeploy: FAILED: ... DATABASE_URL is not set` | The variable is not available to the Production build. | **fails** |
| `predeploy: WARNING: ... could not be reached` / `did not answer within 10 seconds` | Neon is down or slow. The schema was not checked. | continues |
| `!!! SKIP_DB_CHECK=1: THE SCHEMA GATE IS BYPASSED` | Someone set the emergency flag. | continues |

**To read a failure:** Vercel → Deployments → the failed (red) deployment →
**Build Logs**, and search for `predeploy:`. The lines name the missing
migrations and nothing secret: no connection string, host or driver error.

**To fix a "behind" failure:** apply the listed migrations to production (the
steps below), run `npm run db:check` against production until it says
"in sync", then Vercel → Deployments → the failed build → **Redeploy**. Do not
reach for the emergency flag; the gate is telling you the truth.

**Why an unreachable database does not fail the build:** it proves nothing
about drift, and a Neon outage must not block an unrelated emergency fix. The
deployment would be broken by the outage either way. After such a deploy, run
`npm run smoke -- <url>` and read the health row.

**The emergency flag, `SKIP_DB_CHECK=1`.** Set it in Vercel → Settings →
Environment Variables (Production only), redeploy, then **delete it
immediately**. It is justified only when all of these are true:

- production is down or dangerously wrong right now,
- the fix is a code change that does not need the missing migrations,
- and the gate is blocking it, for example because a migration was rolled back
  on purpose and the journal has not caught up yet.

It is never justified to "get a deploy through" a behind failure. That is
exactly the outage the gate exists to prevent.

**Promoting a preview deployment to production does not rebuild**, so it does
not run the gate either: the preview build skipped it. Promote only when you
have run `npm run db:check` against production yourself. Instant Rollback to an
older production deployment is fine; older code against a newer schema is the
"ahead" case.

**Confirm once in the Vercel dashboard** that `DATABASE_URL` is available to
the **Production** environment, and so to the Production build step:
Settings → Environment Variables → `DATABASE_URL` → its environments include
Production. Environment variables marked Sensitive are still readable during
the build. If it is missing, the gate fails every production build with
"DATABASE_URL is not set", which is the intended fail-closed behaviour.

Simulate any outcome locally without touching a database:

```powershell
node scripts/predeploy-check.mts --simulate=behind     # or in-sync, ahead,
                                                       # no-table, unreachable,
                                                       # timeout, no-url, skip
```

### Checking by hand

> **Run `npm run db:check` against production before every deploy.**
> The build gate makes this a backstop rather than the only line of defence,
> but it is still the way to know *before* you merge.
>
> This is not optional advice. On 27 Nov 2026 the app was deployed with
> production five migrations behind the code, and `/api/question`, `/progress`
> and `/vocab` all returned 500s until it was noticed from a browser console.
> `db:check` compares the migrations recorded in the target database against
> the journal in `drizzle/`, prints both lists, and **exits non-zero when the
> database is behind** — so it also works as a CI gate.
>
> ```powershell
> # Against whatever .env.local points at (normally dev):
> npm run db:check
>
> # Against production, in a throwaway shell. Input is masked, so nothing
> # lands in your scrollback or a screenshot.
> $s = Read-Host "Production connection string" -AsSecureString
> $env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
>   [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
> npm run db:check
> Remove-Item Env:\DATABASE_URL
> ```
>
> It prints migration names and counts only — never the connection string, the
> host, or any part of a credential.

```bash
# 1. Confirm what is pending and read the SQL first.
cat drizzle/00*.sql

# 2. Apply to dev and exercise the app against it.
npm run db:migrate          # uses DATABASE_URL from .env.local
npm run db:check            # should now say "in sync"

# 3. Snapshot production before touching it (see section 7).

# 4. Apply to production by pointing DATABASE_URL at it for one command.
#    Do this in a shell, not by editing .env.local, so dev stays the default,
#    and from the PROJECT DIRECTORY - drizzle-kit reads drizzle.config.ts from
#    the current folder and will otherwise tell you no config exists.
DATABASE_URL="<production pooled string>" npm run db:migrate

# 5. Confirm, and only then deploy.
DATABASE_URL="<production pooled string>" npm run db:check
```

An explicit `DATABASE_URL` in the shell beats `.env.local`: `drizzle.config.ts`
loads the file with `process.loadEnvFile`, and Node does not overwrite a
variable that is already set. That is what makes the one-line override safe.

**Read every migration before applying it.** Two in this repo are not safe on
populated tables:

- **`0002`** drops and recreates the `mistake_category` enum, because phase 3
  replaced its values wholesale, and adds three `NOT NULL` columns with no
  default. It only succeeds while `feedback` and `mistakes` are empty.
- Everything else (`0003` to `0007`) is additive and safe on live data.

### `0007_overall_core` and its backfill

`0007` is one statement:

```sql
ALTER TABLE "feedback" ADD COLUMN "overall_core" numeric(2, 1);
```

It is nullable with no default: a metadata-only change in Postgres, with no
table rewrite and no long lock. The code that is live today ignores the new
column. Existing rows stay null until the backfill fills them:

```powershell
node scripts/backfill-overall-core.mts           # dry run: counts only
node scripts/backfill-overall-core.mts --apply   # write
```

The backfill calls `computeOverallCore()` from `lib/scoring.ts`, the same
function new answers use, rather than repeating the arithmetic in SQL. It only
fills rows where the column is still null (checked again inside the `UPDATE`),
never touches `overall`, and prints counts only. Re-running it is harmless.

**Run it twice around the merge.** Answers recorded between the migration and
the merge are saved by the old code, which does not write `overall_core`. One
run after the migration, and one after the new code is live, picks those up.
Until then they read as null ("not computed yet"), never as zero.

`drizzle-kit` decides what to re-run by comparing the journal's `created_at`
against each migration folder's timestamp, not by hash. It also normalises CRLF
to LF before hashing, so a hash computed from a file as Windows checked it out
will not match the stored one — that is expected, not corruption.

---

## 5. Post-deploy smoke test

**Start with the automated half**, which needs no sign-in and no secret:

```powershell
npm run smoke -- https://ieltsspeakingcoach.vercel.app
```

It covers rows 1 to 4 below: health and schema counts, the security headers,
the signed-out redirect, and a 401 JSON body from an API route. It prints a
pass/fail table and exits non-zero on any failure. Then do the signed-in phone
checklist in [`SMOKE_TEST.md`](SMOKE_TEST.md), which covers rows 5 to 9 on
iPhone Safari, Android Chrome and desktop.

The manual version of the same checks, in order. Stop at the first failure;
each one has a distinct cause.

| # | Check | Pass looks like | If it fails |
|---|---|---|---|
| 1 | `curl -i https://<domain>/api/health` | `200` with `"status":"ok"` and `schema.expected === schema.applied` | `503` with `"status":"schema_behind"` lists the missing migrations — apply them (section 4) rather than redeploying. `503` with `"database":"unreachable"` means `DATABASE_URL` is wrong or the branch is suspended. A redirect to `vercel.com/sso-api` means Deployment Protection is on. |
| 2 | Security headers on the same response | `content-security-policy`, `x-frame-options`, `strict-transport-security` present; no `x-powered-by` | `next.config.ts` did not deploy; check the build log. |
| 3 | Open `/` signed out | Redirected to `/login` | Route protection is broken; check `proxy.ts`. |
| 4 | `curl -i https://<domain>/api/progress` with no session | `401` and a JSON body, **not** an HTML login page | `authorized()` in `auth.config.ts`. |
| 5 | Sign in with your GitHub account | Lands on the home page | A bounce back to `/login` is the OAuth callback URL (section 3); "access denied" is the allowlist (section 3a). |
| 6 | Sign in with a different GitHub account | Refused | `ALLOWED_GITHUB_IDS` lists more than your id. |
| 7 | Record one Part 1 answer | A result with evidence quotes under each criterion | See Vercel → Logs and search the `requestId` from the error body. |
| 8 | `/progress`, `/mistakes`, `/vocab`, `/weekly` | All load, empty states where there is no data | A 500 here is usually an unapplied migration. |
| 9 | Save a phrase from the result, reload `/vocab` | The phrase is there | Nothing is in `localStorage`; if it vanishes, the POST failed. |

---

## 6. Rollback

**Code.** Vercel → Deployments → pick the last good one → **Promote to
Production**. This is instant and does not rebuild. Do this first: it restores
service while you work out what broke.

Do not roll code back past a migration that has already been applied, unless
that migration was additive. Old code against a newer schema is usually fine
(extra columns are ignored); new code against an older schema is not.

**A bad migration.** Neon branching makes this recoverable without a dump:

1. Neon → Branches → `production` → **Restore** → choose a timestamp just
   before the migration ran. Neon keeps a history window and restores by
   creating a branch at that point in time. **On this project the window is 6
   hours** (`history_retention_seconds = 21600`), so a restore must happen the
   same day. For anything older, you need a snapshot branch taken beforehand.
2. Verify the restored data, then make it the branch Vercel uses.
3. Fix the migration, test it on `dev`, and apply it again.

**Never edit a migration that has already been applied.** Write a new one that
corrects it; otherwise `dev` and `production` silently diverge.

---

## 7. Backup and recovery

There is no separate backup system, and for this app there does not need to be
— Neon's own history is the backup, as long as you use it deliberately.

**Before any risky change** (a migration on production, a bulk delete, a schema
experiment):

```
Neon → Branches → production → Create branch from this branch
```

Name it something like `before-0006`. It is a copy-on-write snapshot: instant,
and it costs almost nothing until the two diverge. If the change goes wrong,
you still have the data as it was. Delete the branch once you are confident.

Neon also offers scheduled **snapshots**. This project's point-in-time
history window is **6 hours** (`history_retention_seconds = 21600`, read from
the Neon project settings on 29 Nov 2026), which is the real limit on how far
back you can recover without a snapshot branch. If you ever want longer than that, the cheap answer is a periodic
`pg_dump` to somewhere outside Neon, not a bigger plan.

**What is not backed up, by design:** audio. It exists only in browser memory
and in one function's scope, and is never written to disk or to the database.
A lost recording cannot be recovered — it has to be re-recorded. Transcripts
and feedback are in Postgres and are covered by the above.

**To recover a single deleted answer** rather than the whole database: create a
branch at a timestamp before the deletion, read the row out of it with
`npm run db:studio` pointed at that branch, and re-insert it. Do not restore
the whole production branch for one row.

---

## 8. Plan limits this assumes

- **`maxDuration = 60`** on `/api/evaluate` is the ceiling on Vercel's **Hobby**
  plan. Pro allows up to 300. The Gemini timeout is 55s so that a slow model
  produces the app's own clear error rather than Vercel's opaque 504 — if you
  move to Pro and raise `maxDuration`, raise `GEMINI_TIMEOUT_MS` in
  `lib/gemini/index.ts` with it, never one alone.
- **~4.5 MB request body limit** on Vercel. `MAX_AUDIO_BYTES` is 4 MB and the
  recorder hard-stops at three minutes, which keeps Opus well under it.
- **Gemini free tier** rate limits are per model and low. `gemini-3.5-flash-lite`
  copes with a practice session; `gemini-4-hydrogen` allows only 5 requests per
  minute, which one session exceeds.
- **Neon free tier**: one project, a short history window (6 hours on this
  project; check Project settings → Storage), and branches that expire after
  30 days unless you clear the TTL.
