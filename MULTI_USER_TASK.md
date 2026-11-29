TASK: Turn the IELTS Speaking Coach from a single-user app into an invite-only,
multi-user app. Sign-in by Google, GitHub, or email and password. Free, with a
daily limit per user. Other people's data must be private and deletable.

This replaces the guest-mode idea. Do NOT build guest mode, and do not touch the
branch backup/guest-attempt-20261127.

Read CLAUDE.md, DEPLOY.md, ROLLBACK_NOTES.md and lib/allowlist.ts first. Work on a
new branch off current main called `multi-user`. Follow CLAUDE.md's working
style: one stage at a time, stop at every "STOP", run
`npm run lint && npm run typecheck && npm run test` before calling a stage done,
and commit after each working step.

HARD LIMITS FOR THE WHOLE TASK
- Never touch the production Neon branch, Vercel production settings or
  production env vars. I do those myself.
- Never print or commit .env* or any connection string.
- Never aim database writes or tests at production. Use the `dev` branch.
- Do not add a library or an external service without asking me first.
- Do not weaken or delete an existing test to make a new one pass.
- If anything here conflicts with a Hard rule in CLAUDE.md, stop and ask.
- Keep every existing rule: no localStorage for app data, Gemini server-side only,
  audio never stored, every table has user_id and every query filters by it.

STAGE 0 - READ ONLY, then STOP
1. Map everything that assumes one user or an email identity: ensureUser(email),
   the jwt and session callbacks, decideSignIn and the allowlist, proxy.ts, the
   per-user daily and per-minute caps in lib/rate-limit.ts, the login page.
2. List every table and confirm each has user_id, and whether its foreign key to
   users cascades on delete. Account deletion depends on this.
3. Check how Auth.js v5 handles the Credentials provider alongside OAuth with JWT
   sessions (no adapter), and what it cannot do (for example, it does not do
   email verification or password reset itself).
4. Report the plan for each stage, any conflict with CLAUDE.md, and anything in
   this prompt you disagree with.

STAGE 1 - Design, written to MULTI_USER.md, then STOP for my approval
Write down the decisions below, with the alternatives you rejected:

IDENTITY
- Add an `accounts` table: (id, user_id, provider, provider_account_id, created_at),
  unique on (provider, provider_account_id). Providers: github, google, credentials.
- `users` stays the owner of all data. An email is information, not identity.
  `users.email` is no longer the lookup key for sign-in.
- NO automatic account linking by email across providers. A GitHub email can be
  unverified, so linking on it would allow account takeover. If someone signs in
  with a provider whose email already belongs to another account, refuse with a
  clear message: sign in with your original method, then link the new one in
  Settings while signed in. Linking happens only from Settings, only while signed in.
- Existing user (me): a one-off script `scripts/link-owner-account.mts`, dry run by
  default, `--apply` to write. It attaches my GitHub numeric id (passed as an
  argument, never hardcoded) to my existing users row so my history stays mine. It
  also sets my role to admin. Say how to find my id and how to verify the result.

SIGN-UP AND INVITES
- `SIGNUP_MODE` env: "closed" (default, nobody new can register), "invite", "open".
  Only "closed" and "invite" are to be implemented and tested now. "open" is
  reserved and must behave as "closed" until built.
- `invites` table: id, code_hash (store a hash, never the code), created_by,
  max_uses (default 1), used_count, expires_at, revoked_at, created_at.
  Redeeming is atomic, like the daily cap: one conditional update, so two people
  cannot use the last slot of a one-use code.
- An invite is needed once, at first sign-up, for ANY method. A returning user
  never needs one. For OAuth, carry the invite through the redirect in a signed,
  httpOnly, short-lived cookie.
- Failure messages must not reveal whether an email already has an account.

EMAIL AND PASSWORD
- Hash passwords with node:crypto scrypt (no new dependency), per-user random
  salt, constant-time compare, parameters stored with the hash so they can be
  raised later.
- Minimum length 10, no composition rules, maximum 128. Never log a password.
- Email verification is required before the account can do anything. Verification
  and password-reset tokens: random, stored hashed, single-use, expiring (verify
  24h, reset 1h).
- Login attempts rate-limited per account and per IP-hash, with the same atomic
  counter approach, and the same error whether the email or the password is wrong.
- Sending email needs a provider. Compare Resend, Postmark and plain SMTP: price at
  my scale, domain setup, the failure mode when it is down. Do not install or
  configure one until I choose.

LIMITS AND COST
- Per-user daily evaluation cap stays, but make it an env var with a default of
  10 for non-admin users. Admin keeps the current cap.
- A GLOBAL daily cap on evaluations by non-admin users, env var, default 60, so
  invited users can never use up the Gemini quota I need myself. Admin requests
  are never counted against it or blocked by it.
- A sign-up rate limit per IP-hash.
- A kill switch: SIGNUP_MODE=closed stops new accounts; a separate
  USERS_ENABLED=0 makes every non-admin request return a clear maintenance
  message without calling Gemini.
- Disabled users: `users.disabled_at`. A disabled user must be refused within one
  request of being disabled, even with a valid JWT, so check it in the session path.

PRIVACY
- Account deletion: a Settings action that hard-deletes the user's rows from every
  table. A structure test must enumerate the tables from the schema and fail if any
  table with user_id is not removed by deletion. Confirm by typing the account email.
- Data export: a Settings action that returns all of the user's own data as JSON.
- Pages: /privacy and /terms, written in plain English from what the app actually
  does. State exactly: transcripts and feedback are stored, audio is never stored,
  the audio is sent to Google's Gemini API for marking, scores are AI estimates
  that have NOT been calibrated against official IELTS examiners, and how to delete
  everything. Mark both as drafts for my review. Do not claim legal compliance.
- Logs never contain emails, transcripts, tokens or invite codes. Use a hashed id.

ADMIN
- Minimal: one page, admin role only. Create, list and revoke invites (show the code
  once, at creation); list user count and last-active date; disable or enable a
  user. No viewing of any user's transcripts or feedback, anywhere.

STAGE 2 - Schema and identity (after approval), then STOP
1. Add accounts, invites, email-verification and password-reset token tables, and
   on users add role (user/admin, default user), disabled_at, password_hash
   (nullable) and email_verified_at. Run `npm run db:generate`. The new migrations
   must be numbered 0008 and up on top of current main, purely additive. Show me
   the SQL.
2. Apply to the `dev` branch ONLY. Run `npm run db:check` against dev and show it.
3. Write the owner-link script and run it against dev with a made-up id to prove the
   dry run works.
4. Replace ensureUser(email) with identity resolution by (provider, account id).
   Keep a clear, tested path for my existing row.
5. Tests: two users cannot read, write or delete each other's data through every
   query module; an email change on GitHub does not create a new empty account; two
   providers with the same email do not merge. Extend tests/db/identity.test.ts.

STAGE 3 - Auth (after Stage 2 is approved), then STOP
1. Google and GitHub through Auth.js; email and password through Credentials.
2. Sign-up gated by SIGNUP_MODE and invites as designed. Replace decideSignIn and
   lib/allowlist.ts with a pure, unit-tested decision function covering: existing
   account, new account with a valid invite, new account without one, closed mode,
   disabled user, unverified email. It must still fail closed.
3. Verification and reset flows, with email sending behind a small interface so it
   can be tested with a fake. Use whichever provider I choose.
4. Login and sign-up pages in the existing design system (tokens only, no raw
   colours), mobile first, with clear errors. Keep the existing form-label,
   contrast and class-name tests passing.
5. proxy.ts: public routes are only /login, /signup, /verify, /reset, /privacy,
   /terms and /api/auth/*. Everything else stays private. Update the "every route
   is authenticated" structure test with an explicit allowlist of public routes.

STAGE 4 - Limits and admin, then STOP
Implement the caps, kill switches, disabled-user check and the minimal admin page
as designed, with unit tests for the cap logic including the parallel-request race
at the last slot, and db tests on dev for invites and the global cap.

STAGE 5 - Settings, privacy and onboarding
1. Settings page: linked sign-in methods, link a provider, export data, delete
   account, change password for credentials users.
2. /privacy and /terms as designed.
3. First-run notice for new users: scores are AI estimates, not calibrated against
   official examiners, and Pronunciation is only an indicator. Reuse the existing
   estimate-label rules; tests/structure/result-labels.test.ts must still pass.
4. Make sure no screen still assumes one user (home greeting, streak, copy that
   says "you" or my name).

STAGE 6 - Deploy plan, written down, NOT executed
Write the rollout into DEPLOY.md as commands and clicks for me, in this order:
1. Take a named Neon snapshot branch of production. The restore window is only 6
   hours, so this is my only safety net. Correct the "7 days" claim in sections 6
   and 7.
2. `npm run db:check` against production (expect 8/8), apply the new migrations,
   check again.
3. Run the owner-link script against production with my GitHub id, dry run first,
   then --apply. Verify I still see all my history before anything else changes.
4. Create the Google OAuth client and add the production callback URL; list the
   exact redirect URI. Add the email provider's DNS records if the provider needs
   a domain.
5. Set the new env vars in Vercel (Production only) with SIGNUP_MODE=closed, merge,
   confirm the schema gate passes in the build log, run `npm run smoke -- <url>`,
   and sign in as myself with each method.
6. Create one invite, sign up a test account, check it cannot see my data, delete it
   from Settings, and confirm every table is clean.
7. Set SIGNUP_MODE=invite only after step 6 passes.
8. Rollback: SIGNUP_MODE=closed and USERS_ENABLED=0 stops new users and non-admin
   use at once. Code can be reverted. The migrations stay, because they are
   additive.
Also list what only I can do and cannot be coded: confirm the Gemini API plan and
its data-use terms are acceptable for other people's voice recordings, set a billing
budget alert, check Vercel's plan terms for a multi-user site, and review the
privacy and terms drafts.

Finally update .env.example (names only), and CLAUDE.md's status, hard rules (add
the new tables and rules), user-identity section (mark the email weakness
resolved), current phase and test count to what is true after your changes.