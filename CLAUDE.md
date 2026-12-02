# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Phases 1 to 5 are code-complete and committed on `main`, pushed to https://github.com/Zorrow14/ielts_speaking_coach. On top of phase 1 (Next.js 16 App Router, Drizzle schema, Auth.js GitHub sign-in with every route protected) the app now has:

- `lib/gemini/` — the only module that calls Gemini, via the `interactions` API with structured JSON output and `store: false`.
- `POST /api/question` and `POST /api/evaluate`, both authenticated, both counted against a daily cap.
- A `MediaRecorder` recorder with named errors for each failure mode, a two-minute soft warning and a three-minute hard stop.
- Practice flows for Parts 1, 2 and 3, a results screen, and a history list that reopens saved feedback.
- Phase 3: a versioned examiner prompt with evidence quotes per criterion, overall computed in code, and deterministic guardrails.
- Phase 4: progress charts, mistake history, a vocabulary notebook with review mode, and a weekly report — all reading SQL aggregates, none of them making a new Gemini call.
- Phase 5: an atomic daily cap, a per-minute burst cap, Gemini timeouts and classified failures, idempotent evaluation, structured request logging, security headers, error boundaries, and `DEPLOY.md`.
- Post-incident hardening (28 Nov): `lib/db-guard.ts` so a database failure is a classified 503 rather than a bare 500, `npm run db:check`, and a `/api/health` that reports schema drift.
- Feature A (retry a question and compare) and the UI redesign (Stages 1 and 2), both on `main`.
- UI follow-up (29 Nov, **merged to `main` and deployed**, commit `b30ee63`). Its contents:
  - The core overall leads every screen, with the with-pronunciation figure secondary.
  - A copyable error reference under API errors.
  - Zero orphan class names, enforced by a test.
  - Contrast and form-label tests.
  - `UI_CHECKLIST.md`.

  431 offline tests.
- Hardening round 2 (29 Nov, **merged to `main` and deployed**, commit `a3c1e53`):
  - `SMOKE_TEST.md` and `npm run smoke -- <url>`.
  - A predeploy gate that fails a production build whose database is behind.
  - The allowlist by GitHub numeric id.
  - `feedback.overall_core`, the overall without pronunciation, in the data layer only.
  - A fix for `GET /api/progress`, which had returned 500 for any user with an answer.

  431 tests run offline (counted on 30 Nov 2026 with `DATABASE_URL` empty; the 22 database tests skip), plus 22 database tests that pass against `dev`.

Lint, typecheck, build and tests all pass. What has been checked against live services:

- `.env.local` exists with all eight values filled in.
- **All eight migrations (`0000`–`0007`) are applied to both Neon branches, `dev` and `production`.** (`0008` from the multi-user work is also applied to both: production was reported `9/9` on 2 Dec 2026, see the multi-user status above.) `0007_overall_core` reached production on 29 Nov 2026, after a snapshot and before the merge. `npm run db:check` against production reported `in sync (8/8 applied)` on 29 Nov. `0006` (feature A's `answers.retry_of_answer_id`) reached production on 28 Nov 2026, after feature A had already been deployed without it - `/api/health` reported `schema_behind` naming `0006_perfect_gorgon` until it was applied. Confirmed by querying `drizzle.__drizzle_migrations` on each, and on production by checking that `rate_buckets`, `feedback.prompt_version`, `vocab_notebook.next_review`, `answers.client_token`, `mistakes_user_pair_folded_idx` and the ten-value `mistake_category` enum all exist.
- The Gemini `interactions` call has been exercised live for both shapes — a Part 1 question, and an evaluation with inline audio — and returns schema-valid JSON.
- The app is deployed on Vercel. Production deployment `dpl_8nX9fgNtSCMmX2VWTke1zUf86nJb` serves commit `a3c1e53` (29 Nov; superseded by the 2 Dec deployment above).
- **The predeploy gate works on Vercel.** That build's log shows `predeploy: production build: checking the production schema (8 migrations in this build)...` then `passed: production schema in sync (8/8 migrations applied).` So Vercel runs `npm run build` (and with it `prebuild`), `DATABASE_URL` is available at build time, and Node runs the `.mts` scripts natively.
- `npm run smoke -- https://ieltsspeakingcoach.vercel.app` passed all 9 checks on 29 Nov: health 200 with `schema 8/8 applied`, `/login` 200, `/` redirects to `/login`, `POST /api/question` signed out is 401 JSON, and CSP, nosniff, `X-Frame-Options: DENY` and HSTS present with no `X-Powered-By`.
- The calibration harness has run against the real model: 36 of 36 calls succeeded, band ordering holds, run-to-run spread is 0 or 0.5.

**The core loop works in production.** On 29 Nov 2026 the owner ran the full `SMOKE_TEST.md` phone checklist against the deployed URL and reported every step passing: GitHub sign-in, a recorded and marked Part 1 session, the results screen, retry and compare, history after a reload, progress, saving a phrase, and sign-out. This is the owner's report, not something observed from the logs. Vercel keeps runtime logs for only an hour on this plan, and the device(s) used were not recorded.

**Database password rotated (29 Nov 2026).** The `neondb_owner` password had been exposed in a chat transcript more than once. It was reset, `DATABASE_URL` in Vercel (Production) was updated, and production was redeployed as `dpl_85iqrRmvjEs8YZpB3UroA7oboGyZ`, after the edit. Health is 200 with the database reachable, and `.env.local` connects to `dev` (`db:check` in sync). **Never paste a connection string into a chat, an issue or a `Read-Host` label.** Use the masked prompt in `DEPLOY.md` section 4.

**Multi-user work is merged to `main`** (PR #1, `e636678`; design in `MULTI_USER.md`, approved 30 Nov 2026), and the admin daily-cap exemption is on `main` too (`d621845`). **Production schema is at 9 of 9 migrations, `0000`-`0008`:** `npm run smoke -- https://ieltsspeakingcoach.vercel.app` on 2 Dec 2026 reported `schema 9/9 applied`, and the Vercel production build log of the same day printed `predeploy: passed: production schema in sync (9/9 migrations applied)`. Production deployment `dpl_Ds6g8fa91bu6zRNBiKacy3KDRPaW` serves `18e6a06` on `main`. **Owner-confirmed on 2 Dec 2026:** the manual steps of `DEPLOY.md` section 9 were done (owner-account linking, the environment variables, the test account). **Checked independently:** a read-only listing of the Vercel Production environment variable *names* (no values read) shows `USER_DAILY_EVAL_CAP`, `GLOBAL_DAILY_EVAL_CAP`, `GLOBAL_DAILY_REQUEST_CAP`, `BURST_REQUEST_CAP`, `DAILY_REQUEST_CAP`, `SIGNUP_MODE`, `APP_BASE_URL`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `AUTH_SECRET`, `DATABASE_URL` (Production only), `GEMINI_API_KEY` and `GEMINI_MODEL`. `ALLOWED_GITHUB_IDS` and `ALLOWED_EMAILS` are no longer set. `USERS_ENABLED` is not set, so it defaults to on. **The owner-account link was not independently checked** (that needs a production query), so it rests on the owner's confirmation; neither were the variable values, including whether `SIGNUP_MODE` is `invite`. The first multi-user gate was run on `23140d8` on 30 Nov 2026: lint, typecheck and `npm run build` clean; **858 offline tests** and **962 against `dev`** as first recorded, 0 failed. **Those two figures were inflated by a stale compiled test in `.testbuild`;** the recount before the responsive branch was 852 offline and 972 against `dev`.

**Admin daily-cap exemption (1 Dec 2026, merged to `main` as `d621845`).** Admins skip `DAILY_REQUEST_CAP` and nothing else; the burst cap still applies, and they were already outside the evaluation and global caps. No migration. Gate: lint and typecheck clean, **868 offline tests** and **988 against `dev`** as first recorded, 0 failed (same inflation from a stale compiled test; the real figures before the responsive branch were 852 and 972). Three existing tests that asserted the old rule were changed: `caps.test.ts` "an admin is still bound by the per-user daily cap" is now its reverse, and the two `isolation.test.ts` daily-cap tests plus `caps.test.ts` "daily refusals spend minute units" used `role: "admin"` only to step around the global caps, so they now run as a normal user with an isolated global key.

**Responsive pass (2 Dec 2026; merged to `main` as `05e2cdf` and deployed).** No migration, no schema change, no change to any API route. Commits since `main`, oldest first: `81d8de1` plan; `2eeda0d` `playwright` 1.65.1 and `esbuild` 0.25.12 as exact devDependencies (no install scripts, so Vercel downloads no browsers); `e5880cd`, `ac39b55`, `b74401c`, `bc345b6`, `9693e19` the sweep tooling; `6055d53` G1, `65bea74` G2, `0341de7` G3, `0744720` G4, `c64801e` G4b and G5, `a4ec351` G6; `4ca49a9` the skip link (the message of `a4ec351` claimed it had added the link before it existed, and `4ca49a9` is the commit that did); `89d0529` the Stage 3 structure guards; `3453ce6` Stage 4 fixes (a WebKit radio fill, large-font overflow at 320px).

- What changed: buttons wrap their labels and keep notch padding in landscape; 44px segmented options, brand link and settings links; the home grid, part list and result criteria follow their container; bottom-bar spacing tokens and scroll padding; a compact idle and recording dock, compact practice header and two-column More sheet in short or landscape windows; wrapping table labels, 64rem data pages and capped chart heights; focusable labelled table regions; hover only under `(hover: hover)`; forced-colours checked state for the segmented control; a "Skip to content" link; a viewport meta on `global-error`.
- **Deployed (2 Dec 2026):** `responsive-pass` was merged into `main` as merge commit `05e2cdf` (no-ff) and pushed. Before the push, on the merged `main`: lint and typecheck clean, 998 offline tests pass, and a local production build compiled. Vercel production deployment `dpl_3n8UJeud6xTirSQEx8xWFcmtNVBG` built `05e2cdf` and serves https://ieltsspeakingcoach.vercel.app; its build log shows `predeploy: passed: production schema in sync (9/9 migrations applied)` and only 2 packages added (`playwright` and `playwright-core`), with no browser download. `npm run smoke -- https://ieltsspeakingcoach.vercel.app` passed 9 of 9 afterwards. **`npm run db:check` against production was not run locally** (no production URL on that machine); the build's predeploy gate made the same comparison and passed.
- Gate, run 2 Dec 2026: lint and typecheck clean; **998 offline tests** (`DATABASE_URL` empty) and **1118 against the `dev` branch**, 0 failed.
- **Measured with `npm run sweep`** (a local headless Playwright run, fixture pages for signed-in screens; Chromium full matrix of 12 widths, height probes, 844x390, 667x375, 200% and 400% zoom, both themes, 32 targets): every criterion passes except 10 checks at 400% zoom (320x200), where focusable table regions are taller than the visible band. The same sweep on the code before Stage 2 found overflow 86, element escape 84, tap targets 770, bar overlap 600, focus or scroll under the bar 662, question hidden by the dock 52, oversized fields 288, sheet 16. WebKit and Firefox (Playwright engines, cells 320, 390, 768, 1280 and 844x390): all pass except A4b (focus, then hit-test). WebKit has 140 failures because programmatic `focus()` does not scroll a partly visible control or apply scroll-padding there while `scrollIntoView` passes; Firefox has 26, mostly tall table regions. Large default font: Firefox at 20px and 24px works with overflow 0; headless Chromium does not honour the preference, so it is recorded unsupported. Known and left: at 844x390 with a 20px font the question shows 62px above the dock (target 96), and some focus-under-the-bar failures remain at the large font.
- **Not measured at all, so not verified:** a real iPhone, Android phone or iPad; the level meter on iPhone Safari; the on-screen keyboard; the notch on hardware; the Safari toolbar; forced-colours rendering; signed-in pages on a live server (the owner chose to skip the storage-state sweep). `UI_CHECKLIST.md` sections R1 to R5 are the by-hand steps, none of them run. Rollout is `DEPLOY.md` section 10: steps 1 to 5 done on 2 Dec 2026, step 6 (the device checklist) still open.
- Owner decisions: the 38rem/608px sidebar thresholds kept; Playwright approved; data pages at 64rem; the tap-target guard limited to a class list; esbuild approved; signed-in sweep skipped; a compact practice header; the orientation trigger kept.
- **Commit IDs were rewritten on 2 Dec 2026 (messages only; file contents are unchanged). The old-to-new map is in `ROLLBACK_NOTES.md`.**

What was built (multi-user): sign-in by Google, GitHub or email and password, invite-only sign-up and session states, all through `lib/auth/` (Stage 3); a per-user evaluation cap, two global caps for non-admins and `/admin` (Stage 4); `/settings`, the data export, account deletion, the first-run notice and draft `/privacy` and `/terms` pages (Stage 5). The Stage 3, 4 and 5 security reviews each found no blockers and no highs, and their mediums and lows are fixed. A re-review of the Stage 5 fixes found no blockers, highs or mediums; five of its six lows (sidebar bands at a 14px default font, a download link during maintenance, cross-site export requests refused, privacy additions, export allow-list for the profile and accounts) were fixed in a last round, and the sixth (the whole export is still read in one Neon HTTP batch, so a very large account would hit Neon's response limit as a classified 503) is recorded. **Not verified live:** no signed-in page (settings, admin, home with the notice, practice) has been rendered at any width or theme, the sidebar threshold is arithmetic and not measured, and the OAuth link round trip, export download, delete then sign-out, change password end to end and the first real Gmail send have not run. The full lists are in `MULTI_USER.md` sections 11b and 11e and `DEPLOY.md` section 9. `scripts/link-owner-account.mts` exists; only dry runs, against `dev`, have been made.

`IELTS_Speaking_Coach_Project_Plan.md` (plan date 26 Nov 2026) is the authoritative spec. Read it before making architectural choices; update it when a decision in it changes, and keep this file in sync with what actually exists.

## What this app is

A single-user web app that simulates IELTS Speaking Parts 1, 2 and 3: it records a spoken answer, sends the audio to Gemini once, and gets back a transcript plus criterion-based band estimates, specific mistakes with corrections, and next steps. History, repeated-mistake tracking, progress charts and a vocabulary notebook are built on the stored results.

Scores are AI estimates and must always be labeled as such in the UI — never presented as official IELTS bands. Pronunciation is an indicator only, not a band.

## Hard rules

- **No `localStorage` / `sessionStorage` for app data.** Everything persists in Neon.
- **Never call Gemini from the browser.** The key lives in server environment variables only.
- **Store transcripts and feedback only.** Never save or log audio.
- **User data:** every table that holds a user's data has `user_id` with `ON DELETE CASCADE`, and every query on such a table filters by `user_id`. Only `invites`, `signup_tokens` and `limit_buckets` have no `user_id`; a structure test fails on any other (reasons in `MULTI_USER.md` section 9). Identity and admin lookups (`lib/db/identity.ts`, `admin.ts`, `invites.ts`) return identity or admin fields only, never practice data.
- **Secrets:** never print or commit `.env*`. Keep a `.env.example` with variable names only.
- Label all scores as estimates. Never present Pronunciation as a real band.

## Architecture (as planned)

Next.js App Router (TypeScript) on Vercel, Neon serverless Postgres via `@neondatabase/serverless` and Drizzle, Auth.js for login, Gemini for generation and evaluation.

Three constraints shape most of the code:

- **Gemini is server-side only.** The browser never calls Gemini; it posts audio to `/api/evaluate`, which does transcription and scoring in a single Gemini request and writes the result to Neon.
- **Audio is never persisted.** `MediaRecorder` captures it, the route forwards it to Gemini, and it is discarded after the response. Only transcripts and feedback are stored. Recordings are capped at ~3 minutes to stay under Vercel's ~4.5 MB request body limit.
- **Postgres is the only store for app data.** Every table carries `user_id` from day one and every query filters on it, even though there is one user today — this is what makes multi-user possible later without a migration.

### Data model

`users` → `sessions` (one per Part attempt) → `answers` (one per question) → `feedback` and `mistakes` (both keyed to an answer). `vocab_notebook` hangs off `users` with an optional `source_answer_id`. Progress charts read `feedback`; repeated-mistake analysis reads `mistakes`. See the plan's schema table for columns.

### API routes

- `POST /api/question` — Part 1 question, Part 2 cue card, or a Part 3 follow-up derived from the previous answer.
- `POST /api/evaluate` — the core pipeline: audio in, one Gemini call, transcript + schema-validated JSON feedback out, saved to Neon. Enforces the per-user daily request cap.
- `GET /api/progress` — score trends, repeated mistakes, session history.
- `GET/POST /api/vocab` — vocabulary notebook.

### Evaluation contract

Gemini's output is validated against a JSON schema before anything is saved; invalid output gets exactly one retry. The prompt carries the band descriptors and an explicit no-rounding-up rule, because the main quality risk is inflated scores. Feedback must name specific mistakes with original, correction, and a short explanation in simple English rather than general advice. The learner always answers before seeing a model answer — model answers appear only after evaluation.

## Environment variables

See `.env.example` for the full list with comments. Phase 1 needs:

- `DATABASE_URL` — Neon pooled connection string. Use a Neon **branch**, not the production branch, for local work and migrations.
- `AUTH_SECRET` — generate with `npx auth secret`.
- `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` — from a GitHub OAuth app. GitHub was chosen as the provider in phase 1.
- `ALLOWED_GITHUB_IDS` — **retired**: no code on `main` reads it (since the multi-user merge) and it is gone from `.env.example`. If it is still set in Vercel it does nothing; whether to delete it is the owner's call (`DEPLOY.md` section 9, step 5).
- `ALLOWED_EMAILS` — **retired**, same as above.
- `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` — Google OAuth client (multi-user, on `main`). Auth.js reads them itself.
- `USER_DAILY_EVAL_CAP` — (multi-user, on `main`) marked answers per non-admin user per UTC day, `/api/evaluate` only. Default 10. `0` closes it for non-admins; garbage or negative falls back to the default.
- `GLOBAL_DAILY_EVAL_CAP` — (multi-user, on `main`) marked answers per UTC day across all non-admin users. Default 60. `0` closes it.
- `GLOBAL_DAILY_REQUEST_CAP` — (multi-user, on `main`) every Gemini request per UTC day across all non-admin users. Default 150; set it below the model's free-tier daily quota minus the owner's own expected use. `0` closes it. Admins are exempt from these three **and from `DAILY_REQUEST_CAP`** (since 1 Dec 2026); only `BURST_REQUEST_CAP` (6 a minute) binds them, so it is the one guard against a runaway admin client.
- `SIGNUP_MODE` — `closed` by default; `invite` lets someone with a valid invite code create an account; anything else, `open` included, is closed. Existing accounts always sign in.
- `USERS_ENABLED` — `0` puts the app in maintenance for non-admins (read by `lib/auth/resolve-session.ts`); anything else, or unset, is on.
- `APP_BASE_URL` — absolute base for links in sign-up and reset emails. It must be https in production, or no link is sent.
- `GMAIL_USER` / `GMAIL_APP_PASSWORD` — Gmail SMTP through the built-in sender. The app password needs 2-Step Verification. Both must be set, or email is unavailable (sign-up and reset still answer "Check your inbox", nothing is sent, the failure is logged).
- `GEMINI_API_KEY` — server only.
- `SKIP_DB_CHECK` — **emergency only**. `1` bypasses the predeploy schema gate with a loud banner. Set it, redeploy, delete it. `DEPLOY.md` section 4 says when it is justified (almost never).
- `VERCEL_ENV` — set by Vercel, not by us. The gate runs only when it is `production`.

## Commands

```
npm run dev          # local dev server
npm run build        # production build (Turbopack); runs tsc as part of it.
                     # npm runs `prebuild` first: the schema gate, which skips
                     # unless VERCEL_ENV=production
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
npm run db:generate  # generate SQL in drizzle/ from schema changes
npm run db:migrate   # apply pending migrations to the DATABASE_URL target
npm run db:studio    # drizzle-kit studio, browse the data
npm run db:check     # are the DATABASE_URL target's migrations in step with drizzle/?
npm run smoke -- <url>  # anonymous checks against a deployment; no credentials
npm run calibrate    # run the fixture transcripts against the real model
npm run sweep        # local Playwright measurement of RESPONSIVE_PLAN.md section A
npm run sweep:fixtures  # the same on the fixture pages only
npm run test         # node:test suite (unit, structural, and DB when DATABASE_URL is set)
```

The DB tests on `dev` **fail, not skip,** if `dev` holds an enabled admin they did not create; `ALLOW_FOREIGN_ADMINS=1` opts out (test-only, not a runtime variable). So never run `link-owner-account --apply` against `dev`.

`npm run sweep` is **not part of `npm run test`**. It needs a `next build` first and a one-off `npx playwright install chromium webkit firefox`. It starts its own `next start` on 127.0.0.1 with `DATABASE_URL`, `GEMINI_API_KEY` and `GMAIL_*` blanked, refuses to run if `VERCEL_ENV` is set, uses fixture pages for the signed-in screens, and writes only to the gitignored `.sweep/`. `playwright` and `esbuild` are devDependencies and are not in the deployed bundle. In Git Bash, set `MSYS_NO_PATHCONV=1` or write a target without its leading slash, or the shell rewrites it into a Windows path.

The quality gate before calling a phase done is `npm run lint && npm run typecheck && npm run build && npm run test`.

**Before any deploy, also run `npm run db:check` against production.** It prints the migrations the target has applied against the journal in `drizzle/` and exits 1 when the database is behind, which is the exact failure that took the app down on 27 Nov. Names and counts only; it never prints a connection string. It runs on Node's native TypeScript support (22.18+), so there is no build step and no new dependency — that is why `allowImportingTsExtensions` is on in the root tsconfig and explicitly off in the two configs that emit.

`npm run test` uses Node's built-in `node:test` runner — **no test-runner dependency**. It compiles with `tsconfig.tests.json` into a gitignored `.testbuild/`, the same trick the calibration harness uses. The database-backed tests (user isolation, the daily-cap race, idempotency) **skip with a reason** when `DATABASE_URL` is unset, so point it at a disposable branch to run them; they insert and then delete throwaway users, so never aim them at production.

**All eight migrations (`0000`–`0007`) are applied to both `dev` and `production`** as of 29 Nov 2026. `npm run db:check` is how you confirm that rather than trusting this paragraph — it reads the target database and exits non-zero if it is behind.

**The predeploy gate** (`scripts/predeploy-check.mts`, npm's `prebuild`) does the same comparison inside every Vercel production build and fails the build when production is behind, so the previous deployment keeps serving. The decision is the pure `decideGate()` in `lib/deploy-gate.ts`. It does not load `.env.local`, never prints the URL or a driver error, and treats an unreachable database as a warning, not a failure. `--simulate=<scenario>` shows any outcome with no connection. The order is therefore always **migrate production, then merge**.

`0003` to `0007` are additive and safe on populated tables. `0007` adds the nullable `feedback.overall_core`; existing rows are filled by `node scripts/backfill-overall-core.mts` (dry run by default, `--apply` to write). That script calls the same `computeOverallCore()` as new answers do and only ever fills nulls, so it is safe to re-run while the app is live. `0002` is not — see below. It ran while `feedback` and `mistakes` were empty on both branches, which is the only window in which it could have succeeded. Full procedure, including how to apply to production and how to roll a bad migration back, is in `DEPLOY.md`.

`0002` recreates the `mistake_category` enum rather than extending it, because phase 3 replaced the values wholesale. That drops and recreates the type, so it only succeeds while `mistakes` is empty; it also adds `prompt_version`, `model` and `pronunciation_confidence` as NOT NULL with no default, which likewise requires an empty `feedback`. Both tables were empty when it was generated. If rows exist by the time it runs, the migration needs a data-mapping step first.

`npm run calibrate` compiles `tests/calibration` with `tsconfig.calibration.json` (plain tsc to CommonJS in `.calibration/`, gitignored) and runs it on Node. This is deliberately not a test runner: the harness is the only thing that needed one, and compiling with the tsc already present avoided a new dependency. It exits non-zero if band ordering breaks or a fixture scores more than 0.5 above its intended band.

`drizzle-kit migrate` decides what to re-run by comparing the journal's `created_at` against each migration folder's timestamp, not by hash. Note that it normalises CRLF to LF before hashing the SQL file, so a hash computed from the file as it sits on disk (Windows checks these out as CRLF) will not match the stored one.

`drizzle.config.ts` loads `.env.local` with `process.loadEnvFile`, so `db:*` commands pick up the same `DATABASE_URL` as the app without a dotenv dependency. **`db:migrate` writes to whatever `DATABASE_URL` points at** — check it is a Neon branch first.

There is a moderate `npm audit` advisory (esbuild, via drizzle-kit's bundled transpiler). It is dev-tooling only and `npm audit fix --force` downgrades drizzle-kit to 0.18, so it is deliberately left alone.

**Decision (2 Dec 2026): the `cross-spawn` advisory (GHSA-ghv9-86vm-4v8m, rated critical) is deferred.** It comes in through eslint, is dev-only and is not in the deployed bundle. The fixed 7.1.x releases date from 28 to 29 Nov 2026, under two weeks old, so the update is held until about 13 Dec 2026. `npm audit fix` (not `--force`) is expected to change only `cross-spawn`; check that in the diff before committing.

## Build order

The plan sequences work as: setup → core record/evaluate loop → feedback quality → progress and notebook → hardening (mic permission and upload errors, daily cap, mobile layout). If time runs short, charts and the vocabulary notebook are the first things to cut.

## Working style

- Build one phase at a time. Stop at each phase's "done when" (plan section 6) and show how to verify it.
- Keep it simple. Do not add libraries or features outside the plan without asking.
- Run lint, typecheck, and build before saying a phase is done.
- Commit after each working step with a clear message.
- The app must work on mobile browsers, with clear handling of mic permission and failed uploads.

## Where the code lives

- `auth.config.ts` — edge-safe Auth.js config (providers, `/login` page, the `authorized` gate). No database imports; `proxy.ts` uses this.
- `auth.ts` — full Auth.js config (Google, GitHub, Credentials, JWT sessions): the `signIn` callback returns the verdict of `decideSignIn()` from `lib/auth/decide-sign-in.ts`, and the `jwt`/`session` callbacks recompute the session state from the database on every call. A custom Auth.js logger keeps driver text out of the logs. It never logs the profile or an email.
- `lib/auth/` — everything auth. The pure sign-in decision (fails closed); the session states (`ok`, `ended`, `disabled`, `db_unavailable`) and `session.ts`, **the only caller of `auth()`** (routes, pages and actions go through its `requireUser`/`requirePageUser`/`getViewer`); `password.ts` (scrypt, no dependency); sealed `invite` and `link` cookies; `limits.ts` (keyed-hash rate limits over `limit_buckets`); the email flows and token flows, each with injected dependencies so their order is unit tested; and `smtp.ts`/`email.ts`, a small built-in Gmail SMTP sender on `node:tls` (no library). `MULTI_USER.md` section 11b lists what differs from the design.
- Auth pages and actions: `app/login`, `app/signup`, `app/verify`, `app/reset` and `app/reset/confirm` (each `actions.ts` holds the server actions), the `/auth/end` route handler, and `components/FragmentToken.tsx`, which moves a `#t=` token out of the address bar into memory.
- `app/admin/` (`page.tsx`, `data.ts`, `actions.ts`) — the admin-only page: create, list, revoke and clear the label of invites (the code is shown once, only in the server action's return value, never in a URL, cookie, log or the database), the user count and list, and "Disable and sign out" / enable for non-admins. `data.ts` is server-only and calls `requireAdminPage()` first. Each action calls the admin helper first and re-checks the actor in SQL. Supporting files: `lib/auth/admin-forms.ts` (strict form parsing), `adminMessageFor` in `lib/auth/messages.ts`, `countUsers`/`listUsersForAdmin` in `lib/db/admin.ts` (both take `adminId`, return 0 or `[]` for a non-admin, and never touch practice data), `components/InviteCreateForm.tsx`, and an Admin nav entry (shield icon) shown only to admins. Never rendered in a browser yet.
- `app/settings/` (`page.tsx`, `data.ts`, `actions.ts`) — account, sign-in methods (Link Google/GitHub for configured, unlinked providers), change password (credentials users), "Download all my data (JSON)" and delete account by typing the email. Change password runs rules, then login limits (shared with `/login`), then verify, then `setPasswordIfUnchanged` (one statement: bumps the session version, deletes outstanding reset tokens; a concurrent change gives `try_again`), then signs out everywhere. `lib/auth/settings-forms.ts` parses the forms; `settingsMessageFor` and `account_deleted` are in `lib/auth/messages.ts`.
- `app/api/account/export/route.ts` — streamed compact JSON (`lib/auth/export-stream.ts`), limited to 5 an hour per user (`export_user` in `limit_buckets`). It works during maintenance (`requireUser(log, { allowMaintenance: true })`, the only caller of that option); disabled and ended accounts are still refused. `lib/db/account.ts` has `exportAccount` and explicit column allow-lists, `EXPORTED_COLUMNS` and `EXCLUDED_COLUMNS` (with `EXPORTED_TABLES`, `NOT_EXPORTED`): a new column is not exported until it is listed. `feedback.rawJson` is exported on purpose; `answers.clientToken` is not.
- `components/FirstRunNotice.tsx` (home and `/practice`, dismissed through `users.notice_seen_at`, read by one query, `getNoticeSeenAt`) and `lib/auth/first-run.ts`. `/privacy` and `/terms` are public drafts marked "Draft for review". They hold owner placeholders for the contact address and for what Google's Gemini plan terms allow. **Do not invite anyone until the second is filled in.** `lib/db/identity.ts` also has `getAccountSummary`, `getPasswordHash` and `setPasswordIfUnchanged`.
- `proxy.ts` — route protection (Next 16's rename of `middleware.ts`). Everything is private except the public list in `lib/auth/public-paths.ts` (`/login`, `/signup`, `/verify`, `/reset`, `/reset/confirm`, `/auth/end`, `/privacy`, `/terms`, `/api/auth/*`, `/api/health`). The matcher is anchored and excludes `/auth/end`.
- `lib/db/index.ts` — `getDb()`, a lazily created Drizzle client over Neon HTTP. Lazy so `next build` works without `DATABASE_URL`.
- `lib/db/schema.ts` — the six tables. `lib/db/users.ts` — `ensureUser()`, the Auth.js-to-Postgres bridge.
- `lib/schemas.ts` — zod schemas plus the plainer JSON Schemas sent to Gemini. The two are deliberately different: Gemini ignores constraints like `minLength`, so zod is the real gate. It is also where the evidence rule is enforced: a criterion band with no quote behind it is rejected.
- `lib/prompts/evaluate.ts` — **the examiner prompt**, with `PROMPT_VERSION`. Band descriptors, the start-low strictness rule, the evidence requirement, grammar error counting, per-part expectations, pronunciation confidence, and the model-answer prompt. Bump the version on any change that could move scores.
- `lib/scoring.ts` — the arithmetic and the deterministic guardrails, as named constants at the top of the file. The overall band is computed here, never asked of the model. `overall` averages all four criteria. `computeOverallCore()` averages fluency, lexical and grammar only, giving the number to track toward a target, since it doesn't rest on the pronunciation indicator. Both are stored. `overall_core` is null on rows not yet backfilled; readers pass that through as null and never coalesce it to zero.
- `lib/result-view.ts` — `buildResultView()`, the single shape both the live result and the history page render. Adding a field here makes it appear in both.
- `lib/gemini/` — `index.ts` is the single entry point (every call, the retry, the key, the temperature); `prompts.ts` now holds only the question and cue-card prompts.
- `lib/audio.ts` — recording limits and the browser-MIME to Gemini-MIME mapping, shared by the recorder and `/api/evaluate`.
- `lib/rate-limit.ts` — the daily cap and the per-minute burst cap. **Atomic**: one `insert ... on conflict do update ... where used < cap` against `rate_buckets`, so the conflicting row is locked and the limit re-checked against it. Parallel requests cannot both see the last slot. `api_requests` is now only an audit log, not the enforcement path. On `multi-user` it also holds the per-user evaluation cap and the two global caps (`limit_buckets` scopes `global_evaluations` and `global_requests`, key `all`), and `consumeDailyAllowance(userId, route, { role })` takes them in order: day, user evaluations, burst, global evaluations, global requests. **Admins (role exactly `"admin"`, from the database-refreshed session) touch only the burst counter**: no day, evaluation or global unit is read or written, and the result is `{ allowed: true, dailyCapSkipped: true }` with no `used`/`cap`. The routes reply with `usage: clientUsage(allowance)`, which the practice screen shows as "No daily limit (admin)" instead of "12 of 40". The burst cap is never skipped for anyone. Pinned by `tests/db/admin-daily-exempt.test.ts` and `tests/unit/admin-daily-exempt.test.ts`. A refused request still spends one burst unit, so a client at a cap is throttled to the burst rate and `limit: "burst"` can appear for one at its daily cap. A database error midway rolls back the units taken in that call. Window starts come from one JS `Date` per call. `consumeDailyAllowanceAt`, `consumeLimitAt` and `refundLimit` are test-only exports. The three Gemini routes pass the role, and `requireUser` is their first await, so maintenance and disabled refusals come before any cap or Gemini call (a structure test pins it).
- `lib/db-guard.ts` — **the seam that makes a database failure legible.** `dbCall(step, fn)` labels a call; `DatabaseError` digs the SQLSTATE out of drizzle's wrapper; `databaseFailure(log, error)` turns it into a classified 503. The five codes meaning the schema is behind the code get `errorKind: "schema_behind"` and a message saying retrying will not help.
- `lib/schema-state.ts` — compares applied migrations against the journal. Pure: the health route feeds it the journal by import, `scripts/db-check.mts` by `fs`.
- `lib/log.ts` — structured logging. One JSON line per request with a request id, route, user id, status, duration and error kind, and **never** audio, transcripts, prompts or secrets. `errorResponse()` is how routes reply, so no handler can accidentally return a stack.
- `lib/db/queries.ts` — every read and write for sessions, answers, feedback and mistakes, including the atomic `db.batch` save.
- `lib/db/progress.ts` — **all phase 4 aggregation, in SQL**. Moving averages are window functions, the streak is gaps-and-islands, the week comparisons are filtered aggregates. Nothing is averaged in the browser.
- `lib/db/vocab.ts` — notebook reads and writes plus the 1/3/7/14 day review ladder. Ownership is in the `WHERE` clause of every statement.
- `lib/time.ts` — `APP_TIME_ZONE` (Asia/Kuala_Lumpur), the single constant every day boundary casts through, plus the `Intl` formatters. The UTC request cap deliberately does not use it.
- `lib/focus.ts` — the weekly report's three focus points, as rules over stored data. No Gemini call, and each point carries the number it came from.
- `components/` — `Recorder.tsx` (microphone and clocks), `PracticeSession.tsx` (the per-part flow), `ResultCard.tsx` (shared by the live result and history), `ModelAnswer.tsx` (the on-demand band 7.5 example).
- `components/ProgressCharts.tsx` — Chart.js line and bar charts. Series colours are CVD-validated palette slots, dark mode is a separate set of steps rather than an inversion, and the expandable table is **required** (canvas is invisible to screen readers, and three light-mode steps fall below 3:1 contrast).
- `components/Nav.tsx`, `SaveToNotebook.tsx`, `VocabList.tsx`, `VocabReview.tsx` — the phase 4 client components.
- `next.config.ts` — security headers and the CSP. `script-src` still needs `'unsafe-inline'` for Next's bootstrap scripts; removing it needs per-request nonces through middleware, and that is recorded as an accepted limitation rather than ignored.
- `scripts/db-check.mts` — `npm run db:check`. Plain Node, no build step.
- `scripts/predeploy-check.mts` + `lib/deploy-gate.ts` — the build gate (see Commands).
- `scripts/smoke.mts` + `lib/smoke.ts` — `npm run smoke -- <url>`. Anonymous checks only; the pass/fail logic is pure and tested with fake responses. `SMOKE_TEST.md` is the manual phone checklist that goes with it.
- `scripts/backfill-overall-core.mts` — the one-off `overall_core` backfill.
- **Scripts in `scripts/*.mts` that import from `lib/`** run on Node's type stripping, so `lib` files they import may only use `import type` for other `lib` files (an extensionless value import fails in Node ESM). `lib/deploy-gate.ts`, `lib/smoke.ts` and `lib/scoring.ts` follow this.
- `tests/` — `unit/` pins the scoring arithmetic, guardrails, zod rejections, the database-failure path and the drift comparison; `structure/` reads the source and asserts codebase-wide properties (every route authenticated, every query scoped by user, no secret in a client component); `db/` covers isolation, the cap race and idempotency against a real database.
- `DEPLOY.md` — environment variables, branch setup, migration procedure, smoke test, rollback, and the backup/recovery notes.
- `CALIBRATION_REVIEW.md` — the two disputed fixtures laid out with transcripts, runs and evidence quotes, for a human to settle. Neither has been relabelled.
- `tests/calibration/` — `fixtures.ts` holds hand-written transcripts at known bands, including three in the user's own error profile; `run.ts` scores each three times and reports spread, ordering and inflation. Not part of the app.

## Design system

Direction A, "exam room": quiet, paper-like, the question dominant. The home page alone borrows some warmth (greeting, streak, one focus); practice and results stay exam-quiet, because every score is an estimate and a celebratory UI would oversell it.

**Where things live**

- `app/globals.css` is only an entry point. It imports, in order: `styles/layers.css` (the cascade order, which MUST be imported first or the bundler emits it last and order silently falls back to import order), `tokens.css`, `base.css`, `components.css`, `shell.css`, `pages.css`, `home.css`.
- `app/styles/tokens.css` is **the only file allowed raw colour values**. Colour, type scale, spacing, radius, shadow, motion durations and layout sizes are all custom properties here.
- Dark mode is its own set of steps, defined twice in `tokens.css` (manual `[data-theme="dark"]`, and inside `prefers-color-scheme`). The two blocks must stay identical; a test enforces it.
- `components/Icon.tsx` is the icon set, drawn for this project. No icon library.

**Theme**

System by default; a System / Light / Dark switch (`components/ThemeToggle.tsx`) in the sidebar and the phone "More" sheet. The choice is a first-party `theme` cookie holding one of two words, read in `app/layout.tsx` and rendered into `<html data-theme>`, so the first paint is right with **no inline script**. It is not app data, so it does not conflict with the no-localStorage rule, and it needed no schema change. The cost, accepted: every route renders dynamically. `lib/theme.ts` holds the cookie definition and `THEME_COLORS` (the browser toolbar colour, which must equal `--color-bg`). Chart.js cannot read CSS, so the charts use `lib/use-resolved-theme.ts`, which follows the manual choice and the system together.

**Adding a component**

1. Use existing tokens. If a value genuinely does not exist, add a token to `tokens.css` - with a dark value, and its contrast checked with a calculator, not by eye.
2. Put the CSS in the right layer: a reusable primitive in `components.css`, page-specific styles in `pages.css`. Every rule must sit inside an `@layer` block; an unlayered rule beats the whole system regardless of specificity.
3. Name it BEM-style: `.block`, `.block__part`, `.block--variant`. Existing class names (`.button--quiet`, `.card--link`, `.chip`, `.tag`) are the public API - keep them working.
4. Run `npm run test`. `tests/structure/design-tokens.test.ts` fails on an undefined `var()`, a raw colour outside `tokens.css`, a rule outside a layer, an invisible control character, or the two dark blocks drifting apart.

**Primitives available**: buttons (`.button`, `--quiet`/`--secondary`, `--ghost`, `--danger`, `--tiny`, `--large`, `--block`, `.icon-button`), `.card` (`--link`, `--priority`, `--temp`), `.panel`, `.field` and `.input`, `.chip` and `.filters`, `.tabs`/`.tab`, `.segmented`, `.badge` (`--accent`/`--success`/`--warning`/`--danger`) and `.tag`, `.estimate-note`, `.alert` (`--soft`), `.notice` (`--success`), `.toast-region`/`.toast`, `.dialog` (`--sheet` becomes a bottom sheet on phones), `.empty`, `.skeleton` (`--text`, `--title`, `--block`), `.data-table`, `.muted`, `.visually-hidden`, `.eyebrow`, `.select` (a select with a token-coloured chevron), `.search-field`, and `.filter-panel` with `__head`, `__grid`, `__group`, `__actions`, `.date-range` and removable `.chip--removable` chips.

**Filters are plain GET forms.** `components/SegmentedField.tsx` renders a segmented radio group with no client JavaScript, so filtering works with scripts off and every filtered view is a URL. Each applied filter is a chip linking to the same view without it. Controls adapt with container queries (`.segmented`, `.filter-panel__group` are size containers), so a control follows the space it has, not the screen width - which is what lets the same theme switch stack its icons in the narrow sidebar and sit inline in the phone sheet.

**Motion rules**

- Durations come from tokens (`--duration-fast` 120ms, `--duration-base` 200ms, `--duration-slow` 320ms) with `--ease-standard`. No overshoot anywhere.
- Timers move linearly, and are driven by the existing `Date.now()` clock, never a separate CSS animation that could drift from it.
- Bands appear; they do not count up. A number ticking from 0.0 to 6.5 implies precision an estimate does not have.
- `prefers-reduced-motion`: the duration tokens collapse to 0, and `base.css` stops any animation that bypasses a token. Nothing moves for someone who asked for it not to.

**Accessibility rules**

- Text at least 4.5:1 (body text is 13:1+), control borders at least 3:1 against every surface (`--color-border-strong`; `--color-border` is decorative only).
- One focus ring everywhere (`:focus-visible`, 3px accent), never removed.
- Every interactive target is at least 44px (`--tap-min`).
- State is never carried by colour alone: the active nav item is colour plus a bar plus weight; deltas say "higher"/"lower".
- Use native elements where they exist: `<dialog>` with `showModal()` for sheets (focus trap, Escape, focus return for free), real radio inputs for the theme switch.
- Forced-colors mode keeps the borders that colour was drawing.

**Responsive rules** (`responsive-pass`; measured by the sweep, not yet on a device):

- **Tokens** (`tokens.css`): `--content-max-data` (64rem, the width of progress, weekly and mistakes), `--bottom-bar-space` (the bottom bar's height, its top border and the home-indicator inset; page padding and scroll padding use it) and `--dock-offset` (`--bottom-bar-space` plus a space step; where a sticky element sits above the bar).
- **The compact-window trigger** is `(orientation: landscape), (max-width: 30rem) and (min-aspect-ratio: 1/2)`, inside the bottom-bar layout. It lives in `app/styles/practice.css` (compact idle and recording dock with the short visible "Audio is never saved." line, the full hint kept for screen readers, and the compact practice header) and `app/styles/shell.css` (the two-column More sheet). It is an orientation and aspect-ratio trigger on purpose: the layout-pair test allows no new height clause.
- **Container queries** drive the home grid, the part list and the result criteria (`.shell` is the `page` container, `.result` another), because the sidebar takes 14.5rem and a viewport query measures space the content does not have. `.shell` and `.result` therefore apply layout containment: **never put a `position: fixed` overlay inside either**; use `<dialog>` or render outside.
- **Skip link**: `.skip-link` in `components.css`, the first element in `app/layout.tsx`, pointing at `#main-content` on `.app__content`.
- **Hover**: every `:hover` rule sits inside `@media (hover: hover)`, so a tap on a touch device leaves no stuck colour (guard E7).
- Scroll tables are labelled, focusable `.table-scroll` regions (guard E5).

**Navigation**: a sidebar when the window is at least 48rem wide **and** 38rem tall **and** 608px tall (rem and px both, because row heights are fixed px but a media query's rem follows the browser's default font size); the bottom tab bar (Home, Practise, History, Progress, More) everywhere else, landscape phones included. **The sidebar never scrolls** (`overflow: hidden`): it tightens its spacing between 38 and 44rem tall and goes compact between 44 and 48rem tall, and the height condition hands short windows to the bottom bar rather than clip sign-out. **38rem and 608px are arithmetic from the CSS (the admin sidebar is about 581px plus a 24px margin), not measured.** The bottom bar is `(max-width: 47.99rem), (max-height: 37.99rem), (max-height: 607.98px)`. Every media query that chooses between the two layouts must use the same conditions - see the comment at the top of `app/styles/shell.css`. Both live in one `<nav>` landmark; CSS shows exactly one, so the hidden one is out of the accessibility tree. Safe areas are handled with `viewport-fit=cover` and `env(safe-area-inset-*)`.

**The practice loop** (`app/styles/practice.css`, Stage 2):

- **Level meter** (`lib/use-level-meter.ts`) is a progressive enhancement beside MediaRecorder, never in front of it. Its AudioContext is created and resumed **synchronously inside the "Start recording" tap, before the first await** (iOS Safari only runs a context started in a user gesture); it is attached only **after** `recorder.start()`; the analyser is never connected to `destination`, so nothing plays; it reads loudness into the DOM per frame and stores and sends nothing; every Web Audio call is guarded, and if any fails - or the context stays suspended - the plain pulsing dot is shown instead. `tests/structure/result-labels.test.ts` pins all of this by reading the source.
- **Preparation ring** (`components/PrepRing.tsx`) is drawn from the countdown PracticeSession already keeps from `Date.now()`, never its own CSS animation, so the ring and the number cannot disagree.
- **The recording dock** is sticky above the bottom bar on phones and becomes a compact bar while recording, so the Part 2 cue card stays readable.
- **Results** (`components/ResultCard.tsx`) stays hook-free because the history pages render it on the server; evidence expands with native `<details>` (the `.disclosure` primitive). Every score - overall, each band, the pronunciation indicator - carries the full "AI estimate, not an official IELTS band" label, and Pronunciation is its own dashed box with a confidence badge and **no band bar**. The same test enforces both.
- **Two overall figures, one headline** (`ui-followup`):
  - **The headline everywhere is the core overall**: fluency, lexical and grammar, labelled "Overall (fluency, vocabulary, grammar)". This applies to the result hero, the history list, the progress chart line and 5-answer moving average, Baseline vs now, the weekly table and the retry comparison.
  - **The four-criterion overall is secondary.** It is labelled "With pronunciation indicator", set smaller, and shown only when there is a pronunciation figure.
  - **It is never charted, and never in the retry comparison.** Either would bring pronunciation back into a view that deliberately leaves it out.
  - **A null core shows nothing**: never zero, never the other number in its place.
  - `tests/structure/result-labels.test.ts` fails if either figure appears without the estimate label.
- **Error references** (`components/ErrorReference.tsx`, `lib/error-reference.ts`):
  - **What's shown:** under an API error, "Reference" plus the first 8 characters of the request id (from the body, else `x-request-id`), as a button that copies it.
  - **Where:** practice, the comparison, the model answer and saving a phrase. `app/error.tsx` uses the digest instead.
  - **Opaque ids only:** the formatter accepts nothing but a server-generated id, so no user content can appear. `SMOKE_TEST.md` explains how to find the log line from it.
- **Runtime custom properties** set from TSX or JS (`--offset`, `--level`, `--progress`, `--at`, `--fill`, `--i`) are declared with a default on the element that uses them. An inline style on that element still wins, and the design-token test can then tell a deliberate runtime value from a typo.
- **Screen readers**: one `role="status"` chip announces each stage (Ready, Recording, Uploading, Marking, Marked); the preparation countdown speaks at 60/45/30/15/5 seconds rather than every second.

**Fonts**: Source Serif 4 (titles and question text, one static 600 weight), Geist (body), Geist Mono (clocks and bands, tabular figures). Self-hosted by `next/font` at build time, so `font-src 'self'` is enough.

**Guards that run in `npm run test`**:
- `class-names.test.ts`: every `className` in TSX has a rule. Dynamic prefixes must be listed.
- `contrast.test.ts`: 88 token pairings, WCAG AA, computed from `tokens.css`.
- `form-labels.test.ts`: every control is labelled.
- `design-tokens.test.ts`
- `result-labels.test.ts`
- `responsive-css-guards.test.ts` (E1 no plain `vh` without a `dvh`/`svh` twin, E2 form control font size at least 16px, E4 the tap-target class list never below `var(--tap-min)`, E6 every sidebar/bottom-bar media query uses the canonical clause set, E7 `:hover` only inside `(hover: hover)`, E8 `.shell` padding keeps the safe-area inset) and `responsive-tsx-guards.test.ts` (E1 no plain `vh` in inline styles, E2 every text control carries `.input` or sits in a `.field`, E3 nothing blocks pinch zoom, E5 every `<table>` sits in a keyboard-reachable `.table-scroll` region). `responsive-helpers.ts` is their parser and `responsive-helpers.test.ts` tests it. The JSX scanner is a heuristic.

**Redesign stages: what has evidence** (updated 2 Dec 2026). Mark a stage done only when this list says so.

| Stage | Built | Evidence |
|---|---|---|
| 1. Foundations (tokens, primitives, shell, login, home) | Yes | Claude measured static previews from the real compiled CSS at 360/390/768/1280px in both themes, with zero horizontal overflow, plus sidebar stickiness and clipping. Lighthouse `/login` 100/100/100 mobile and desktop, no regression against `d3dd2f4`. |
| 2. Practice loop | Yes | The real `ResultCard` was rendered and screenshotted at those widths. The owner reported the full phone checklist passing in production; devices not recorded. **The level meter on a real iPhone is not confirmed by name.** |
| 3. The rest (history, progress, mistakes, vocab, weekly, error and not-found, loading states) | **Partly** | Built: the Mistakes and Vocabulary filter panels (Stage 1 follow-up), the score display on history, progress and weekly (`ui-followup`), the `app/error.tsx` reference, and on `responsive-pass` 64rem data pages, wrapping table labels, capped chart heights and labelled table regions. **Measured (2 Dec 2026, local headless sweep, fixture pages for signed-in screens):** in Chromium, no overflow, tap-target or bar-overlap failures at the matrix widths, and charts resize on rotation. **Not done:** these pages were never redesigned as a stage, and no signed-in page has been seen on a live server or a real device. |
| 4. Polish | **Partly** | Measured: contrast (test), form labels (test), `/login` Lighthouse and bundle size, and on `responsive-pass` the sweep (numbers in the Status entry: Chromium full matrix, WebKit and Firefox at five cells, 200% and 400% zoom emulated as half the CSS width, Firefox at 20px and 24px default font). The segmented-option shortfall is fixed (44px). **For a human, none run:** keyboard-only use, focus visibility, screen-reader announcements, signed-in Lighthouse, the real-device steps in `UI_CHECKLIST.md` R1 to R5 (level meter on iPhone, on-screen keyboard, rotation during a recording, notch, Safari toolbar, iPad hover, forced colours), and the width/theme matrix on signed-in pages. **Not done.** |
| 5. Responsive pass (`responsive-pass`, 2 Dec 2026) | Yes; merged (`05e2cdf`) and deployed | Claude measured it with `npm run sweep` in Chromium, WebKit and Firefox (local headless, not real devices) and added structure guards E1 to E8. 10 checks fail at 400% zoom (320x200); WebKit has 140 and Firefox 26 failures of the focus-then-hit-test check A4b. **Real devices have not been tested.** |

## Current phase

Phases 1 to 5, feature A, UI redesign Stages 1 and 2, hardening round 2 and the UI follow-up are all on `main` and deployed. Production's schema matches `main`, and the owner has run the full phone checklist against it. The UI follow-up (two overall figures, error references, orphan classes, static accessibility checks) is live: production build `b30ee63` passed the schema gate and `npm run smoke` passes 9/9. Its signed-in screens have not been looked at yet. What remains:
- `UI_CHECKLIST.md`, by hand.
- Stages 3 and 4 as far as that checklist leaves them open (see "Redesign stages").
- Features B–D.
- The stable-identity fix.
- The switch to `ALLOWED_GITHUB_IDS`.

**Verified in production (29 Nov 2026):**

- All eight migrations applied: `npm run db:check` against production shows `in sync (8/8 applied)`.
- The live build is `8e7e673` (docs-only on top of `a3c1e53`), redeployed as `dpl_85iq…` after the password rotation. Every production build since round 2 shows the schema gate checking production and passing.
- The full `SMOKE_TEST.md` checklist passed, as reported by the owner: sign-in, a recorded and marked Part 1 session, results, retry and compare, history after a reload, progress, saving a phrase, and sign-out.
- The rotated database password is in use (health reachable after the redeploy).
- `npm run smoke` passes all 9 anonymous checks: health, schema counts, route protection, the 401 JSON contract and the security headers.
- Lint, typecheck, build and 431 offline tests passed on `main` on 29 Nov. The current count on `responsive-pass` (2 Dec 2026) is 998 offline and 1118 against `dev`; see the Status section.

**Not verified in production:**

- Sign-in by `ALLOWED_GITHUB_IDS`. It is not set in Vercel yet, so production still uses the deprecated email list (and logs a warning on each sign-in). `DEPLOY.md` section 3a has the rollout.
- Which devices the checklist ran on. `SMOKE_TEST.md` asks for iPhone Safari, Android Chrome and desktop; if one was skipped, the level meter on iPhone Safari is the part most worth re-checking.

**What matters next:** run the real-device checklist, `UI_CHECKLIST.md` R1 to R5 (none run), against the production URL; run the live-run checks at the end of `DEPLOY.md` section 9; and fill in the privacy page's Gemini-terms placeholder before inviting anyone. The `ALLOWED_GITHUB_IDS` switch and the stable-identity fix below are superseded by the multi-user work, which keys accounts by provider id, so do not do them separately.

### What the 27 November outage changed

Migrations were applied to `dev`; the deployment read `production`; nothing compared them. Code and schema drifted across five migrations and the first signal was a 500 in a browser console. Three things came out of it:

- **No route awaits anything before it can handle a failure.** `/api/question` called `consumeDailyAllowance()` above its try block, so the throw escaped the handler entirely. A structural test now enforces the rule for every route, including ones not written yet.
- **A database failure is never a bare 500.** `lib/db-guard.ts` classifies it, and a missing table or column says so explicitly rather than looking like a transient fault.
- **Drift is checkable.** `npm run db:check` before every deploy, and `/api/health` returns `schema_behind` with the missing migration names instead of cheerfully saying "ok" while every route 500s.

Known limitations, recorded rather than hidden:

- `script-src 'unsafe-inline'` remains in the CSP (see `next.config.ts`).
- Audio duration is client-reported and only range-checked; the byte limit is the real server-side guard, because the server cannot measure duration without decoding.
- The notebook search uses `ILIKE '%...%'`, which no btree index can serve. Fine at this size; `pg_trgm` would be the fix if it ever is not.
- **Preview deployments have no database** (since 29 Nov 2026). `DATABASE_URL` in Vercel was narrowed to Production only, so a preview can no longer read or write real data. Previews' data pages fail, and preview sign-in never worked, because the OAuth callback is production-only. `DEPLOY.md` section 2 has the steps to give Preview the `dev` branch instead.
- The `dev` branch's expiry was removed on 29 Nov 2026; it no longer gets deleted on 2026-12-26.
- The Neon snapshot branches (`before-0002-0006`, `sqlcheck-phase4`, `before-0006`, `before-0007`) were deleted on 29 Nov at the owner's request. Only `production` and `dev` remain. The point-in-time restore window on this project is **6 hours** (`history_retention_seconds = 21600`), and `DEPLOY.md` sections 6 and 7 say the same. Take a snapshot branch before any risky production change.
- Two calibration fixtures still score above their labels; see `CALIBRATION_REVIEW.md`.
- The phone checklist was reported passed on 29 Nov; rerun `SMOKE_TEST.md` after any change to the practice loop.
- A failed API call now shows a copyable 8-character reference under the message (since `b30ee63`). It has not yet been seen on a real error in production, and finding a log line by that prefix in Vercel's search is untested.
- The segmented control (the theme switch and the part/source filters) has 36px options. That is below the project's 44px tap rule, though it meets WCAG 2.2 AA's 24px. The fix is `.segmented__option span { min-height: var(--tap-min) }`; it has not been made, because it changes the control's height and needs a look at the narrow sidebar.
- `retrySeries` in `lib/db/progress.ts` does not return `overallCore`. Nothing renders it today, only `GET /api/progress`; add it before charting retries.
- Page data queries are not wrapped in `dbCall`, so a database error in a page can log drizzle's text, which includes query parameters. Pre-existing and carried forward from the Stage 3 security review; API routes are unaffected.
- Promoting a preview deployment to production does not rebuild, so it bypasses the schema gate.
- **Responsive pass, accepted or left (2 Dec 2026):**
  - The 0.01rem gap between `47.99rem` and `48rem`: a fractional width (for example `767.9px` under zoom) matches neither navigation query. Fixing it means rewriting clause strings that existing tests read.
  - The compact dock, header and More sheet trigger on orientation and aspect ratio, not height, because the layout-pair test allows no new height clause. A narrow portrait window with browser toolbars can therefore get the compact dock.
  - Container queries on `.shell` and `.result` apply layout containment, so no fixed overlay may sit inside them.
  - Dead CSS is left in place: `.toast*`, `.tab` and `.shell--centred`.
  - `:has()` needs Firefox 121 or later.
  - Chart.js canvas text does not scale with the default font size.
  - At 844x390 with a 20px default font the question shows 62px above the dock (target 96), and some focus-under-the-bar failures remain at the large font.
  - 10 sweep checks fail at 400% zoom (320x200), where focusable table regions are taller than the visible band.
  - WebKit's programmatic `focus()` does not scroll a partly visible control or apply scroll-padding (140 sweep failures of A4b, while `scrollIntoView` passes), and Firefox has 26. Whether real Safari and Firefox keyboard focus behaves the same way needs a device: `UI_CHECKLIST.md` R4.2, R4.3, R1.3 and R1.4.
  - The sweep does not cover signed-in pages on a live server, and headless Chromium cannot set a larger default font.

**Model choice.** `GEMINI_MODEL` is `gemini-3.5-flash-lite`, chosen in phase 2 because `gemini-4-hydrogen` allows only 5 requests per minute on the free tier. `npm run calibrate` is the tool for revisiting it.

The plan's five phases are all built. Anything further is new scope: the Gemini Live API, a second user, or retrying guest mode from the backup branch.

## User identity (known weakness, not yet fixed)

**Fixed in the code on `main` (multi-user merge, PR #1).** There, accounts are keyed by provider id (`accounts`: `(provider, provider_account_id)`), `users.email` is information rather than identity, and an email change on GitHub no longer creates a new empty row (`MULTI_USER.md` sections 1 and 8). The owner confirmed on 2 Dec 2026 that the link was done (`DEPLOY.md` section 9, step 3); **it was not independently checked**, because that needs a production query. The rest of this section describes the old behaviour, kept for the record.

**Sign-in is decided by GitHub id, but the `users` row is still found by
email.** `ensureUser(email)` in `lib/db/users.ts` looks the row up by
`lower(email)`. `tests/db/identity.test.ts` pins what that means:

- The email Auth.js reports is the account's **public** profile email if one
  is set, otherwise the **primary** address. Either changing on GitHub (a new
  primary, or making an email public or private) changes it.
- On the next sign-in, `ensureUser(newEmail)` finds nothing and **creates a
  new, empty `users` row**. The history is not deleted. It stays under the old
  row's id, but nothing reads it any more: home, history and progress all show
  an empty account.
- Existing sessions are unaffected until they expire, because the JWT carries
  the old `appUserId`. The switch happens at the next sign-in.
- With `ALLOWED_GITHUB_IDS` set you are still let in, into the empty account.
  With only `ALLOWED_EMAILS`, the new address is refused outright unless it is
  listed.

**Recovery today (manual):** re-point the new address at the old row. Delete
the new empty row, then `update users set email = '<new>' where id = '<old
id>'`. Do it on production only with a snapshot first (DEPLOY.md section 7).

**Proposed fix (not implemented):** key users by the GitHub id.

1. Additive migration: `users.github_id text` (nullable), with a unique
   partial index `where github_id is not null`.
2. `ensureUser({ githubId, email })` in the `jwt` callback (where `account.
   providerAccountId` and `profile.id` are both available on sign-in):
   look up by `github_id` first; if not found, look up by email and **attach**
   the id to that row (the one-time link for existing users); if neither
   exists, insert with both.
3. On every sign-in, update `users.email` to the current address, so the
   column stays informative but stops being an identity.
4. Then `users_email_lower_idx` can stop being unique, a later and separate
   additive change.

That makes an email change a no-op for history, and it makes the allowlist and
the identity agree on what "this account" means.

## Rolled back attempts

**Guest mode — attempted and rolled back, 27 Nov 2026.**

Guest mode (public `/api/guest/*` routes, a signed guest token, a Vercel BotID check, anonymous `guest_usage` counters, privacy and terms pages, and a guest UI) was built on top of phase 5 and then reverted in full. Phases 1 to 5 are untouched.

- **The work is kept**, not lost: branch `backup/guest-attempt-20261127`, tag `guest-attempt-20261127`, both at `db189b1` in the **local** repository, which was never pushed and not rewritten. At the time, nothing was force-pushed and the rollback was a revert commit on top. On 2 Dec 2026 GitHub's history was rewritten (messages only); the same commit there is `6e38907`, if it is reachable on GitHub.
- **Why it was rolled back:** the deployed app started returning `500` on `/api/question` ("Could not reach the server. Check your connection."). The cause was **not** guest mode — the Vercel production deployment was pointed at the Neon `production` branch, which still had only migrations `0000`–`0001`, so `rate_buckets` (`0004`), `feedback.prompt_version` (`0002`) and `vocab_notebook.next_review` (`0003`) were all missing. Guest mode's own `0006` was one symptom among four, not the disease.
- **Before retrying**, note that `0002`–`0005` have since been applied to `production` (27 Nov), so the original blocker is gone. Run `npm run db:check` against production first anyway. **Guest mode's migration on the backup branch is numbered `0006_friendly_post`, which now collides with feature A's `0006_perfect_gorgon`.** Do not cherry-pick it as it stands: regenerate it with `npm run db:generate` on top of current `main` so it becomes `0007`, then apply it before deploying.

See `ROLLBACK_NOTES.md` for the full account and the retry checklist.
