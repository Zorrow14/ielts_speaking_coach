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
| `DAILY_REQUEST_CAP` | Optional, default 40 | Combined daily cap per user across `/api/question`, `/api/evaluate` and `/api/model-answer`, per UTC day. **Admins are exempt** (since 1 Dec 2026): their daily counter is not touched, and the practice screen says "No daily limit (admin)". |
| `BURST_REQUEST_CAP` | Optional, default 6 | Requests allowed per clock minute. Stops a stuck retry burning the day's allowance. **Applies to everyone, admins included**: it is the only per-user limit an admin has. |
| `USER_DAILY_EVAL_CAP` | Optional, default 10 (multi-user, on `main`) | Marked answers per non-admin user per UTC day. `0` closes it for non-admins. Admins exempt. |
| `GLOBAL_DAILY_EVAL_CAP` | Optional, default 60 (multi-user, on `main`) | Marked answers per UTC day across all non-admin users. `0` closes it. |
| `GLOBAL_DAILY_REQUEST_CAP` | Optional, default 150 (multi-user, on `main`) | Every Gemini request per UTC day across all non-admin users. Set it below the model's free-tier daily quota minus what you expect to use yourself (admins have no daily cap, only the burst cap). `0` closes it. |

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

**Superseded since the multi-user merge.** No code on `main` reads `ALLOWED_GITHUB_IDS` or `ALLOWED_EMAILS` any more; sign-in is decided by `lib/auth/decide-sign-in.ts` (section 9). This section is kept for the record. Whether either variable is still set in Vercel is not known from any log.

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

---

## 9. Multi-user rollout (Stages 2 to 6)

**Status (2 Dec 2026).** The `multi-user` branch is merged to `main` (PR #1, `e636678`), and
the admin daily-cap exemption (`d621845`) is on `main`. **Production is at 9 of 9
migrations, `0000`-`0008`:** `npm run smoke -- https://ieltsspeakingcoach.vercel.app` on
2 Dec 2026 reported `schema 9/9 applied`, and the Vercel production build log printed
`predeploy: passed: production schema in sync (9/9 migrations applied)`. Production
deployment `dpl_Ds6g8fa91bu6zRNBiKacy3KDRPaW` serves `18e6a06` on `main`.

**Owner-confirmed on 2 Dec 2026:** the manual steps of this section were done (owner-account linking, the environment variables, the test account). **Checked independently:** a read-only listing of the Vercel Production environment variable *names* (no values read) shows `USER_DAILY_EVAL_CAP`, `GLOBAL_DAILY_EVAL_CAP`, `GLOBAL_DAILY_REQUEST_CAP`, `BURST_REQUEST_CAP`, `DAILY_REQUEST_CAP`, `SIGNUP_MODE`, `APP_BASE_URL`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `AUTH_SECRET`, `DATABASE_URL` (Production only), `GEMINI_API_KEY` and `GEMINI_MODEL`. `ALLOWED_GITHUB_IDS` and `ALLOWED_EMAILS` are no longer set. `USERS_ENABLED` is not set, so it defaults to on. **The owner-account link was not independently checked** (that needs a production query), so it rests on the owner's confirmation; neither were the variable values, including whether `SIGNUP_MODE` is `invite`.
The steps are kept as written, in case one has to be repeated.

The `multi-user` work adds migration `0008`, sign-in by Google, GitHub or email and
password, invite-only sign-up, caps, Settings, admin, export and deletion. Design:
[`MULTI_USER.md`](MULTI_USER.md), especially sections 1, 5, 12 and 14.

**Do the steps in order and stop at the first failed check.** Steps 1 to 3 touch
only the database and change nothing a visitor can see. Step 5 is the merge (done; see the status above).

Conventions in this section:

- Commands are PowerShell, run from the root of a checkout of `main` (it now contains
  `0008` and the multi-user code).
- Never paste a connection string into a chat, an issue, a command line or a
  `Read-Host` label. Use the masked prompt below.
- **Vercel environment changes take effect only in a new deployment.** After
  adding, editing or deleting any variable, redeploy (Vercel → Deployments → the
  latest → **...** → **Redeploy**). That applies to step 5, step 7 and the
  rollback.

The masked prompt, used in steps 2 and 3 (it is the same method as section 4).
Open one PowerShell window for both steps and close it, or run the last line,
when you are done:

```powershell
$s = Read-Host "Production connection string" -AsSecureString
$env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))

# ... the commands of steps 2 and 3 ...

Remove-Item Env:\DATABASE_URL
```

`drizzle.config.ts` and `scripts/link-owner-account.mts` both load
`.env.local` with `process.loadEnvFile`, which never overwrites a variable that
is already set, so the shell value wins over `.env.local` (which points at
`dev`). The converse is the trap: a `DATABASE_URL` that is exported but
**empty** also wins, and the commands then fail. If one does, run
`Remove-Item Env:\DATABASE_URL` and set it again with the prompt.

### Step 1. Snapshot production

**Status: done (owner confirmed 2 Dec 2026).** Not independently visible: whether the snapshot branch `before-0008-multi-user` was taken.

The point-in-time restore window on this project is **6 hours**
(`history_retention_seconds = 21600`). A branch you create now is the only real
safety net for anything you notice later than that.

1. Neon console → **Branches** → `production` → **Create branch** (from the
   current state, not a past point).
2. Name it `before-0008-multi-user`. Leave the expiry off, or set it well past
   the end of this rollout.

**Check:** `before-0008-multi-user` appears in the branch list, with `production`
as its parent. If the create button is greyed out, you are on the wrong project
or lack rights; do not go on without a snapshot.

Delete the branch only after the rollout has been stable for a while (days, not
hours). Remember it holds a full copy of your data.

### Step 2. Apply migration `0008`

**Status: applied.** Production is at 9/9 (smoke and build log, 2 Dec 2026). Not recorded: when, or whether it was applied after a snapshot.

```powershell
# (masked prompt from above first; this must be production)
npm run db:check
```

**Check:** `in sync (8/8 applied)`. If it says anything else (behind, or a
different count), stop: production is not in the state this plan assumes.

```powershell
npm run db:migrate
npm run db:check
```

**Check:** the second `db:check` says `in sync (9/9 applied)`. If `db:migrate`
fails, it ran in one transaction and rolled back; run `db:check` again and
expect `8/8`. Read the error, fix it on `dev`, and do not continue. If you are
unsure whether it applied, restore from `before-0008-multi-user` (section 6)
rather than guess.

**Apply `0008` only with `npm run db:migrate`.** Do not paste it into the Neon
SQL editor statement by statement. It drops the old unique email index
(`users_email_lower_idx`) before it creates the two new ones, so a partial run
leaves `users` with no email index. `db:migrate` runs the whole file in one
transaction. Everything else in `0008` is additive.

**What happens to the live app between this step and the merge.**

- `main`'s build gate treats a database that is *ahead* as fine
  (`passed: the database is ahead of this build`), so production can still
  deploy from `main` in the meantime.
- `/api/health` on `main` will report that the database is ahead rather than
  `ok`, and `npm run smoke` may flag that row. That is expected until the merge.
- **Until the merge is done, do not change the email on your GitHub account and
  do not edit `ALLOWED_EMAILS`.** `main`'s old `ensureUser` looks users up by
  email, and the unique email index it relied on is gone, so a changed email
  would create a second `users` row instead of failing.

### Step 3. Link your existing account and make it admin

**Status: done (owner confirmed 2 Dec 2026).** **Not independently checked:** the link needs a production query, so it rests on the owner's confirmation.

Without this, the first sign-in after the merge is "a new account in closed
mode" and is refused (`MULTI_USER.md` section 14).

**Find your GitHub numeric id.** Open
`https://api.github.com/users/<your-login>` in a browser and read the `"id"`
field. It is a number, not your login. It is the same id you may already have in
`ALLOWED_GITHUB_IDS` if you completed section 3a.

**Dry run** (with the masked prompt already done, and the production string in
`DATABASE_URL`):

```powershell
node scripts/link-owner-account.mts --github-id <numeric id> --email <the address your history is under>
```

The script runs on Node's native TypeScript support (22.18+), like
`db:check`. Flags: `--github-id` (required, digits only), exactly one of
`--email` or `--user-id <uuid>`, and `--apply`. Without `--apply` it writes
nothing. It prints the database **endpoint id** (never the connection string)
and never prints an email.

**Check before anything else: the endpoint.** The first lines are
`target endpoint : ep-...`. Compare it with Neon → Branches → `production` →
**Connect** (the host's first label, `-pooler` ignored). If it is the `dev`
branch's endpoint, **stop**: the shell variable is wrong, and `--apply` against
`dev` also makes the database tests fail (see CLAUDE.md, Commands).

**Read the rest:** exactly one matched user id, a current role (`user`), counts
under "data under it" that match what you expect from production (write them
down: sessions, answers, feedback, mistakes, vocab), `github account : not
linked yet`, and the planned changes (insert the accounts row, set role
`admin`). It refuses on zero or several matching users, when that GitHub id
belongs to another user, or when the user already has a different GitHub
account. Any `REFUSED:` line means stop and read it; nothing was written.

**Apply:**

```powershell
node scripts/link-owner-account.mts --github-id <numeric id> --email <the address your history is under> --apply
```

**Check:** the last line reads `result : linked to <user id>: yes, role admin`.

**Run the dry run again** (same command, no `--apply`).

**Check:** it reports `github account : already linked to <the same user id>`,
`current role : admin`, "(none)" for both planned changes, and **the same
counts** of sessions, answers, feedback, mistakes and vocab as the first run. A
sign-in now proves nothing, because production still runs the old email lookup;
this dry run is the verification. Running `--apply` twice is safe.

**If it went wrong,** in the Neon console → SQL Editor, with branch
`production` selected (check the branch name at the top before you run
anything). Replace the placeholders; `<user id>` is the uuid the script printed
as `matched user`:

```sql
-- 1. Attach the GitHub account (skip if the dry run says "already linked").
insert into accounts (user_id, provider, provider_account_id)
values ('<user id>', 'github', '<numeric id>');

-- 2. Make the user admin.
update users set role = 'admin' where id = '<user id>';

-- 3. Look at the result.
select a.provider, a.provider_account_id, u.role
from accounts a join users u on u.id = a.user_id
where u.id = '<user id>';
```

If two `users` rows exist for you (a duplicate made by a changed email), link
the one that holds the history (the one the dry run's counts come from) and
leave the empty one alone for now.

### Step 4. Google OAuth client and email

**Status: done (owner confirmed 2 Dec 2026).** The Google and Gmail variable names are present in Vercel Production; their values were not read.

**Google sign-in** (Google Cloud console, a project of your choice):

1. **APIs & Services → OAuth consent screen.**
   - User type **External**. App name, user support email, developer contact
     email.
   - Scopes: **openid, email, profile only.** Do not add others. These basic
     scopes do not need Google's app verification.
   - **Publishing status.** While it is **Testing**, only Google accounts you
     list as **Test users** can sign in with Google (add each invitee there), and
     the setting is yours to change later. **In production** removes that list.
     Decide in the owner section below. Either way, an invite is still needed
     to create an account.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID.**
   - Application type **Web application**.
   - **Authorised redirect URIs**, exactly:

     ```
     https://ieltsspeakingcoach.vercel.app/api/auth/callback/google
     http://localhost:3000/api/auth/callback/google
     ```

     The second is for local work only. A mismatch shows up as a sign-in that
     bounces back to `/login`, as with GitHub (section 3).
   - Copy the client id and secret straight into Vercel in step 5. Do not paste
     them anywhere else.

The GitHub OAuth app and its callback are unchanged.

**Email.** Sign-up, verification and password-reset emails go through the
built-in Gmail SMTP sender (`lib/auth/smtp.ts`). It needs **no DNS records and
no domain**.

1. Your Google account needs **2-Step Verification** on.
2. Google account → Security → **App passwords** → create one (name it for this
   app). Copy it into Vercel in step 5.
3. Mail comes **from your own Gmail address**. A Gmail account has a daily
   sending limit; treat it as a ceiling on sign-ups and resets per day and check
   Google's current figure rather than relying on this file. The app also limits
   itself to 3 emails an hour per address.

If `GMAIL_USER` or `GMAIL_APP_PASSWORD` is missing, nothing is sent, but sign-up
and reset still answer "Check your inbox" (so the form cannot be used to probe
for accounts). The failure is logged, with no address in it.

**Check:** you have a Google client id and secret, and an App Password, saved
somewhere private (a password manager), not in this repo. If Google refuses to
create an App Password, 2-Step Verification is not on.

### Step 5. Environment variables, merge, sign in

**Status: done (owner confirmed 2 Dec 2026).** The merge is done (PR #1 is in `main`). The environment variable names listed above are present in Vercel Production, and `ALLOWED_GITHUB_IDS` and `ALLOWED_EMAILS` are gone; values were not read.

**Vercel → Settings → Environment Variables, Production only** (names here; you
type the values):

| Variable | Value to set |
|---|---|
| `AUTH_GOOGLE_ID` | the client id from step 4 |
| `AUTH_GOOGLE_SECRET` | the client secret from step 4 (mark Sensitive) |
| `SIGNUP_MODE` | `closed` (it is also the default; set it so it is visible) |
| `APP_BASE_URL` | `https://ieltsspeakingcoach.vercel.app` (must be https, or no link is sent) |
| `GMAIL_USER` | your Gmail address |
| `GMAIL_APP_PASSWORD` | the App Password from step 4 (mark Sensitive) |
| `USER_DAILY_EVAL_CAP` | optional, default 10 |
| `GLOBAL_DAILY_EVAL_CAP` | optional, default 60 |
| `GLOBAL_DAILY_REQUEST_CAP` | optional, default 150. Set it **below the model's free-tier requests per day minus what you expect to use yourself**, which only you can read from your Gemini quota page. Admins have no daily cap (only `BURST_REQUEST_CAP`, 6 a minute), so heavy admin use can still exhaust the provider's quota for everyone. `0` closes it for everyone except admins. |

- **Leave `USERS_ENABLED` unset.** It is the kill switch (`0` means
  maintenance for non-admins).
- **Keep `ALLOWED_GITHUB_IDS` and `ALLOWED_EMAILS` for now.** The code on
  `multi-user` ignores them, but they are what `main` needs if you have to go
  back. Delete them only after the sign-in below is confirmed.
- Do not create any `NEXT_PUBLIC_*` variable (section 1).

**Merge.** Open a pull request from `multi-user` into `main`, read the diff,
and merge it. Vercel builds `main`.

**Check the build log** (Vercel → Deployments → the new build → Build Logs,
search `predeploy:`): `passed: production schema in sync (9/9 migrations
applied).` If it says `FAILED ... BEHIND`, step 2 did not reach production:
run `npm run db:check` against production, fix it, then redeploy that build.
Do not set `SKIP_DB_CHECK`.

**Run the anonymous checks:**

```powershell
npm run smoke -- https://ieltsspeakingcoach.vercel.app
```

**Check:** every row passes, and the schema row shows 9/9. A failing row has a
cause listed in section 5.

**Sign in as yourself with GitHub** (private window).

**Check:** you land on the home page, and **your history, progress and
vocabulary are all there** (compare the counts with step 3). **`/admin` loads**
and lists your account as Admin. If you are refused or land in an empty
account, do not record anything: go to the recovery SQL in step 3 and look at
`select count(*) from users;` for a duplicate row. Vercel → Logs, path
`/api/auth/callback/github`, names the reason.

**Google for your own account:** sign in with GitHub first, then
**Settings → Link Google**, and complete Google's screen. **Check:** you return
to Settings with Google listed under sign-in methods. (Signing in with Google
first would be refused in closed mode: Google would be a new account with no
invite. That is the design; see `MULTI_USER.md` section 1.)

**Email and password for yourself is not available.** Adding a password to an
OAuth-only account is out of scope (`MULTI_USER.md` section 15). Test the
email-and-password path with the test account in step 6.

Once the above works, delete `ALLOWED_GITHUB_IDS` and `ALLOWED_EMAILS` from
Vercel and redeploy. Nothing reads them any more, and a stale allowlist in the
dashboard is a trap.

### Step 6. Test account, end to end

**Status: done (owner confirmed 2 Dec 2026).** Not independently visible.

1. **/admin → Invites → create one invite**: max uses **1**, a short expiry
   (1 day). **Copy the code when it appears; it is shown once** and only a hash
   is stored.
2. **In a private window**, open `https://ieltsspeakingcoach.vercel.app/signup`,
   enter the code, and sign up by email and password with an address you can
   read (a second inbox of yours; it need not be a Gmail one).
3. **Check:** the verification email arrives, from your Gmail address (look in
   spam too). The link opens `/verify`; set a password. If no mail arrives, the
   log line says why (Vercel → Logs; no address is in it) and the likely causes
   are the App Password or `APP_BASE_URL` not being https.
4. **Check the test account sees none of your data:** home, history, progress,
   mistakes and vocabulary are empty, and `/admin` shows a not-found page.
5. **Try a Gemini call** (record one short Part 1 answer). **Check:** it is
   marked, and the marked-answer limit shows as 10 a day for this account.
   Optionally set `USER_DAILY_EVAL_CAP=1`, redeploy, and confirm the second
   answer is refused with "You've used today's 10 marked answers" wording, then
   unset it and redeploy.
6. **Settings → Download all my data (JSON).** Check the file downloads and
   holds this account's rows only. Export is limited to 5 an hour per account,
   so do not repeat it more than that while testing.
7. **Before deleting, note the account's user id.** The admin page does not show
   ids, so look it up in the Neon SQL editor (branch `production`):

   ```sql
   select id from users where lower(email) = lower('<test address>');
   ```

   Write the id down. It is an identifier, not a secret.
8. **Settings → Delete account**, type the account's email, confirm.
   **Check:** you are signed out and `/login` says the account was deleted.
9. **Confirm every table is clean.** In the Neon SQL editor, branch
   `production`, read-only queries (replace `<id>` and `<test address>`):

   ```sql
   select
     (select count(*) from users             where id      = '<id>') as users,
     (select count(*) from accounts          where user_id = '<id>') as accounts,
     (select count(*) from password_reset_tokens where user_id = '<id>') as reset_tokens,
     (select count(*) from sessions          where user_id = '<id>') as sessions,
     (select count(*) from answers           where user_id = '<id>') as answers,
     (select count(*) from feedback          where user_id = '<id>') as feedback,
     (select count(*) from mistakes          where user_id = '<id>') as mistakes,
     (select count(*) from vocab_notebook    where user_id = '<id>') as vocab,
     (select count(*) from api_requests      where user_id = '<id>') as api_requests,
     (select count(*) from rate_buckets      where user_id = '<id>') as rate_buckets,
     (select count(*) from signup_tokens     where lower(email) = lower('<test address>')) as signup_tokens;
   ```

   **Check:** every column is `0`. A non-zero count is a bug in deletion: do not
   open sign-ups; keep the exact column names and report them.
   (`limit_buckets` holds keyed hashes with no user id, so it cannot be queried
   by user and is not expected to be empty.)
10. **Check the invite on /admin shows "Used up"** (1/1 uses).
11. Check your own data is untouched: sign in as yourself and compare the
    counts with step 3.

### Step 7. Open sign-ups by invite

**Status: done (owner confirmed 2 Dec 2026).** `SIGNUP_MODE` is set in Production, but its value was not read, so whether it is `invite` is not independently known. The privacy page's Gemini-terms placeholder must be filled in before inviting anyone.

Only after step 6 passed in full: set `SIGNUP_MODE=invite` (Production), then
**redeploy**. **Check:** an invite code now works at `/signup`, and a signup with
no code is refused. Create invites one at a time, with a short expiry, a
single use, and a label so you can tell them apart.

### Step 8. Rollback

In order of severity. Remember that each variable change needs a redeploy.

1. **Stop new accounts:** `SIGNUP_MODE=closed`, redeploy. Existing accounts keep
   working; half-finished sign-ups are refused when they try to create the
   account.
2. **Stop all non-admin use at once:** also set `USERS_ENABLED=0`, redeploy.
   Everyone except admins sees the maintenance state; you keep working. Delete
   the variable and redeploy to reopen.
3. **Stop one person:** /admin → **Disable and sign out** (their data is kept).
4. **Revert code (prefer re-promoting):** Vercel → Deployments → an earlier
   production deployment built from Stage 3 or later → **Promote to
   Production**. Promoting does not rebuild, so it bypasses the schema gate;
   that is fine here, because the schema only moves forward and `0008` is
   additive. **Do not revert the merge commit on its own.** That puts
   pre-Stage-3 code back (see the warning below). Revert the merge commit only
   together with restoring the snapshot branch from step 1 (item 5), accepting
   the loss of everything written since.
5. **Last resort, restore data:** Neon → Branches → `production` → **Restore**
   from `before-0008-multi-user` (or a point in time, only within the 6-hour
   window). This discards everything written since, including other people's
   accounts. See section 6.

**Do not roll back to the `main` that predates Stage 3 as your first move**
(`MULTI_USER.md` section 14, approval item E). That code's `ensureUser` finds a
user with `where lower(email) = ... limit 1`. After `0008` the unique email
index is gone and unverified duplicate emails are allowed, so your sign-in
**may bind to another user's row**, and your answers be written into it. It is
not only a risk of a second empty row. The kill switches (steps 1 and 2) are
the first rollback. If you must go back to that code, do it only together with
a snapshot restore (item 5), so the database and the code agree, and re-check
`npm run db:check` afterwards.

### What only the owner can do (cannot be coded)

Nothing here is checked by a test or a script.

- **Gemini plan and data use.** Confirm the plan your `GEMINI_API_KEY` is on,
  and read that plan's data-use terms **before inviting anyone**: these will be
  other people's voice recordings, sent to Google for transcription. In
  particular check whether the terms for the unpaid tier let Google use inputs
  to improve its products, and whether that differs on a paid tier. Look in
  Google AI Studio (the key's plan and billing page) and the current Gemini API
  Additional Terms of Service. This file does not state what those terms say.
  The app sends audio with `store: false` and never saves it, but that does not
  override the provider's own terms.
- **Billing budget alert.** Google Cloud console → Billing → Budgets & alerts →
  create a budget with an email alert, for the project the key belongs to. It
  alerts; it does not stop spend by itself.
- **Vercel plan terms.** Check that your plan (Hobby, as section 8 assumes)
  allows a site used by other people, and what it says about commercial use.
  Keep it non-commercial, or move plans.
- **Privacy and terms drafts.** Read `/privacy` and `/terms` in full. They are
  drafts with a "Draft for review" banner and make no claim of legal
  compliance. Edit them to match what you actually do, and **replace the
  `[Owner: add a contact address]` placeholder** with a real contact address.
- **Fill in the privacy page's Gemini-terms placeholder before step 7.** The
  `/privacy` draft has an owner placeholder for what Google's Gemini plan terms
  allow (see "Gemini plan and data use" above). **Do not invite anyone until it
  is filled in.**
- **Choose the caps** (step 5), and the Gemini free-tier daily requests figure
  that `GLOBAL_DAILY_REQUEST_CAP` must stay under.
- **Decide when to publish the Google consent screen** (step 4): keep it in
  Testing and list each invitee, or publish it.

### Checks that need a live run

None of these has been confirmed; each needs a real browser, a real deployment
or a real mailbox. Tick them off during steps 5 and 6.

From `MULTI_USER.md` section 11b:

- `/auth/end` really clears the session cookie in the response (check the
  `Set-Cookie` headers).
- The invite and link cookies are really deleted from inside the `signIn`
  callback, and the deletion survives Auth.js's own response cookies.
- `x-forwarded-for` is the client IP on Vercel.
- How long scrypt at `N = 2^16, r = 8, p = 2` takes on Vercel, and that its
  memory fits the function.
- `FragmentToken` keeping the token across a failed password submission in a
  real browser.
- The first real Gmail send, including that the App Password is accepted and
  the message arrives.
- The auth pages rendered at 360, 390, 768 and 1280px in both themes.
- `__Host-` cookies do not work on `http://localhost` in Safari (they need
  `Secure`), so the invite flow cannot be tried there. Use the deployment.

From Stages 4 and 5:

- The `/admin` page and the Settings page have never been rendered in a
  browser, signed in.
- The caps (per-user evaluations, global evaluations, global requests,
  `USERS_ENABLED=0`) have never been exercised through the real routes, signed
  in.
- The OAuth link round trip (Settings → Link Google), the export download, and
  delete followed by the sign-out.
- The first-run notice appearing for a new account and "Got it" dismissing it.
- The sidebar's 38rem minimum height (it grew for the admin and Settings
  entries) is arithmetic, not a measurement. Measure it signed in as an admin
  at the narrowest window that still shows the sidebar, and check that sign-out
  is not clipped.
- Also from Stage 5, none run live: change password end to end (including that
  other sessions are signed out), and the export download in a browser.
- The sidebar threshold with the browser's default font size set to 14px as well
  as 16px. The media queries use both rem and px (38rem and 608px) because rem
  follows the browser's font setting while the row heights are fixed px. Check
  that sign-out is not clipped and the bottom bar takes over below the limit.
- No signed-in page (Settings, admin, home with the first-run notice, practice)
  has been rendered at any width or theme.

---

## 10. Responsive pass rollout (branch `responsive-pass`)

**Status (2 Dec 2026): steps 1 to 5 are done; step 6, the device checklist, is still open.** The branch was merged
into `main` as `05e2cdf` (no-ff) and pushed, and Vercel production deployment
`dpl_3n8UJeud6xTirSQEx8xWFcmtNVBG` built it and serves https://ieltsspeakingcoach.vercel.app. It changes CSS, a few components and the tests. It adds **no
migration, no schema change and no API change**, and it needs no new environment variable.

`playwright` (1.65.1) and `esbuild` (0.25.12) are added as **devDependencies**, pinned
exactly. They have no install scripts, so a Vercel build downloads no browsers, and they are
not part of the deployed bundle. They are used only by `npm run sweep`, which is local.

Commands are PowerShell, run from the root of the `responsive-pass` checkout
(`git branch --show-current` prints `responsive-pass`).

### Step 1. Local checks

**Done 2 Dec 2026.** On the merged `main`, before the push: lint and typecheck clean, 998 offline tests pass, and a local production build compiled. The optional sweep is not part of the deployment.

```powershell
npm run lint; npm run typecheck; npm run test
```

On 2 Dec 2026 this gave 998 offline tests (`DATABASE_URL` empty) and 1118 against the `dev`
branch, 0 failed. Run it again yourself; trust your run, not this line.

Optional, and only if you want to see the measurements yourself (needs a build first and a
one-off browser download, on your machine only):

```powershell
npm run build
npx playwright install chromium webkit firefox
npm run sweep
```

The sweep starts its own server on 127.0.0.1 with the database, Gemini and Gmail variables
blanked, and refuses to run if `VERCEL_ENV` is set. Output goes to the gitignored `.sweep/`.
It is not part of `npm run test`. Do not set `DATABASE_URL` or `VERCEL_ENV` in the window you
run it from.

**Check:** lint, typecheck and tests all exit 0.

### Step 2. Check production's schema

**Done 2 Dec 2026, by the build gate rather than locally.** `npm run db:check` against production was **not** run on the owner's machine (no production URL there). The Vercel build's predeploy gate made the same comparison and passed (step 4).

There is no migration on this branch, but the build gate still runs on every production
build, so confirm production is in step with `drizzle/` first. Use the masked prompt from
section 9 (never paste a connection string):

```powershell
$s = Read-Host "Production connection string" -AsSecureString
$env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
npm run db:check
Remove-Item Env:\DATABASE_URL
```

**Check:** `in sync (N/N applied)`, where N is the number of migrations in `drizzle/` on this
branch. That is 9 here (`0000` to `0008`), so it must say `9/9`. If production is behind,
the build is refused by design. Finish section 9 step 2 first; do not use `SKIP_DB_CHECK`.

### Step 3. Merge through a pull request

**Done 2 Dec 2026.** Merge commit `05e2cdf` (no-ff) on `main`, pushed.

```powershell
git push -u origin responsive-pass
gh pr create --base main --head responsive-pass --title "Responsive pass" --body "CSS, components and tests only. No migration. See DEPLOY.md section 10."
```

Review the diff on GitHub, then merge it there. Merging deploys to production.

### Step 4. Read the Vercel build log

**Done 2 Dec 2026.** Deployment `dpl_3n8UJeud6xTirSQEx8xWFcmtNVBG`: `predeploy: passed: production schema in sync (9/9 migrations applied)`, and only 2 packages added (`playwright` and `playwright-core`) with no browser download.

Vercel -> Deployments -> the new production deployment -> **Build Logs**. Search `predeploy:`.

**Check:**
- `passed: production schema in sync (9/9 migrations applied).`
- The install step downloaded no browser (no `Downloading Chromium`, `Downloading Webkit`
  or `Downloading Firefox` lines).
- The build finished and the deployment shows Ready.

### Step 5. Anonymous smoke test

**Done 2 Dec 2026.** `npm run smoke -- https://ieltsspeakingcoach.vercel.app` passed 9 of 9.

```powershell
npm run smoke -- https://ieltsspeakingcoach.vercel.app
```

**Check:** every row says PASS and the exit code is 0.

### Step 6. The by-hand device checklist

**Open.** Nothing in `UI_CHECKLIST.md` R1 to R5 has been run on a real device.

Work through sections **R1 to R5** of [`UI_CHECKLIST.md`](UI_CHECKLIST.md): iPhone Safari,
an Android phone in Chrome, an iPad, a laptop in Chrome and Firefox with the keyboard only,
and Windows forced colours. **None of these has been run on any real device.** The sweep
measured only a local headless browser. The ones most worth doing first are R1.1 (the level
meter on iPhone Safari), R1.3 and R1.4 (the on-screen keyboard), R1.5 (rotation during a
recording) and R4.1 (the skip link). Write down what fails, with the device and the exact
step number.

### Step 7. Rollback

There is no migration and no data change, so rollback is code only.

- **Fast:** section 6. Vercel -> Deployments -> the last good deployment -> **Promote to
  Production**. It does not rebuild.
- **Clean:** revert the merge commit and push it through a pull request.

```powershell
git switch main
git pull
git revert -m 1 <merge-commit-hash>
```

Nothing in the database needs undoing, and the schema gate is unaffected.
