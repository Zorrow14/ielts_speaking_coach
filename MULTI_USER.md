# Multi-user design

**Status: Stage 1 draft, awaiting the owner's approval (30 Nov 2026).** Nothing in this file is built yet. Where it says "will", read "will, once approved".

The goal, from `MULTI_USER_TASK.md`: an invite-only app with sign-in by Google, GitHub, or email and password. It stays free, with a daily limit per user. Each person's data is private to them and can be deleted. Guest mode is out of scope, and `backup/guest-attempt-20261127` stays untouched.

## 0. Decisions already taken (owner, after Stage 0)

| # | Question | Decision |
|---|---|---|
| 1 | May tables that have no `user_id` (counters, invites) be an explicit exception to the hard rule? | Yes, as a short list that a test enforces. See section 9. |
| 2 | What happens to `invites.created_by` when that admin's account is deleted? | `ON DELETE SET NULL`. The account that redeemed an invite is recorded as `users.invite_id`. |
| 3 | Is email unique? | Only among **verified** emails, through a partial unique index. |
| 4 | May the three tests that pin the old model be replaced? | Yes, each by an equal or stronger test, named in the commit message. See section 10. |
| 5 | What do caps count? | Left to the orchestrator. Decided in section 5. |
| 6 | Is `/api/health` public? | Yes. |
| 7 | Do OAuth users verify their email? | No. Verification applies to the email-and-password path only. |
| 8 | How does the owner recover if the owner-link goes wrong? | By manual SQL. There is no emergency allowlist. The SQL goes in `DEPLOY.md` in Stage 6. |
| 9 | Who edits the 17 route and page call sites? | auth-builder. |
| 10 | How is the first-run notice remembered? | A `users.notice_seen_at` column. |
| 11 | Which email provider? | Deferred to Stage 3. |

## 1. Identity

- **Each sign-in method is a row in `accounts`.** The key is `(provider, provider_account_id)` and it is unique. Providers are `github`, `google` and `credentials`.
  - For GitHub, `provider_account_id` is the numeric id, as Auth.js reports it in `account.providerAccountId`.
  - For Google, it is `sub`.
  - For credentials, it is our own `users.id`, which is what `authorize()` returns, so Auth.js reports it back as `providerAccountId`.
- **`users` owns all data.** `users.email` is information, not identity. Sign-in never looks a user up by email. Two narrow exceptions use email: the conflict check (section 2) and the credentials login lookup (section 3), and both consider only verified emails.
- **A user has at most one account per provider.** `unique (user_id, provider)` prevents linking two GitHub accounts to one user.
- **Emails are never used to link accounts automatically.** Auth.js with no adapter never links accounts anyway (`allowDangerousEmailAccountLinking` does nothing without one). We add no linking of our own except the Settings flow below.
- **Linking only happens from Settings, while signed in.**
  1. The server action `startLink(provider)` sets a signed, httpOnly cookie, `link_intent = {userId, provider, exp: 10 min}`, then calls `signIn(provider)`.
  2. In the `signIn` callback, if that cookie is valid and its `userId` equals the current session's user, the callback writes the `accounts` row and returns the string `"/settings?linked=<provider>"`. Returning a string redirects before Auth.js issues a new session, so the existing session is kept.
  3. If the provider account already belongs to another user, the link is refused with `/settings?link_error=elsewhere`.
  4. Without a valid intent cookie, an OAuth sign-in never links anything. This blocks the attack where someone sends a victim a link-account URL.
- **The owner's existing row is attached by a script, `scripts/link-owner-account.mts`** (owned by db-builder).
  - Arguments: `--github-id <numeric id>` is required, plus exactly one of `--user-id <uuid>` or `--email <address>`. Nothing is hard-coded.
  - It is a dry run by default. It prints:
    - the matched user id;
    - counts of sessions, answers, feedback, mistakes and vocab under that id;
    - whether an `accounts` row already exists;
    - the planned changes.
  - It refuses if zero or several users match, or if that GitHub id is already linked to a different user.
  - `--apply` inserts `accounts (github, <id>, <user>)` (doing nothing if the row already exists) and sets `role = 'admin'`. Running it twice is safe.
  - **Finding the id:** open `https://api.github.com/users/<your-login>` and read `"id"`. It is a number, not the login.
  - **Verifying:**
    - Re-run the dry run. It should report "already linked, role admin" and the same counts as before.
    - Sign in with GitHub. Home, history and progress should show your history.
- **Recovery is manual SQL** (owner's decision 8). `DEPLOY.md` will hold the exact statements:
  - insert the `accounts` row;
  - set `role = 'admin'`.

Rejected:
- **Linking by email automatically.** GitHub's email can be unverified: `@auth/core` `github.ts:170` takes the primary address from `/user/emails` without checking `verified`. Linking on it would let someone take over an account.
- **Putting `github_id` on `users`.** This was the CLAUDE.md proposal. It doesn't extend to three providers.
- **The Auth.js database adapter.** It brings in Auth.js's own tables, and its sessions would replace the JWT setup the proxy relies on.

## 2. Sign-up and invites

- **`SIGNUP_MODE`** takes `closed`, `invite` or `open`.
  - If it is missing, empty, unknown or `open`, it behaves as `closed`. `open` is reserved and does not exist yet.
  - Only `closed` and `invite` are implemented and tested.
  - The value is read on each request, so changing the env var and redeploying takes effect at once.
- **An invite is needed once, when an account is first created, by any method.** A returning account never needs one.
- **The `invites` table** has these columns:
  - `id`
  - `code_hash` (unique)
  - `created_by` (nullable, `SET NULL`)
  - `label`: an optional note of up to 60 characters, written by the admin (for example "for my classmate"), so the list can be told apart
  - `max_uses` (default 1, at least 1)
  - `used_count` (default 0, checked never to exceed `max_uses`)
  - `expires_at` (not null; the admin picks 1 to 30 days, default 7)
  - `revoked_at`
  - `created_at`
- **Invite codes.**
  - A code is 80 random bits, shown as `XXXX-XXXX-XXXX-XXXX` (Crockford base32).
  - Only its SHA-256 is stored. A code with 80 random bits can't be found by guessing at any useful rate, so a keyed hash adds nothing here, unlike for IPs.
  - The code is shown once, when it is created, and is never logged.
- **Checking and redeeming are separate steps.**
  - **Checking** (`checkInvite`) runs when the code is entered. It is read-only and rate-limited per IP.
  - **Redeeming** happens in the **same single SQL statement** that creates the user, as a chain of CTEs:

    ```sql
    with inv as (
      update invites set used_count = used_count + 1
      where id = $invite and revoked_at is null and expires_at > now()
        and used_count < max_uses
      returning id),
    u as (insert into users (...) select ..., inv.id from inv returning id)
    insert into accounts (...) select u.id, ... from u returning user_id
    ```

    It is one statement, so it is atomic on `neon-http`. Two people can't take the last slot, because the update locks the row and re-checks `used_count < max_uses`. If the accounts insert fails (for example the account already exists), the whole statement rolls back and the invite is not used up. No rows back means `invite_unavailable`.
- **OAuth sign-up.**
  1. `/signup` takes the code.
  2. The server action checks it and sets a signed, httpOnly, `Secure`, `SameSite=Lax` cookie, `invite = {inviteId, exp: 15 min}`. The cookie holds the id, never the code. It must be `Lax`, because Google and GitHub return with a cross-site GET.
  3. The visitor picks Google or GitHub.
  4. When the `signIn` callback sees a new identity, it reads the cookie (through `next/headers`) and runs the CTE.
  5. Stage 3 must test, on `dev`, that clearing the cookie from inside the callback survives Auth.js's own response cookies. The design doesn't depend on it, because redemption is atomic.
- **Email conflicts when creating an account.** A conflict means the new account's email equals a **verified** email that already belongs to a user.
  - If the provider vouches for the email (Google with `email_verified === true`), refuse with `email_in_use`: "This email already has an account. Sign in with the method you used before, then add Google in Settings." Only the mailbox's owner can reach this message, so it reveals nothing to anyone else.
  - If the provider doesn't vouch for it (GitHub), refuse with the generic `signup_refused`: "We couldn't create an account with this sign-in. If you already have an account, use the method you signed up with."
  - Credentials never shows a conflict at all (section 3).
- **What is never shown:** whether an email exists, whether an invite exists but has expired or been revoked (all of them are `invite_invalid`), or which check failed, beyond the codes listed in section 11.

Rejected:
- **Redeeming the invite when the code is entered.** If sign-up then failed, the code would be used up for nothing.
- **Carrying the raw code in the cookie or a query string.** It would end up in logs and browser history.
- **A separate `invite_redemptions` table.** `users.invite_id` records the same fact, and deleting the user removes it.

## 3. Email and password

- **Accounts with a password are created only after the email is verified.** This means an unverified account can't exist, and someone can't claim another person's email by signing up with it and never verifying.
  1. `/signup`, email path: the visitor enters an email and the invite code. The screen **always** shows "Check your inbox", whatever happens.
  2. Behind that screen:
     - If the email already belongs to a verified user, we send "You already have an account; sign in or reset your password", and no token.
     - Otherwise we create a `signup_tokens` row: `token_hash` (unique), `email`, `invite_id`, `expires_at` 24 hours ahead. Then we send the link.
  3. The link is `/verify#t=<token>`. Browsers never send the part after `#` to the server, so the token never appears in Vercel's request logs. A tiny client component moves it into a hidden field, and the form is submitted by POST. This step needs JavaScript, which is accepted.
  4. On `/verify` the person **sets their password**. One server action then:
     - deletes the token (`delete ... where token_hash = $1 and expires_at > now() returning email, invite_id`), which is what makes it single-use;
     - hashes the password;
     - runs the invite CTE to create `users` (with `email_verified_at = now()` and `password_hash`) and `accounts (credentials, users.id)`.
  5. Then it signs the person in.
- **This changes the prompt's design (needs approval).** The prompt has an `email_verification_tokens` table pointing at an unverified user. That is replaced by `signup_tokens`, which exist before the user does. The prompt's design would let anyone who knew your email create a pending account with *their* password. If you then clicked the verification link sent to you, you would activate a password they know.
- **Password reset.**
  - `/reset` takes an email and always shows "Check your inbox". A token is created and sent only if a credentials user with that verified email exists. Nothing is sent for an unknown email.
  - `password_reset_tokens` holds `user_id` (`CASCADE`), `token_hash` (unique), `expires_at` (1 hour) and `created_at`. Issuing a new token deletes that user's older ones.
  - The link is `/reset#t=<token>`, then a form POST. The new password is set by `delete ... returning user_id`, which bumps `users.session_version` and so signs out every other session.
- **Password hashing** uses `node:crypto` scrypt, the async version (never `scryptSync` while handling a request).
  - Each user gets a random 16-byte salt and a 64-byte key.
  - The starting parameters are `N = 2^17`, `r = 8`, `p = 1`, with `maxmem = 256 MiB`, which is the OWASP minimum. Stage 3 measures the time on Vercel and may lower it to `2^16`, never below.
  - Comparison is constant-time, with `timingSafeEqual`.
  - The stored format, `scrypt$<logN>$<r>$<p>$<salt b64>$<hash b64>`, keeps the parameters with the hash. Raising them later means re-hashing at the next successful login.
- **Password rules.**
  - The password is NFKC-normalised. Its length is counted in characters (code points): at least 10, at most 128.
  - There are no composition rules.
  - A password is never logged, and never put in an error, a response or a URL.
- **Login.**
  - `authorize()` looks up `users` by `lower(email)`, keeping only rows where `email_verified_at is not null and password_hash is not null`. The partial unique index means there is at most one.
  - If no row matches, it still verifies against a fixed dummy hash, so the response takes the same time.
  - Every failure throws the same `CredentialsSignin` with code `credentials`. The page shows "Email or password is incorrect."
  - A disabled account gives `disabled` **only after the correct password**.
- **Login limits are counted inside `authorize()`.** `/api/auth/callback/credentials` can be reached directly, so a limit placed in the server action alone could be bypassed.
  - Each attempt uses one slot:
    - per email hash: 10 an hour;
    - per IP hash: 30 an hour.
  - A refusal looks exactly like a wrong password.
  - If no client IP can be found, only the per-account limit applies. That is a deliberate choice to fail open for IP.
- **Sending email** goes through `interface EmailSender { send(msg: { to: string; subject: string; text: string }): Promise<void> }`.
  - Tests use an in-memory fake.
  - Until you choose a provider, production gets a sender that refuses to send. Sign-up and reset still show "Check your inbox". The failure is logged as `email_unavailable`, with no address or token.
  - There is no "dev sender" that prints tokens.
  - **The provider comparison (Resend, Postmark, SMTP) is deferred to Stage 3, at the owner's request.** Nothing gets installed until you choose.

Rejected:
- **An unverified `users` row plus a verification token** (the prompt's version). It allows the takeover described above.
- **bcrypt or argon2.** Both need a new dependency. scrypt is built into Node.
- **A different error for "unknown email".** It would reveal which emails have accounts.

## 4. Sessions, disabled users, kill switch

- **The session stays a JWT.** The token carries `appUserId` and `sv` (the user's `session_version` at sign-in). Lifetime stays at 30 days. Long sessions are safe because of the check below.
- **The `jwt` callback checks the database on every `auth()` call.** On calls that aren't a sign-in, it runs `loadSessionUser(appUserId)`, which returns `{role, disabledAt, sessionVersion}`.
  - If the row is missing, `disabled_at` is set, or `sv` is out of date, it returns `null`. Auth.js then clears the cookie, so the user is signed out **within one request**.
  - If the database fails, it sets `token.dbUnavailable = true` and keeps the cookie. `requireUser()` then returns the usual classified 503. A brief outage must not sign everyone out, but nobody gets served either.
  - The role comes from that same read, so promoting or demoting someone takes effect at once.
  - The cost is one indexed primary-key read per request.
- **`proxy.ts` stays a coarse gate.** It runs on the edge-safe config with no database, so it can only ask whether someone is signed in. The authority is `auth()` running in Node, inside every page and route.
- **`USERS_ENABLED=0`** makes `requireUser()` refuse every non-admin with a 503 and the message "The app is paused for maintenance. Your data is safe." This happens before any cap or Gemini call. Pages show the same notice. Admins are unaffected.
- **Disabling** sets `users.disabled_at`.
  - An admin can't disable themselves.
  - A disabled user who signs in sees "This account is disabled."

Rejected:
- **Checking in `proxy.ts`.** It runs at the edge and has no database.
- **Database sessions.** They need the adapter.
- **Signing everyone out when the database is down.** It turns a short blip into everyone having to sign in again.

## 5. Limits and cost

Every Gemini call (question, evaluation, model answer) uses a request against the provider's daily quota, so the shared limit counts **requests**. The limit people see, and the expensive call, is the **evaluation** (audio in), so the per-person limit counts evaluations. Decided by the orchestrator (owner's decision 5).

| Limit | Applies to | Counts | Env var | Default |
|---|---|---|---|---|
| Per-user daily requests | everyone, admin included | every Gemini request | `DAILY_REQUEST_CAP` (exists) | 40 (unchanged; this is "admin keeps the current cap") |
| Per-user burst | everyone | every Gemini request, per clock minute | `BURST_REQUEST_CAP` (exists) | 6 (unchanged) |
| Per-user daily evaluations | non-admin | `/api/evaluate` only | `USER_DAILY_EVAL_CAP` | 10 |
| Global daily | non-admin, all users together | every Gemini request | `GLOBAL_DAILY_REQUEST_CAP` | 150 (about 60 marked answers plus their questions) |
| Login, per email hash | anyone | each credentials attempt | none (constant) | 10 an hour |
| Login, per IP hash | anyone | each credentials attempt | none | 30 an hour |
| Sign-up, per IP hash | anyone | each invite check and each sign-up submission | none | 10 a day |
| Email sends, per address hash | anyone | sign-up and reset emails | none | 3 an hour |

- **Admin requests are never counted against the global cap or blocked by it.** Admins also have no evaluation cap.
- **Set `GLOBAL_DAILY_REQUEST_CAP` below the model's free-tier requests per day, minus your own 40.** Only you can check that number.
- **Order and atomicity.**
  - Each counter is a single `insert ... on conflict do update ... where used < cap` statement, as today.
  - `consumeDailyAllowance(userId, route, { role })` takes them in this order: per-user day, per-user evaluations (non-admin, evaluate only), burst, global (non-admin).
  - A refusal refunds the earlier units, extending the existing burst refund.
  - `role` is optional and defaults to `'user'` (the strictest), so the existing cap-race tests compile and keep passing unchanged.
  - `CapResult.limit` gains `"evaluations"` and `"global"`.
- **Messages.**
  - Evaluation limit: "You've used today's 10 marked answers. The limit resets at midnight UTC."
  - Global limit: "Today's shared limit has been reached. Please try again tomorrow." Neither message mentions other users.
- **Where the counters live.** The per-user evaluation counter is a new `rate_window` value, `day_evaluate`, in `rate_buckets` (user-owned, so it cascades). Everything not owned by a user goes in one new table, `limit_buckets (scope text, key_hash text, window_start timestamptz, used int, PK (scope, key_hash, window_start))`:
  - `scope` is one of `global_requests`, `login_account`, `login_ip`, `signup_ip` and `email_send`;
  - `key_hash` is `'all'` for the global counter;
  - the window length follows from the scope, in code.
- **Hashing.** `key_hash` is `HMAC-SHA256(key, value)` with a key derived from `AUTH_SECRET` by HKDF, using the label `"limit-key-v1"`, so no new secret is needed.
  - A plain SHA-256 of an IPv4 address can be reversed by trying all 4 billion of them.
  - Emails are lower-cased first.
  - A raw IP or email is never stored or logged.
- **Client IP** is the first entry of `x-forwarded-for`, which Vercel sets, falling back to `x-real-ip`. Stage 3 confirms this on the deployment.

Rejected:
- **Counting only evaluations for the global cap.** Question generation uses quota too, so invited users could still drain the quota.
- **Counting every request for the per-user 10.** A Part 1 session is about 8 requests, so 10 of them would be about one session a day.
- **A sentinel "system" user** to keep a `user_id` on the global counter.
- **Summing `rate_buckets` across users.** That is read-then-write, which is not atomic.

## 6. Privacy

- **Account deletion** is a Settings action, `deleteAccount`.
  - It runs `delete from users where id = $1`. Every table with `user_id` cascades (section 8).
  - Invites the user created keep their row with `created_by` set to null. Their `signup_tokens` don't exist any more, because tokens are deleted when used.
  - To confirm, you type the account email, compared case-insensitively.
  - Deleting signs you out (on the next request the row is gone).
  - **The last admin can't delete themselves from Settings.** The account would be gone with no way back except SQL.
  - **A structure test enumerates the tables from the schema itself** (drizzle `getTableConfig` over every `PgTable` export, not a list written by hand). It fails if a table:
    - has `user_id` without a cascading FK to `users.id`; or
    - has no `user_id` and isn't on the section 9 exception list.
  - A database test on `dev` adds a row to every user table, deletes the user, and expects zero rows left everywhere.
- **Data export** is `GET /api/account/export`, authenticated, returning JSON as a download.
  - It includes: profile (email, created, role, sign-in providers with dates), sessions, answers, feedback, mistakes, vocab and `api_requests`.
  - It leaves out: `password_hash`, token hashes, `rate_buckets` and `limit_buckets`.
  - A structure test checks that every table with `user_id` is either exported or on an explicit "not exported" list with a reason.
- **Logs.**
  - **They never contain:** emails, passwords, tokens, invite codes, raw IPs, transcripts, prompts or audio.
  - The forbidden-word checks in `tests/structure/security.test.ts` are extended to the new auth modules.
  - `lib/log.ts` keeps logging `users.id`. **This changes the prompt (needs approval):** the prompt asks for "a hashed id". A `users.id` is a random UUID with nothing personal in it, and it is what lets you find the matching database row when debugging. A keyed hash of it would hide nothing extra from someone who can already see the database.
- **`/privacy` and `/terms`** are plain-English drafts, each marked "Draft for review" at the top. They state:
  - transcripts and feedback are stored, and audio never is;
  - audio is sent to Google's Gemini API for marking;
  - scores are AI estimates, **not calibrated against official IELTS examiners**;
  - Pronunciation is only an indicator;
  - an admin can see your email, sign-in methods and dates, but never your answers or feedback;
  - how to export and delete your data.

  They make no claim of legal compliance.

## 7. Admin

- **`users.role`** is an enum, `user` or `admin`, defaulting to `user`. The owner-link script makes the owner `admin`. There is no UI to promote someone.
- **`/admin` is one page.** A `requireAdmin()` check runs on the page itself and in every admin action. The Nav entry is cosmetic.
- **Invites:**
  - create, choosing the maximum uses, the expiry in days, and a label. The code is shown once.
  - list: label, created date, uses/max, expiry, and a status (active, expired, used up, revoked).
  - revoke.
- **Users:**
  - the total count;
  - a list with email, role, created date, last active date (the most recent `sessions.started_at` or `api_requests.created_at`, computed in SQL with no new column), providers, and disabled status;
  - disable and enable, but never yourself.
- **Never shown, anywhere:** another user's transcripts, feedback, mistakes or vocab. A structure test checks that `lib/db/admin.ts` doesn't import `answers`, `feedback`, `mistakes` or `vocabNotebook`.

## 8. Schema changes: migration `0008` (Stage 2, `dev` only)

There is one migration, generated with `npm run db:generate` on top of `0007_overall_core`. It is additive and safe on populated tables (production has one user).

| Change | Detail |
|---|---|
| `users` + `role user_role not null default 'user'` | new enum `user_role` |
| `users` + `disabled_at timestamptz` | nullable |
| `users` + `password_hash text` | nullable |
| `users` + `email_verified_at timestamptz` | nullable. Set by credentials sign-up, or by Google with `email_verified`. Never set by GitHub. |
| `users` + `session_version integer not null default 0` | |
| `users` + `notice_seen_at timestamptz` | nullable. The first-run notice. |
| `users` + `invite_id uuid` | nullable FK to `invites.id`, `SET NULL` |
| new `accounts` | `id`, `user_id` (FK, CASCADE), `provider auth_provider`, `provider_account_id`, `created_at`. Unique `(provider, provider_account_id)` and unique `(user_id, provider)`. |
| new `invites` | as in section 2. `created_by` is FK, SET NULL. Checks on `max_uses >= 1` and `used_count <= max_uses`. |
| new `signup_tokens` | `id`, `token_hash` (unique), `email`, `invite_id` (FK, CASCADE), `expires_at`, `created_at`. Index on `expires_at` for pruning. |
| new `password_reset_tokens` | `id`, `user_id` (FK, CASCADE), `token_hash` (unique), `expires_at`, `created_at` |
| new `limit_buckets` | as in section 5. Index on `window_start`. |
| `rate_window` + value `day_evaluate` | `ALTER TYPE ... ADD VALUE`, additive. Not used inside the migration itself. |
| index swap on `users.email` | Create `users_verified_email_idx` UNIQUE on `lower(email) WHERE email_verified_at IS NOT NULL`, and a non-unique `users_email_lower_lookup_idx` on `lower(email)`. Then drop `users_email_lower_idx`. This drops an index rather than adding one, but it is safe: production's single row has a null `email_verified_at`. |

- **`users.email` stays NOT NULL.** Credentials needs it, Google always sends one, and GitHub falls back to the primary address. An OAuth sign-up that has no email is refused with `no_email`.
- **`ensureUser` stays in Stage 2,** so the app keeps working. Stage 3 moves `auth.ts` and the 17 call sites to the new functions, then deletes it.
- **The existing database tests** insert users with only `email`. They keep working, because every new column is nullable or has a default.

## 9. Hard-rule exceptions (to add to CLAUDE.md and the project-rules skill after approval)

New rule text: "Every table that holds a user's data has `user_id` with `ON DELETE CASCADE`, and every query on it filters by `user_id`. The only tables without `user_id` are listed here, each with its reason. A structure test fails on any other."

| Table | Why there is no `user_id` | What protects it |
|---|---|---|
| `invites` | It belongs to the system. `created_by` records who made it and survives that admin's deletion as null. | Read and written only through `requireAdmin()` actions. Redemption works by id inside the CTE. |
| `signup_tokens` | The user doesn't exist yet. | Deleted when used. Expired rows are pruned. It holds the email only until verification. |
| `limit_buckets` | Global and pre-sign-in counters. | It holds only keyed hashes and counts, and nothing personal. |

`lib/db/identity.ts`, `invites.ts` and `admin.ts` are not user-scoped in the "every export takes `userId`" sense. They get their own targeted structure tests instead of exemptions in the three existing `DATA_FILES`.

## 10. Tests

These three are replaced, with the owner's approval (decision 4). Each replacement is named in its commit message.

| Existing test | Replaced by |
|---|---|
| `tests/db/identity.test.ts:39-58` "a changed email gets a NEW, EMPTY row" (pins the weakness) | "an email change on GitHub resolves to the same user", plus "two providers with the same email never merge". The first test in the file (same email, any case, gives the same row) is kept while `ensureUser` exists. |
| `tests/unit/allowlist.test.ts` | `tests/unit/decide-sign-in.test.ts`. It keeps every fail-closed case, and adds: existing account, new account with a valid invite, new account without one, closed mode, `open` treated as closed, missing mode, disabled user, unverified credentials email, email conflict (verified and unverified provider), and no email. |
| `tests/structure/security.test.ts:283-291` (auth.ts calls `decideSignIn` from `lib/allowlist`) | "auth.ts routes the sign-in decision through `lib/auth/decide-sign-in` and returns its verdict". |

New tests, by stage:
- **Stage 2:**
  - two-user isolation for every query module;
  - identity resolution;
  - the invite race at the last slot;
  - a failed account insert does not use up the invite;
  - token single-use.
- **Stage 3:**
  - the explicit public-route allowlist for pages, routes and server actions. The blanket skip of `app/api/auth/**` is narrowed to the Auth.js handler file;
  - password hashing round-trip and parameter parsing;
  - the dummy-hash path;
  - the extended log-word bans.
- **Stage 4:**
  - cap order and refunds;
  - admin bypasses the global cap;
  - parallel requests at the last global slot;
  - disabled within one request;
  - `USERS_ENABLED`.
- **Stage 5:**
  - deletion coverage (schema-enumerated, plus the `dev` row-count test);
  - export coverage;
  - the first-run notice wording.

## 11. Interfaces (the contract for parallel work)

**db-builder, `lib/db/`.** Every function goes through `dbCall()` at its call site, as today.

```ts
// identity.ts
type SessionUser = { role: "user" | "admin"; disabledAt: Date | null; sessionVersion: number };
resolveAccount(provider: Provider, providerAccountId: string):
  Promise<({ userId: string } & SessionUser) | null>;
loadSessionUser(userId: string): Promise<(SessionUser & { email: string }) | null>;
findVerifiedEmailOwner(email: string): Promise<string | null>;             // conflict check only
findCredentialsUser(email: string):
  Promise<{ userId: string; passwordHash: string; disabledAt: Date | null } | null>;
createUserWithAccount(input: {
  provider: Provider; providerAccountId: string | "self"; // "self" = use the new users.id (credentials)
  email: string; emailVerified: boolean; inviteId: string | null; passwordHash: string | null;
}): Promise<{ userId: string } | { error: "invite_unavailable" | "account_exists" }>;
linkAccount(userId: string, provider: Provider, providerAccountId: string):
  Promise<"linked" | "already_linked" | "linked_elsewhere" | "provider_taken">;
listAccounts(userId: string): Promise<Array<{ provider: Provider; createdAt: Date }>>;
setPassword(userId: string, passwordHash: string): Promise<void>; // bumps session_version
markNoticeSeen(userId: string): Promise<void>;

// invites.ts
createInvite(adminId: string, i: { codeHash: string; maxUses: number; expiresAt: Date; label: string | null }): Promise<{ id: string }>;
checkInvite(codeHash: string): Promise<{ inviteId: string } | null>;   // valid now; does not redeem
listInvites(): Promise<InviteRow[]>;
revokeInvite(inviteId: string): Promise<boolean>;

// tokens.ts
createSignupToken(t: { tokenHash: string; email: string; inviteId: string | null; expiresAt: Date }): Promise<void>;
consumeSignupToken(tokenHash: string): Promise<{ email: string; inviteId: string | null } | null>;
createResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
consumeResetToken(tokenHash: string): Promise<{ userId: string } | null>;

// lib/rate-limit.ts
consumeDailyAllowance(userId: string, route: QuotaRoute, opts?: { role?: "user" | "admin" }): Promise<CapResult>;
consumeLimit(scope: LimitScope, keyHash: string, cap: number): Promise<boolean>;

// admin.ts
countUsers(): Promise<number>;
listUsersForAdmin(): Promise<AdminUserRow[]>; // email, role, created, lastActive, providers, disabledAt
setUserDisabled(targetUserId: string, disabled: boolean): Promise<boolean>;

// account.ts
deleteAccount(userId: string): Promise<void>;
exportAccount(userId: string): Promise<AccountExport>;
```

**auth-builder, `lib/auth/`:**

```ts
type CurrentUser = { id: string; role: "user" | "admin"; email: string };
requireUser(log: RequestLog): Promise<{ ok: true; user: CurrentUser } | { ok: false; response: Response }>; // routes
requirePageUser(): Promise<CurrentUser>;   // pages: redirect("/login") or render maintenance
requireAdmin(...): same shapes, role === "admin"
decideSignIn(input: SignInInput): SignInDecision;      // pure, fails closed
signupMode(): "closed" | "invite";
hashPassword(pw: string): Promise<string>; verifyPassword(pw: string, stored: string): Promise<boolean>;
keyHash(scope: string, value: string): string;         // HMAC, HKDF(AUTH_SECRET)
seal/open helpers for the invite and link_intent cookies
interface EmailSender { send(m: { to: string; subject: string; text: string }): Promise<void> }
clientIp(headers: Headers): string | null;
```

**Error codes** shown on `/login?error=` and `/signup?error=`, with their text in `lib/auth/messages.ts`, shared by both sides:

- `credentials`
- `disabled`
- `invite_required`
- `invite_invalid`
- `signup_closed`
- `email_in_use`
- `signup_refused`
- `no_email`
- `rate_limited`, used only where it reveals nothing; login uses `credentials` instead
- `maintenance`

**Routes and pages:**

| Path | Public | Logic owner | Markup owner |
|---|---|---|---|
| `/login`, `/signup`, `/verify`, `/reset` | yes. `/login` and `/signup` redirect a signed-in visitor to `/`. | auth-builder (`actions.ts` in each folder) | ui-builder |
| `/privacy`, `/terms` | yes. They show the nav only to a signed-in visitor. | none | ui-builder |
| `/api/auth/[...nextauth]` | yes (Auth.js) | auth-builder | none |
| `/api/health` | yes | unchanged | none |
| `/settings` | no | auth-builder (`app/settings/actions.ts`: link, change password, delete, notice) | ui-builder |
| `/admin` | no, admin only | auth-builder (`app/admin/actions.ts`) | ui-builder |
| `/api/account/export` | no | auth-builder | none |
| every other path | no | unchanged | unchanged |

**Nav:** `app/layout.tsx` reads the session (auth-builder) and passes `isAdmin` and `signedIn` to `<Nav>` (ui-builder).

## 12. Env vars (names only; values are set by the owner)

| Name | Stage | Notes |
|---|---|---|
| `SIGNUP_MODE` | 3 | `closed` (default) or `invite`. `open` behaves as `closed`. |
| `USERS_ENABLED` | 4 | `0` puts the app in maintenance for non-admins. Unset or `1` means on. |
| `USER_DAILY_EVAL_CAP` | 4 | default 10 |
| `GLOBAL_DAILY_REQUEST_CAP` | 4 | default 150 |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | 3 | Google OAuth client |
| `APP_BASE_URL` | 3 | absolute base for links in emails |
| email provider key(s) | 3 | named once you choose |
| `ALLOWED_GITHUB_IDS`, `ALLOWED_EMAILS` | 3 | **retired**. Ignored once Stage 3 merges, then removed from Vercel and `.env.example`. |

## 13. Ownership changes from `.claude/agents/`

auth-builder also takes the following, by owner's decision 9:
- the user-resolution lines in the 17 route and page call sites;
- the session read in `app/layout.tsx`;
- `actions.ts` files under `app/settings/` and `app/admin/`;
- `app/api/account/`.

ui-builder keeps all markup and styles in those folders.

## 14. Deploy ordering that must not be skipped (expanded in Stage 6)

The owner-link script must be run and verified against production **before** the Stage 3 code is merged. Otherwise your next sign-in is a "new account in closed mode" and is refused. Recovery would then be the SQL in `DEPLOY.md`. The order is: snapshot, migrate, link and verify, set env vars, merge.

## 15. Not in scope (recorded)

- `SIGNUP_MODE=open`.
- Unlinking a sign-in method.
- Adding a password to an OAuth-only account.
- Changing your email.
- A per-user time zone. `APP_TIME_ZONE` stays Kuala Lumpur for everyone, which drives "today" and the streak.
- Guest mode.
