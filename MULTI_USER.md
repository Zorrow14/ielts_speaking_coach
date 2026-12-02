# Multi-user design

**Status: design approved by the owner on 30 Nov 2026 (items A–F approved). Stages 2 to 6 were built on branch `multi-user`, which is now merged to `main` (PR #1, `e636678`); Stage 6 is the rollout plan in `DEPLOY.md` section 9. Migration `0008_public_firedrake` is applied to the Neon `dev` branch and to production: production was reported at 9 of 9 migrations (smoke test and the Vercel build log, 2 Dec 2026), and production deployment `dpl_Ds6g8fa91bu6zRNBiKacy3KDRPaW` serves `18e6a06` on `main`. Owner-confirmed on 2 Dec 2026: the manual steps of `DEPLOY.md` section 9 were done. Checked independently: the Vercel Production environment variable names (no values read) include the cap, sign-up, email, Google, GitHub and auth variables, and `ALLOWED_GITHUB_IDS` and `ALLOWED_EMAILS` are gone. The owner-account link was not independently checked (it needs a production query) and rests on the owner's confirmation.** Commit IDs were rewritten on 2 Dec 2026 (messages only); the old-to-new map is in `ROLLBACK_NOTES.md`. The owner asked for Stages 4 to 6 to run without stopping for approval, and will do the manual production steps afterwards. Gate on `23140d8`, run by the orchestrator on 30 Nov 2026: lint, typecheck and `npm run build` clean; 858/858 offline tests (`DATABASE_URL` empty); 962/962 against `dev`, 0 failed. No migration was added after `0008`. Security reviews: Stage 3 and Stage 4 each found no blockers and no highs, and their mediums and lows are fixed (Stage 4 carried lows are done in Stage 5). The Stage 5 review found no blockers and no highs and four mediums (export size, export unlimited, privacy draft silent on Gemini terms, the `DEPLOY.md` step 8 rollback contradiction), plus lows; all are fixed. A re-review of the Stage 5 fixes found no blockers, highs or mediums; five of its six lows (sidebar bands at a 14px default font, a download link during maintenance, cross-site export requests refused, privacy additions, export allow-list for the profile and accounts) were fixed in a last round, and the sixth (the whole export is still read in one Neon HTTP batch, so a very large account would hit Neon's response limit as a classified 503) is recorded. **Not verified: no signed-in page (Settings, admin, home with the notice, practice) has been rendered at any width or theme; the sidebar height threshold is arithmetic, not measured; the OAuth link round trip, the export download in a browser, delete then sign-out, change password end to end, the first real Gmail send, and the caps through the real routes have not been run live; plus the Stage 3 list in section 11b.** Two security reviews of the design are incorporated:
- revision 2 addressed the first review's 1 blocker and 3 high findings;
- revision 3 addresses the second review's 1 blocker (a session revived through Auth.js's public update trigger) and its medium and low findings.

The goal, from `MULTI_USER_TASK.md`: an invite-only app with sign-in by Google, GitHub, or email and password. It stays free, with a daily limit per user. Each person's data is private to them and can be deleted. Guest mode is out of scope, and `backup/guest-attempt-20261127` stays untouched.

## Changes from the brief that need your explicit approval

These are the places where the design does something other than what `MULTI_USER_TASK.md` says, with the reason for each.

| # | Brief says | Design does | Why |
|---|---|---|---|
| A | Email-verification tokens for a newly created user | **Accounts are created only after the email is verified**, from `signup_tokens`, which exist before the user does. The password is set on the verify page. | Under the brief's design, anyone who knows your email could create a pending account with *their* password. If you then clicked the verification link sent to you, you would activate a password they know. See section 3. |
| B | A global cap on non-admin *evaluations*, default 60 | **Two** global non-admin caps: evaluations (`GLOBAL_DAILY_EVAL_CAP`, default 60, as in the brief) **and** all Gemini requests (`GLOBAL_DAILY_REQUEST_CAP`, default 150). The per-user limit of 10 counts evaluations only. | Strictly stronger than the brief. Generating questions uses the provider's quota too, so counting evaluations alone would let invited users drain it anyway. See section 5. |
| C | Logs use "a hashed id" | Logs keep `users.id`. | It is a random UUID with nothing personal in it, and it is what lets you find the matching database row when debugging. A keyed hash of it would hide nothing from someone who can already see the database. |
| D | Migrations purely additive | `0008` is additive **except for one index swap**. It drops the unique `users_email_lower_idx` and adds a unique index on verified emails only. | Without it, an unverified GitHub email or an abandoned sign-up could claim your address and block you (your decision 3). It is safe: production's only row has a null `email_verified_at`. |
| E | Rollback: "Code can be reverted. The migrations stay." | **After Stage 3 merges, the rollback is the kill switches** (`SIGNUP_MODE=closed`, `USERS_ENABLED=0`), **never a code revert to pre-Stage-3 `main`**. | Once duplicate emails are allowed, the old `ensureUser` (a `limit 1` by email with no `ORDER BY`) could attach your sign-in to someone else's row. If code must go back, revert only to a commit after Stage 3. The kill switches don't cover a bug in the admin or identity code itself; that needs a fix forward or a revert within the post-Stage-3 history. |
| F | Refuse any provider whose email already belongs to another account | Refuse only when the provider **vouches** for the email (Google with `email_verified`). An unverified GitHub email is never compared. | An email the provider doesn't vouch for proves nothing, so a duplicate unverified row is harmless. Comparing it would reveal, to anyone holding an invite, which emails have accounts. |

## 0. Decisions already taken (owner, after Stage 0)

| # | Question | Decision |
|---|---|---|
| 1 | May tables that have no `user_id` (counters, invites) be an explicit exception to the hard rule? | Yes, as a short list that a test enforces. See section 9. |
| 2 | What happens to `invites.created_by` when that admin's account is deleted? | `ON DELETE SET NULL`. The account that redeemed an invite is recorded as `users.invite_id`. |
| 3 | Is email unique? | Only among **verified** emails, through a partial unique index. |
| 4 | May the three tests that pin the old model be replaced? | Yes, each by an equal or stronger test, named in the commit message. See section 10. |
| 5 | What do caps count? | Left to the orchestrator. Decided in section 5; approval item B. |
| 6 | Is `/api/health` public? | Yes. |
| 7 | Do OAuth users verify their email? | No. Verification applies to the email-and-password path only. |
| 8 | How does the owner recover if the owner-link goes wrong? | By manual SQL. There is no emergency allowlist. The SQL goes in `DEPLOY.md` in Stage 6. |
| 9 | Who edits the 17 route and page call sites? | auth-builder. |
| 10 | How is the first-run notice remembered? | A `users.notice_seen_at` column. |
| 11 | Which email provider? | **Decided in Stage 3: Gmail SMTP, through a small built-in sender on `node:tls` (`lib/auth/smtp.ts`), no library.** nodemailer was rejected because the versions compatible with Auth.js's peer range carry high-severity advisories. Enabled by `GMAIL_USER` and `GMAIL_APP_PASSWORD` (an app password, which needs 2-Step Verification); with either missing the sender refuses and email is "unavailable". Implicit TLS on port 465, AUTH PLAIN, one plain-text message to one recipient, certificate always verified. |

## 1. Identity

- **Each sign-in method is a row in `accounts`.** The key is `(provider, provider_account_id)` and it is unique. Providers are `github`, `google` and `credentials`.
  - For GitHub, `provider_account_id` is the numeric id, as Auth.js reports it in `account.providerAccountId`.
  - For Google, it is `sub`.
  - For credentials, it is our own `users.id`, which is what `authorize()` returns, so Auth.js reports it back as `providerAccountId`.
- **`users` owns all data.** `users.email` is information, not identity. Sign-in never looks a user up by email. Two narrow exceptions use email: the conflict check (section 2) and the credentials login lookup (section 3), and both consider only verified emails.
- **A user has at most one account per provider.** `unique (user_id, provider)` prevents linking two GitHub accounts to one user.
- **Emails are never used to link accounts automatically.** Auth.js with no adapter never links accounts anyway (`allowDangerousEmailAccountLinking` does nothing without one). We add no linking of our own except the Settings flow below.
- **Linking only happens from Settings, while signed in.**
  1. The server action `startLink(provider)` sets a sealed cookie, `link_intent = {purpose: "link", userId, provider, exp: 10 min}`, then calls `signIn(provider)`.
  2. The `signIn` callback calls `auth()` itself to read the current session. If the cookie opens, its purpose is `link`, its `userId` equals the session's user, and the session is in state `ok`, the callback writes the `accounts` row and returns `"/settings?linked=<provider>"`. Returning a string redirects before Auth.js issues a new session, so the existing session is kept.
  3. If the provider account already belongs to another user, the link is refused with `/settings?link_error=elsewhere`.
  4. Without a valid intent cookie, an OAuth sign-in never links anything. Together with OAuth's own state and PKCE checks, this blocks the attack where someone sends a victim a link-account URL.
- **Sealed cookies** (both `link_intent` and `invite`):
  - HMAC-SHA256 with a key derived from `AUTH_SECRET` by HKDF, with a **separate label for each purpose** (`"cookie-invite-v1"`, `"cookie-link-v1"`).
  - A `purpose` field that is checked when the cookie is opened.
  - Attributes: `__Host-` prefix, `Path=/`, `HttpOnly`, `Secure`, and **`SameSite=Lax`**. Strict would not be sent on the provider's cross-site redirect back to us.
- **The owner's existing row is attached by a script, `scripts/link-owner-account.mts`** (owned by db-builder).
  - Arguments: `--github-id <numeric id>` is required, plus exactly one of `--user-id <uuid>` or `--email <address>`. Nothing is hard-coded.
  - It is a dry run by default. It prints:
    - the matched user id;
    - counts of sessions, answers, feedback, mistakes and vocab under that id;
    - whether an `accounts` row already exists;
    - the planned changes.
  - It refuses if zero or several users match, or if that GitHub id is already linked to a different user.
  - `--apply` inserts `accounts (github, <id>, <user>)`, doing nothing if the row already exists, and sets `role = 'admin'`. Running it twice is safe.
  - **Finding the id:** open `https://api.github.com/users/<your-login>` and read `"id"`. It is a number, not the login.
  - **Verifying, before the merge:** re-run the dry run. It must report "linked to <user id>, role admin" and the same counts as the first run. A sign-in at this point proves nothing, because the old email lookup is still running.
  - **Verifying, after the merge:** sign in with GitHub. Home, history and progress should show your history.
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
  - It is checked **every time an account is about to be created**. That covers the OAuth `signIn` callback and the `/verify` step of an email sign-up, so switching to `closed` stops sign-ups that are already half-way through.
- **An invite is needed once, when an account is first created, by any method.** A returning account never needs one. No account can ever be created without an invite:
  - `inviteId` is a required `string` in every interface;
  - `signup_tokens.invite_id` is NOT NULL;
  - the CTE below is the only statement that inserts into `users`, which a structure test enforces.
- **The `invites` table** has these columns:
  - `id`
  - `code_hash` (unique)
  - `created_by` (nullable, `SET NULL`)
  - `label`: an optional note of up to 60 characters, written by the admin, so the list can be told apart. It is mentioned on `/privacy`, and the admin can clear it.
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

    - It is one statement, so it is atomic on `neon-http`. Two people can't take the last slot, because the update locks the row and re-checks `used_count < max_uses`.
    - **No `ON CONFLICT DO NOTHING` anywhere in the chain.** Any conflict aborts the whole statement, so the invite is never used up by a failed sign-up.
    - Results map to errors:
      - no rows back: `invite_unavailable`
      - a unique violation on `accounts`: `account_exists`
      - a unique violation on `users_verified_email_idx`: `email_in_use`
- **OAuth sign-up.**
  1. `/signup` takes the code.
  2. The server action checks it and sets the sealed `invite = {purpose: "invite", inviteId, exp: 15 min}` cookie. It holds the id, never the code.
  3. The visitor picks Google or GitHub.
  4. When the `signIn` callback sees a new identity, it reads the cookie (through `next/headers`), runs the decision, then the CTE.
  5. Stage 3 must test, on `dev`, that clearing the cookie from inside the callback survives Auth.js's own response cookies. The design doesn't depend on it, because redemption is atomic, and replaying the cookie gives no more than the code itself would.
- **Email conflicts when creating an account** (approval item F).
  - **Only an email the provider vouches for is compared:** Google with `email_verified === true`, or our own verify step.
  - A vouched email that equals another user's **verified** email is refused with `email_in_use`: "This email already has an account. Sign in with the method you used before, then add Google in Settings." Only the mailbox's owner can reach this message.
  - GitHub emails are never compared, so the GitHub path has no email oracle. The row is created with `email_verified_at = null`.
- **What is never shown:** whether an email exists, whether an invite exists but has expired or been revoked (all of them are `invite_invalid`), or which check failed, beyond the codes listed in section 11.

Rejected:
- **Redeeming the invite when the code is entered.** If sign-up then failed, the code would be used up for nothing.
- **Carrying the raw code in the cookie or a query string.** It would end up in logs and browser history.
- **A separate `invite_redemptions` table.** `users.invite_id` records the same fact, and deleting the user removes it.
- **A generic refusal for GitHub email conflicts** (revision 1). It reveals, to an invite holder, whether an email has an account.

## 3. Email and password

**Accounts with a password are created only after the email is verified** (approval item A).

1. **`/signup`, email path.** The visitor enters an email and the invite code. Three checks run first, and none of them depends on the email:
   - the per-IP sign-up limit, which answers `rate_limited`: "Too many attempts from this network. Please try again later.";
   - the mode check;
   - the invite check.

   After those, the response, **"Check your inbox"**, is returned immediately. Everything that depends on whether the email exists runs after the response, in `after()` from `next/server`, so the timing reveals nothing. **Every `after()` body catches its own errors** and logs only a fixed kind, because Next logs an uncaught error from `after()` with its message.
   - If the email already belongs to a verified user, we send a "you already have an account" email, worded for how they signed up (with Google, with GitHub, or with a password and a reset link). No token is created.
   - Otherwise we create a `signup_tokens` row. The token is 256 random bits; the row stores its SHA-256 as `token_hash` (unique), plus the `email`, the `invite_id` (NOT NULL) and `expires_at` 24 hours ahead. Then we send the link.
2. **The link is `/verify#t=<token>`.**
   - Browsers never send the part after `#` to the server, so the token never appears in Vercel's request logs or in a Referer.
   - A tiny client component reads it, calls `history.replaceState` so it leaves the address bar and history, and puts it in a hidden field. The form is submitted by POST.
   - `/verify` and `/reset` send `Cache-Control: no-store`.
   - Click tracking must be off for these emails at whichever provider is chosen.
   - This step needs JavaScript, which is accepted.
3. **On `/verify` the person sets their password.** One server action, in this order:
   1. consume the per-IP token-submission limit;
   2. check `signupMode() === "invite"`;
   3. delete the token (`delete ... where token_hash = $1 and expires_at > now() returning email, invite_id`), which is what makes it single-use;
   4. hash the password;
   5. run the CTE to create `users` (with `email_verified_at = now()` and `password_hash`) and `accounts (credentials, users.id)`;
   6. delete every other `signup_tokens` row with that `lower(email)`;
   7. sign the person in.

**Password reset.**
- `/reset` takes an email and returns "Check your inbox" immediately. The rest runs in `after()`: a token is created and sent only if a credentials user with that verified email exists.
- `password_reset_tokens` holds `user_id` (`CASCADE`), `token_hash` (256 bits, stored as SHA-256, unique), `expires_at` (1 hour) and `created_at`. Issuing a new token deletes that user's older ones.
- The link is `/reset/confirm#t=<token>`, handled the same way as `/verify`.
- Setting the new password uses `delete ... returning user_id`, then bumps `session_version`, which signs out every session.

**Change password** (Settings, credentials users only).
- The current password is required.
- Each attempt uses a slot in the same login limits.
- After the change it bumps `session_version`, which signs out **every** session, this one included. The action then calls `signOut()` and sends the person to `/login?error=password_changed` to sign in with the new password.
- **No session is ever re-issued with a new `sv`.** Auth.js's update trigger is public: `POST /api/auth/session` runs the `jwt` callback with `trigger: "update"` after only a CSRF check (`@auth/core/src/lib/index.ts:77-84`), and anyone holding the cookie can get the CSRF pair. If that trigger adopted the current `sv`, a stolen cookie could bring back a session that a reset or a disable had ended.

**Password hashing.**
- `node:crypto` scrypt, the async version (never `scryptSync` while handling a request).
- Each user gets a random 16-byte salt and a 64-byte key.
- The starting parameters are `N = 2^16`, `r = 8`, `p = 2`, about 64 MiB. That is one of OWASP's equivalent settings, chosen over `2^17/8/1` (128 MiB) to halve memory per hash on serverless. Stage 3 measures it on Vercel.
- **Limits are always consumed before hashing**, so a flood of requests can't exhaust memory.
- Comparison is constant-time, with `timingSafeEqual`.
- The stored format, `scrypt$<logN>$<r>$<p>$<salt b64>$<hash b64>`, keeps the parameters with the hash. Raising them later means re-hashing at the next successful login.

**Password rules.**
- The password is NFKC-normalised. Its length is counted in characters (code points): at least 10, at most 128.
- There are no composition rules.
- A password is never logged, and never put in an error, a response or a URL.

**Login.**
- `authorize()` first consumes the login limits (section 5).
- It then looks up `users` by `lower(email)`, keeping only rows where `email_verified_at is not null and password_hash is not null`. The partial unique index means there is at most one.
- If no row matches, it still verifies against a fixed dummy hash, so the response takes the same time.
- Every failure throws the same `CredentialsSignin` with code `credentials`, including a refusal by the limits. The page shows "Email or password is incorrect."
- A disabled account gives `disabled` **only after the correct password**.

**Sending email** goes through `interface EmailSender { send(msg: { to: string; subject: string; text: string }): Promise<void> }`.
- Tests use an in-memory fake.
- Until you choose a provider, production gets a sender that refuses to send. Sign-up and reset still show "Check your inbox". The failure is logged as `email_unavailable`, with no address or token.
- There is no "dev sender" that prints tokens.
- **Provider decided in Stage 3: Gmail SMTP through the built-in sender** (`lib/auth/smtp.ts`, `lib/auth/email.ts`). Nothing was installed. See decision 11. Without `GMAIL_USER` and `GMAIL_APP_PASSWORD` the refusing sender is used, as described above.

Rejected:
- **An unverified `users` row plus a verification token** (the brief's version). It allows the takeover described in approval item A.
- **bcrypt or argon2.** Both need a new dependency. scrypt is built into Node.
- **A different error for "unknown email".** It would reveal which emails have accounts.
- **Sending email inline before responding.** The provider's round trip would show in the response time and reveal which emails exist.

## 4. Sessions, disabled users, kill switch

**What Auth.js actually does** (`next-auth` 5.0.0-beta.32, `src/lib/index.ts:137-151, 200-205`):
- Calling `auth()` with no arguments, as pages, routes and server actions do, returns the parsed session and **drops `Set-Cookie`**. A `jwt` callback that returns null makes `auth()` return null, but the cookie stays.
- `proxy.ts` runs the edge-safe config with the default `jwt` callback, so it keeps treating that cookie as signed in.

Signing someone out therefore needs a place that can write cookies. The design:

- **The JWT** carries `appUserId` and `sv` (the user's `session_version` at sign-in). **A missing `sv` counts as 0**, so tokens issued before this change, including the owner's, stay valid across the deploy. A test pins this. Lifetime stays at 30 days.
- **The `jwt` callback recomputes the state on every call.** On calls that aren't a sign-in, it runs `loadSessionUser(appUserId)` through `dbCall`, then **overwrites** `token.state`:

  | Database read | `token.state` |
  |---|---|
  | row found, enabled, `sv` matches | `ok`, with `role` from this read |
  | row missing, or `sv` out of date | `ended` |
  | `disabled_at` set | `disabled` |
  | the read failed | `db_unavailable` |

  - The callback never returns null.
  - It never trusts a `state` or `role` left in the token by an earlier call; both are rewritten every time.
  - **It treats `trigger: "update"` like any other call.** It ignores the client's `data` completely, and it never changes `sv` or `appUserId` on any path except a sign-in. `sv` is only ever compared with the database, never copied from it. A test pins that an `ended` token stays `ended` after an update.
  - The `session` callback exposes `id` and `role` **only when the state is `ok`**, plus the state itself.
- **Every check goes through one helper.** `requireUser()`, `requirePageUser()`, `requireAdmin()` and `getViewer()` (used by the layout) are the only callers of `auth()`. A structure test fails if any file outside `lib/auth/` imports `auth` from `@/auth`. The helpers act on the state:

  | State | Route (`requireUser`) | Page (`requirePageUser`) |
  |---|---|---|
  | `db_unavailable` | the usual classified 503 | the usual error page |
  | `disabled` | 403 with code `disabled` | redirect to `/auth/end?reason=disabled` |
  | `ended` | 401 | redirect to `/auth/end?reason=ended` |
  | `ok`, non-admin, `USERS_ENABLED=0` | 503 maintenance | maintenance notice |

- **`/auth/end` is a route handler.**
  - It reads the state through the helper itself. **When the state is `ok`, it changes nothing and redirects to `/`**, so another site can't use it to sign someone out.
  - **When the state is `db_unavailable`, it does not sign out**; it shows the usual error page, so a link to it during an outage can't sign anyone out.
  - Only for `disabled` or `ended` does it call `signOut()`, which can clear the cookie in a route handler, then redirect to `/login?error=<reason>`. It accepts only the reasons it knows and otherwise uses `ended`.
  - It is on the public list, so it works whatever state the cookie is in.
  - It is **excluded from the `proxy.ts` matcher**, so the proxy can't add a refreshed session cookie to the same response. Stage 3 checks the response headers to confirm the cookie is really cleared.
- **`proxy.ts` no longer redirects signed-in visitors away from `/login` or `/signup`.** With a cookie the proxy can't judge, that redirect and the page's redirect to `/auth/end` would bounce forever. The `/login` and `/signup` pages do that redirect themselves, using the helper, and only when the state is `ok`.
- **Server actions that end a session** (`deleteAccount`, change password, a confirmed sign-out) call `signOut()` themselves.
- **`USERS_ENABLED=0`** makes the helpers refuse every non-admin with "The app is paused for maintenance. Your data is safe." This happens before any cap or Gemini call. Admins are unaffected.
- **Disabling** sets `users.disabled_at` **and bumps `session_version`**, so re-enabling does not revive old sessions.
  - An admin can't disable any admin, themselves included, so two admins can never disable each other. The conditions (`id <> actor`, `role <> 'admin'` on the target, and an enabled-admin actor) are in the `WHERE` clause.
  - A disabled user who signs in sees "This account is disabled."
- **Auth.js's own logger is replaced** (the `logger` option in `NextAuth({...})`). The default prints `err.stack`, and drizzle's error text contains `params: <values>`, which can include emails, hashes and invite ids. The replacement logs only the error class, the step and the SQLSTATE. Every database call in callbacks and auth actions goes through `dbCall` and is caught there.

Rejected:
- **Returning null from `jwt`** (revision 1). It doesn't clear the cookie and makes the pages bounce forever.
- **Checking in `proxy.ts`.** It runs at the edge and has no database.
- **Database sessions.** They need the adapter.
- **Keeping a database-outage flag in the token.** It could stick after the outage, and safety would depend on every consumer checking it.

## 5. Limits and cost

Every Gemini call (question, evaluation, model answer) uses a request against the provider's daily quota, so the shared limit counts **requests**. The limit people see, and the expensive call, is the **evaluation** (audio in), so the per-person limit counts evaluations. This is approval item B.

| Limit | Applies to | Counts | Env var | Default |
|---|---|---|---|---|
| Per-user daily requests | non-admin (admins exempt since 1 Dec 2026; was "everyone, admin included") | every Gemini request | `DAILY_REQUEST_CAP` (exists) | 40 |
| Per-user burst | everyone | every Gemini request, per clock minute | `BURST_REQUEST_CAP` (exists) | 6 (unchanged) |
| Per-user daily evaluations | non-admin | `/api/evaluate` only | `USER_DAILY_EVAL_CAP` | 10 |
| Global daily evaluations | non-admin, all users together | `/api/evaluate` only | `GLOBAL_DAILY_EVAL_CAP` | 60 (the brief's number) |
| Global daily requests | non-admin, all users together | every Gemini request | `GLOBAL_DAILY_REQUEST_CAP` | 150 |
| Login, per (email, IP) pair | anyone | each credentials attempt, including change-password | none (constant) | 10 an hour |
| Login, per email | anyone | each credentials attempt | none | 50 an hour, deliberately looser, so a stranger can't easily lock you out |
| Login, per IP | anyone | each credentials attempt | none | 30 an hour |
| Sign-up, per IP | anyone | each invite check and each sign-up submission | none | 10 a day |
| Reset requests, per IP | anyone | each `/reset` submission | none | 10 an hour |
| Token submissions, per IP | anyone | each `/verify` and `/reset` token POST | none | 20 an hour |
| Email sends, per address | anyone | sign-up and reset emails | none | 3 an hour |

- **Admin requests are never counted against the global cap or blocked by it.** Admins also have no evaluation cap. The role comes from the same request's database read.
- **Set `GLOBAL_DAILY_REQUEST_CAP` below the model's free-tier requests per day, minus your own 40.** Only you can check that number.
- **Order and atomicity.**
  - Each counter is a single `insert ... on conflict do update ... where used < cap` statement, as today.
  - `consumeDailyAllowance(userId, route, { role })` takes them in this order: per-user day, per-user evaluations (non-admin, evaluate only), burst, global evaluations (non-admin, evaluate only), global requests (non-admin).
  - A refusal refunds the earlier units, except one burst (minute) unit, which a refused request always spends, so a client at a cap is held to the burst rate (as built in Stage 4; see 11c's deviations). A database error part-way rolls back every unit taken in that call.
  - **Each window start is computed once per call and passed as a literal** to both the consume and the refund, so a refusal at midnight can't refund the next day's bucket. This also fixes the existing day and burst pair.
  - `role` is optional and defaults to `'user'` (the strictest), so the existing cap-race tests compile and keep passing unchanged.
  - `CapResult.limit` gains `"evaluations"` and `"global"`.
- **Messages.**
  - Evaluation limit: "You've used today's 10 marked answers. The limit resets at midnight UTC."
  - Global limit: "Today's shared limit has been reached. Please try again tomorrow." Neither message mentions other users.
- **Where the counters live.** The per-user evaluation counter is a new `rate_window` value, `day_evaluate`, in `rate_buckets` (user-owned, so it cascades). Everything not owned by a user goes in one new table, `limit_buckets (scope text, key_hash text, window_start timestamptz, used int, PK (scope, key_hash, window_start))`.
  - The scopes are `global_evaluations`, `global_requests`, `login_pair`, `login_account`, `login_ip`, `signup_ip`, `reset_ip`, `token_ip` and `email_send`.
  - The window length follows from the scope, in code.
  - Each consume statement also deletes that scope's rows older than two windows, so the table prunes itself without a scheduled job.
- **Hashing.** `key_hash` is `HMAC-SHA256(key, value)` with a key derived from `AUTH_SECRET` by HKDF, using the label `"limit-key-v1"`, so no new secret is needed.
  - A plain SHA-256 of an IPv4 address can be reversed by trying all 4 billion of them.
  - Emails are lower-cased first.
  - **IPv6 addresses are grouped by their /64 prefix**, because one person usually has a whole /64.
  - A raw IP or email is never stored or logged.
- **Client IP** is the first entry of `x-forwarded-for`, which Vercel overwrites, falling back to `x-real-ip`. Stage 3 confirms this on the deployment.
  - **If no IP can be found, every per-IP limit is skipped.** That is a deliberate fail-open. The per-email, per-pair and per-address limits still apply.

Rejected:
- **Counting only evaluations for the global cap.** Question generation uses quota too, so invited users could still drain the quota.
- **Counting every request for the per-user 10.** A Part 1 session is about 8 requests, so 10 of them would be about one session a day.
- **A sentinel "system" user** to keep a `user_id` on the global counter.
- **Summing `rate_buckets` across users.** That is read-then-write, which is not atomic.
- **A strict per-email login limit.** Anyone who knew your email could keep you locked out.

## 6. Privacy

- **Account deletion** is a Settings action, `deleteAccount`.
  - It is one statement: `delete from users where id = $1 and (role <> 'admin' or exists (select 1 from users where role = 'admin' and id <> $1 and disabled_at is null for update))`. Every FK that references `users` cascades, except `invites.created_by`, which is set to null.
    - The last enabled admin can't delete themselves, because the condition is in the `WHERE` clause.
    - `for update` locks the other admin's row. If two admins delete themselves at the same moment, either Postgres aborts one with a deadlock (SQLSTATE `40P01`), or the second waits and then finds no other admin and returns `last_admin`. Either way one admin remains.
    - `40P01` is mapped to a classified, retryable error, never to "deleted".
  - It also deletes the `signup_tokens` rows for the account's `lower(email)`, **but only when that email is verified**. An unverified GitHub email may belong to someone else, whose pending sign-up must not be cancelled.
  - To confirm, you type the account email, compared case-insensitively.
  - It finishes with `signOut()`.
  - **A structure test enumerates the schema itself** (drizzle `getTableConfig` over every `PgTable` export, not a list written by hand). It fails if:
    - any FK that references `users.id` is not `CASCADE`, unless it is on the SET NULL allowlist (only `invites.created_by`);
    - any table has no FK to `users` and is not on the section 9 exception list.
  - A database test on `dev` adds a row to every user table, deletes the user, and expects zero rows left everywhere. It also checks the signup tokens for that email.
- **Data export** is `GET /api/account/export`, authenticated, returning JSON as a download.
  - It includes: profile (email, created, role, sign-in providers with dates), sessions, answers, feedback, mistakes, vocab and `api_requests`.
  - It leaves out: `password_hash`, token hashes, `rate_buckets` and `limit_buckets`.
  - A structure test checks that every table referencing `users` is either exported or on an explicit "not exported" list with a reason.
- **Logs.**
  - **They never contain:** emails, passwords, tokens, invite codes, raw IPs, transcripts, prompts, audio, or drizzle's raw error text.
  - **A problem already on `main`:** ten route branches put `error.message` in `detail` (for example `app/api/vocab/route.ts:118`). That breaks `lib/log.ts`'s own rule of "never raw provider text", and drizzle's message includes the query parameters. Stage 3 changes these to a fixed description, and a structure test bans `.message` from any `detail:` field.
  - The forbidden-word checks in `tests/structure/security.test.ts` are extended to the new auth modules.
  - `lib/log.ts` keeps logging `users.id` (approval item C).
- **`/privacy` and `/terms`** are plain-English drafts, each marked "Draft for review" at the top. They state:
  - transcripts and feedback are stored, and audio never is;
  - audio is sent to Google's Gemini API for marking;
  - scores are AI estimates, **not calibrated against official IELTS examiners**;
  - Pronunciation is only an indicator;
  - an admin can see your email, sign-in methods and dates, but never your answers or feedback;
  - the admin's invite label;
  - how to export and delete your data.

  They make no claim of legal compliance.

## 7. Admin

- **`users.role`** is an enum, `user` or `admin`, defaulting to `user`. The owner-link script makes the owner `admin`. There is no UI to promote someone.
- **`/admin` is one page.** `requireAdmin()` runs on the page itself and in every admin action. The Nav entry is cosmetic.
- **Invites:**
  - create, choosing the maximum uses, the expiry in days, and a label. The code is shown once.
  - list: label, created date, uses/max, expiry, and a status (active, expired, used up, revoked).
  - revoke, and clear a label.
- **Users:**
  - the total count;
  - a list with email **and whether it is verified**, role, created date, last active date (the most recent `sessions.started_at` or `api_requests.created_at`, computed in SQL with no new column), providers, and disabled status. Unverified emails can repeat (approval item F), so the verified flag and the providers are what tell two rows apart;
  - disable and enable **non-admin** users through `setUserDisabled(adminId, targetId, disabled)`, with `where id = $target and id <> $admin and role <> 'admin'` and an enabled-admin actor. An admin target is refused, not only the acting admin. Disabling also bumps `session_version`.
- **Never shown, anywhere:** another user's transcripts, feedback, mistakes or vocab. A structure test checks that `lib/db/admin.ts` neither imports those tables nor names them (`answers`, `feedback`, `mistakes`, `vocab_notebook`) in SQL text.

## 8. Schema changes: migration `0008` (Stage 2, `dev` only)

There is one migration, generated with `npm run db:generate` on top of `0007_overall_core`. It is additive and safe on populated tables (production has one user), **except for the index swap (approval item D)**.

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
| new `signup_tokens` | `id`, `token_hash` (unique), `email`, `invite_id` (**NOT NULL**, FK CASCADE), `expires_at`, `created_at`. Indexes on `expires_at` and on `lower(email)`. |
| new `password_reset_tokens` | `id`, `user_id` (FK, CASCADE), `token_hash` (unique), `expires_at`, `created_at` |
| new `limit_buckets` | as in section 5. Index on `(scope, window_start)`. |
| `rate_window` + value `day_evaluate` | `ALTER TYPE ... ADD VALUE`, additive. Not used inside the migration itself, which is fine inside a transaction on Postgres 12 and later. |
| index swap on `users.email` | Create `users_verified_email_idx` UNIQUE on `lower(email) WHERE email_verified_at IS NOT NULL`, and a non-unique `users_email_lower_lookup_idx` on `lower(email)`. Then drop `users_email_lower_idx`. |

- **`users.email` stays NOT NULL.** Credentials needs it, Google always sends one, and GitHub falls back to the primary address. An OAuth sign-up that has no email is refused with `no_email`.
- **`ensureUser` stays in Stage 2,** so the app keeps working. Stage 3 moves `auth.ts` and the 17 call sites to the new functions, then deletes it.
- **The existing database tests** insert users with only `email`. They keep working, because every new column is nullable or has a default.
- `users.invite_id` and `invites.created_by` reference each other, both `SET NULL`. That is valid.

## 9. Hard-rule exceptions (to add to CLAUDE.md and the project-rules skill after approval)

New rule text:

> Every table that holds a user's data has `user_id` with `ON DELETE CASCADE`, and every query on such a table filters by `user_id`. Three tables have no `user_id`; they are listed here, each with its reason, and a structure test fails on any other. Identity and admin lookups (`lib/db/identity.ts`, `lib/db/admin.ts`, `lib/db/invites.ts`) read across users by nature. They return only identity or admin fields, never practice data, and each has its own structure test.

| Table | Why there is no `user_id` | What protects it |
|---|---|---|
| `invites` | It belongs to the system. `created_by` records who made it and survives that admin's deletion as null. | Read and written only through `requireAdmin()` actions. Redemption works by id inside the CTE. |
| `signup_tokens` | The user doesn't exist yet. | Deleted when used. Every row for an email is deleted on sign-up and on account deletion. Expired rows are pruned when new ones are inserted. |
| `limit_buckets` | Global and pre-sign-in counters. | It holds only keyed hashes and counts, nothing personal, and prunes itself. |

## 10. Tests

These three are replaced, with the owner's approval (decision 4). Each replacement is named in its commit message.

| Existing test | Replaced by |
|---|---|
| `tests/db/identity.test.ts:39-58` "a changed email gets a NEW, EMPTY row" (pins the weakness) | "an email change on GitHub resolves to the same user", plus "two providers with the same email never merge". The first test in the file (same email, any case, gives the same row) is kept while `ensureUser` exists. |
| `tests/unit/allowlist.test.ts` | `tests/unit/decide-sign-in.test.ts`. It keeps every fail-closed case, and adds: existing account, new account with a valid invite, new account without one, closed mode, `open` treated as closed, missing mode, disabled user, unverified credentials email, the Google `email_in_use` conflict, GitHub never compared, and no email. |
| `tests/structure/security.test.ts:283-291` (auth.ts calls `decideSignIn` from `lib/allowlist`) | "auth.ts routes the sign-in decision through `lib/auth/decide-sign-in` and returns its verdict". |

New tests, by stage:
- **Stage 2:**
  - two-user isolation for every query module;
  - identity resolution;
  - the invite race at the last slot;
  - a failed account insert does not use up the invite;
  - token single-use;
  - the last-admin delete guard;
  - `setUserDisabled` refusing the acting admin.
- **Stage 3:**
  - the explicit public-route allowlist for pages, routes and server actions. The blanket skip of `app/api/auth/**` is narrowed to the Auth.js handler file;
  - `auth` imported only in `lib/auth/`;
  - only the CTE inserts into `users`;
  - a missing `sv` counts as 0;
  - an `ended` or `disabled` token stays so after `trigger: "update"`, whatever `data` is sent;
  - each session state maps to the right response;
  - `/auth/end` changes nothing when the state is `ok` or `db_unavailable`;
  - every `after()` body catches its own errors;
  - password hashing round-trip and parameter parsing;
  - the dummy-hash path;
  - a custom Auth.js `logger` exists;
  - no `.message` in a `detail:` field;
  - the extended log-word bans;
  - an unknown `?error=` code renders the default message;
  - `/verify` refuses in closed mode.
- **Stage 4 (done):**
  - cap order and refunds, including at a window boundary;
  - admin bypasses the global cap;
  - parallel requests at the last global slot;
  - disabled within one request;
  - `USERS_ENABLED`.
- **Stage 5 (done):**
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
  provider: Provider; providerAccountId: string | "self"; // "self" = use the new users.id; credentials only, and required for credentials
  email: string; emailVerified: boolean; inviteId: string; passwordHash: string | null;
}): Promise<{ userId: string } | { error: "invite_unavailable" | "account_exists" | "email_in_use" }>;
// Throws, before any statement (so an invite is never touched), on an empty email, on "self" with a
// non-credentials provider, and on credentials without "self". Never sets email_verified_at for github,
// whatever emailVerified says.
linkAccount(userId: string, provider: Provider, providerAccountId: string):
  Promise<"linked" | "already_linked" | "linked_elsewhere" | "provider_taken">;
listAccounts(userId: string): Promise<Array<{ provider: Provider; createdAt: Date }>>;
setPassword(userId: string, passwordHash: string): Promise<{ sessionVersion: number }>; // bumps it
markNoticeSeen(userId: string): Promise<void>;

// invites.ts
createInvite(adminId: string, i: { codeHash: string; maxUses: number; expiresAt: Date; label: string | null }): Promise<{ id: string } | null>; // null when the actor is not an enabled admin
checkInvite(codeHash: string): Promise<{ inviteId: string } | null>;   // valid now; does not redeem
listInvites(adminId: string, limit = 200): Promise<InviteRow[]>;   // empty for a non-admin actor
revokeInvite(adminId: string, inviteId: string): Promise<boolean>;
clearInviteLabel(adminId: string, inviteId: string): Promise<boolean>;
// Each invite function checks the acting admin (enabled, role admin) in its WHERE clause.

// tokens.ts
createSignupToken(t: { tokenHash: string; email: string; inviteId: string; expiresAt: Date }): Promise<void>; // prunes expired
consumeSignupToken(tokenHash: string): Promise<{ email: string; inviteId: string } | null>;
deleteSignupTokensForEmail(email: string): Promise<void>;
createResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
consumeResetToken(tokenHash: string): Promise<{ userId: string } | null>;

// lib/rate-limit.ts
consumeDailyAllowance(userId: string, route: QuotaRoute, opts?: { role?: "user" | "admin" }): Promise<CapResult>;
consumeLimit(scope: LimitScope, keyHash: string, cap: number): Promise<boolean>;

// admin.ts
countUsers(): Promise<number>;
listUsersForAdmin(): Promise<AdminUserRow[]>; // email, role, created, lastActive, providers, disabledAt
setUserDisabled(adminId: string, targetUserId: string, disabled: boolean): Promise<boolean>;
// Requires an enabled-admin actor. Refuses the acting admin and any admin target. False when nothing matched.

// account.ts
deleteAccount(userId: string): Promise<"deleted" | "last_admin">;
// A deadlock (SQLSTATE 40P01) from the last-admin guard throws the retryable AccountDeleteContention, never "deleted".
// A user who is already gone counts as "deleted".
exportAccount(userId: string): Promise<AccountExport>;   // not built yet (Stage 5)

// queries.ts (existing module, changed in Stage 2)
saveEvaluation(...): // throws SessionNotOwnedError, writing nothing, for a session that is not the user's
// vocab.ts
addVocab(userId, { ..., sourceAnswerId? }): // stores null for a sourceAnswerId the user does not own
```

**auth-builder, `lib/auth/`.** These are the only callers of `auth()`.

```ts
type SessionState = "ok" | "ended" | "disabled" | "db_unavailable";
type CurrentUser = { id: string; role: "user" | "admin"; email: string };
requireUser(log: RequestLog): Promise<{ ok: true; user: CurrentUser } | { ok: false; response: Response }>; // routes
requirePageUser(): Promise<CurrentUser>;   // pages: redirect to /auth/end?reason=… or render maintenance
requireAdmin(...): same shapes, role === "admin"
getViewer(): Promise<{ signedIn: boolean; isAdmin: boolean }>; // layout and Nav only
decideSignIn(input: SignInInput): SignInDecision;      // pure, fails closed
signupMode(): "closed" | "invite";
hashPassword(pw: string): Promise<string>; verifyPassword(pw: string, stored: string): Promise<boolean>;
keyHash(scope: string, value: string): string;         // HMAC, HKDF(AUTH_SECRET, "limit-key-v1")
seal(purpose: "invite" | "link", payload): string; open(purpose, value): payload | null;
interface EmailSender { send(m: { to: string; subject: string; text: string }): Promise<void> }
clientIp(headers: Headers): string | null;             // IPv6 grouped by /64
```

**Error codes** shown on `/login?error=` and `/signup?error=`, with their text in `lib/auth/messages.ts`, shared by both sides. **Only these keys are ever rendered**; an unknown value shows the `credentials` text.

- `credentials`
- `disabled`
- `ended`
- `password_changed`
- `rate_limited`, used only by sign-up, reset and token submission, where it doesn't depend on the email. Login uses `credentials` instead.
- `invite_required`
- `invite_invalid`
- `signup_closed`
- `email_in_use`
- `no_email`
- `maintenance`

**Routes and pages:**

| Path | Public | Logic owner | Markup owner |
|---|---|---|---|
| `/login`, `/signup` | yes. The page itself sends a visitor whose state is `ok` to `/`; the proxy doesn't. | auth-builder (`actions.ts` in each folder) | ui-builder |
| `/verify`, `/reset`, `/reset/confirm` | yes, with `no-store` | auth-builder | ui-builder |
| `/auth/end` | yes (it only clears the caller's own cookie) | auth-builder | none |
| `/privacy`, `/terms` | yes. They show the nav only to a signed-in visitor. | none | ui-builder |
| `/api/auth/[...nextauth]` | yes (Auth.js) | auth-builder | none |
| `/api/health` | yes | unchanged | none |
| `/settings` | no | auth-builder (`app/settings/actions.ts`: link, change password, delete, notice) | ui-builder |
| `/admin` | no, admin only | auth-builder (`app/admin/actions.ts`) | ui-builder |
| `/api/account/export` | no | auth-builder | none |
| every other path | no | unchanged | unchanged |

**Nav:** `app/layout.tsx` calls `getViewer()` (auth-builder) and passes `isAdmin` and `signedIn` to `<Nav>` (ui-builder).

### 11a. Stage 3 page and action contract

This is written before Stage 3 starts so auth-builder and ui-builder can work in parallel on separate files.

**Who owns what:**
- auth-builder owns every `actions.ts`, every route handler, `lib/auth/*`, `auth.ts`, `auth.config.ts`, `proxy.ts`, `app/layout.tsx`, and the `no-store` headers in `next.config.ts`.
- ui-builder owns every `page.tsx` listed below, `components/*` and `app/styles/*`.

**How forms behave:**
- Forms are plain `<form action={serverAction}>`. Nothing here uses `useActionState`.
- Results come back as a redirect carrying `?error=<code>` or `?notice=<code>`.
- The page renders only known keys, through `messageFor(kind, code)` from `lib/auth/messages.ts`, so the forms work without JavaScript. The only exception is the token pages, which need JavaScript for the fragment.

**Pages and the actions they post to.** Each field is a form field name. Each action redirects as listed.

| Page (ui-builder) | Server action (auth-builder) | Fields | Result |
|---|---|---|---|
| `/login` | `app/login/actions.ts` `signInWithProvider` | `provider` = `google` \| `github` | OAuth redirect, or `/login?error=` |
| `/login` | `signInWithPassword` | `email`, `password` | `/` or `/login?error=credentials\|disabled\|…` |
| `/signup` (no valid invite cookie) | `app/signup/actions.ts` `checkInviteCode` | `code` | `/signup` with the cookie set, or `/signup?error=invite_invalid\|rate_limited\|signup_closed` |
| `/signup` (valid invite cookie) | `signUpWithProvider` | `provider` | OAuth redirect, or `/signup?error=` |
| `/signup` (valid invite cookie) | `requestEmailSignup` | `email` | `/signup?notice=signup_sent` |
| `/verify` (token taken from `#t=`) | `app/verify/actions.ts` `completeSignup` | `token` (hidden), `password`, `confirm` | `/` signed in, or `/verify?error=token_invalid\|password_rules\|password_mismatch\|signup_closed\|rate_limited` |
| `/reset` | `app/reset/actions.ts` `requestReset` | `email` | `/reset?notice=reset_sent` |
| `/reset/confirm` (token taken from `#t=`) | `completeReset` | `token` (hidden), `password`, `confirm` | `/login?notice=reset_done`, or `/reset/confirm?error=…` |

**Helpers pages may call:**

```ts
// lib/auth/page-state.ts (auth-builder)
redirectIfSignedIn(): Promise<void>       // /login and /signup: state "ok" goes to "/"
signupPageState(): Promise<"closed" | "need_invite" | "choose_method">
messageFor(kind: "error" | "notice", code: string | undefined): string | null   // unknown code: default text or null
```

**Message codes.** `lib/auth/messages.ts` holds every code, both errors and notices. On top of the section 11 error codes it adds:
- errors: `token_invalid`, `password_rules`, `password_mismatch`;
- notices: `signup_sent`, `reset_sent`, `reset_done`.

**Token pages.** `components/FragmentToken.tsx` (ui-builder) is a client component that:
- reads `#t=` from the address;
- calls `history.replaceState` to remove it;
- fills `<input type="hidden" name="token">`;
- disables the submit button when there is no token, and explains why.

`/reset` is the request form. `/reset/confirm` is the set-password form.

**Public paths:** `/login`, `/signup`, `/verify`, `/reset`, `/reset/confirm`, `/auth/end`, `/privacy`, `/terms`, `/api/auth/*` and `/api/health`.

**Provider buttons** are plain text ("Continue with Google", "Continue with GitHub"). No logos are drawn; adding them is a later decision.

**Nav** gets the props `signedIn` and `isAdmin`. It hides itself on public pages when the visitor is signed out. The Settings and Admin entries are added in the stages that build those pages, so there are no dead links.

## 11b. Stage 3 as built: deviations from the text above

Where the code differs from sections 3, 4 and 11a, the code is right and this list says how. All were made in the review-fix commits.

- **Order on `/verify` and `/reset/confirm`** (`lib/auth/token-flows.ts`): per-IP token limit, then (sign-up only) the `SIGNUP_MODE` check, then token shape, then password rules and confirmation, then a **read-only peek** (`peekSignupToken`, `peekResetToken`), then hash, then consume. A dead or random token is refused before any password is hashed. Section 3's list hashed after consuming; the peek comes first now, and the consume still happens before the account is created.
- **A password error redirects without the token.** The redirect is `/verify?error=password_rules` (or `password_mismatch`), with no `#t=`. `components/FragmentToken.tsx` reads the token once, removes it from the address bar and keeps it in memory, re-applying it to the hidden field on every commit and after a form reset, so a typo no longer needs the token sent back. Nothing is stored. This replaces sending the token back in the redirect, which would leave it in browser history.
- **`/auth/end` takes its reason from the session state** (`ended` or `disabled`), never from a query value. `lib/auth/end-session.ts` holds the decision. With no session it goes to `/login`; `ok` and `db_unavailable` change nothing and go home.
- **`requestEmailSignup` re-checks the invite** with `checkInviteById(inviteId)` (read-only, in `lib/db/invites.ts`), so a revoked, expired or used-up invite cannot keep sending sign-up emails for the life of the cookie. It runs before the response, so it is not an email oracle (`lib/auth/signup-step.ts`).
- **Two extra message codes**, both in `lib/auth/messages.ts`: `unavailable` (our own fault: provider sign-in errors and non-Auth.js failures map to `?error=unavailable`; redirects are rethrown) and `email_invalid` (the sign-up address is not plausibly an email).
- **The anchored proxy matcher**, exactly: `/((?!api/auth(?:/|$)|auth/end$|_next/static|_next/image|favicon\\.ico$).*)`. Look-alike paths therefore go through the proxy. A structure test compiles the regex and checks real paths.
- **`APP_BASE_URL` must be https in production**, or no link is sent. It is the only source of the link base. Stored scrypt parameters are bounded when parsed (`logN <= 17`, `r <= 8`, `p <= 4`, with a capped `maxmem`).
- **`USERS_ENABLED`** is already read, by `lib/auth/resolve-session.ts` (`maintenanceOn`): the value `0` means maintenance for non-admins; anything else means on. The session helpers refuse non-admins with code `maintenance`. Whether that happens before every cap and Gemini call is Stage 4's job to test.
- **`ALLOWED_GITHUB_IDS` and `ALLOWED_EMAILS` are not read by any code** on this branch (`lib/allowlist.ts` is deleted; the only mention left is the client-component secret ban in `tests/structure/security.test.ts`). They were removed from `.env.example`.
- **Interfaces that differ from section 11:**
  - `tokens.ts` also exports `peekSignupToken(tokenHash): Promise<boolean>` and `peekResetToken(tokenHash): Promise<boolean>`. Neither modifies anything.
  - `invites.ts` also exports `checkInviteById(inviteId): Promise<boolean>`, not admin-gated, returning false without a query for a malformed id.
  - `lib/auth/` has more files than section 11 lists: pure rules with injected dependencies and a `-deps.ts` wiring file each (`authorize`, `token-flows`, `email-flows`, `signup-step`), plus `resolve-session.ts`, `session.ts`, `token-state.ts`, `end-session.ts`, `limits.ts`, `keys.ts`, `cookies.ts`, `smtp.ts`, `email.ts`, `auth-log.ts`, `public-paths.ts`, `login-errors.ts`, `forms.ts`, `invite-code.ts`, `secret-token.ts`, `signup-mode.ts`, `client-ip.ts`, `password.ts`, `messages.ts` and `page-state.ts`.
- **Test replacements approved by the owner (section 10) are done:** `tests/unit/allowlist.test.ts` was replaced by `tests/unit/decide-sign-in.test.ts`, and the `auth.ts` decision test now reads "auth.ts routes the sign-in decision through lib/auth/decide-sign-in and returns its verdict".

### Not yet verified (needs a live run)

None of these is confirmed, because each needs a real browser, a real deployment or a real mailbox.

- `/auth/end` really clears the session cookie in the response (check the `Set-Cookie` headers).
- The invite and link cookies are really deleted from inside the `signIn` callback, and the deletion survives Auth.js's own response cookies (section 2, item 5).
- `x-forwarded-for` is the client IP on Vercel (section 5).
- How long scrypt at `N = 2^16, r = 8, p = 2` takes on Vercel, and that its memory fits the function.
- `FragmentToken` keeping the token across a failed password submission in a real browser.
- The first real Gmail send, including that the app password is accepted and the message arrives.
- The auth pages have never been rendered at 360, 390, 768 and 1280px in either theme.
- `__Host-` cookies do not work on `http://localhost` in Safari (they need `Secure`), so the invite flow cannot be tried there.

### 11c. Stage 4 contract (limits and admin)

Stage 4 is built; the contract below is what was written beforehand, and "Deviations from this contract" at the end of this section lists where the code differs.

Written before Stage 4 starts. The owner approved Stage 3 on 30 Nov 2026 and asked for Stages 4 to 6 to run without stopping, so nothing here waits for a separate approval.

**db-builder** (`lib/rate-limit.ts`, `lib/db/admin.ts`, `tests/db/`):

```ts
// lib/rate-limit.ts
export function userDailyEvalCap(): number;      // USER_DAILY_EVAL_CAP, default 10
export function globalDailyEvalCap(): number;    // GLOBAL_DAILY_EVAL_CAP, default 60
export function globalDailyRequestCap(): number; // GLOBAL_DAILY_REQUEST_CAP, default 150
export type CapLimit = "daily" | "evaluations" | "burst" | "global";
export type CapResult =
  | { allowed: true; used: number; cap: number }
  | { allowed: false; used: number; cap: number; message: string; limit: CapLimit };
export async function consumeDailyAllowance(
  userId: string, route: QuotaRoute, opts?: { role?: "user" | "admin" },  // role defaults to "user"
): Promise<CapResult>;
// Order (section 5): per-user day -> per-user evaluations (non-admin, evaluate only) -> burst
//   -> global evaluations (non-admin, evaluate only) -> global requests (non-admin).
// A refusal refunds every unit taken earlier in the same call. Each window start is computed ONCE
// per call (one `select now()`-derived literal, or computed in JS from one Date) and passed to both
// the consume and the refund, so a refusal across midnight cannot refund the next window.
// Global counters use limit_buckets scopes `global_evaluations` / `global_requests` with key_hash
// "all" (a constant, not personal data). Admin requests never touch the global or evaluation counters.
// Messages (exact text):
//   evaluations: `You've used today's ${cap} marked answers. The limit resets at midnight UTC.`
//   global:      "Today's shared limit has been reached. Please try again tomorrow."
//   daily and burst: unchanged.

// lib/db/admin.ts
export type AdminUserRow = {
  id: string; email: string; emailVerified: boolean; role: "user" | "admin";
  createdAt: Date; lastActiveAt: Date | null; providers: Array<"github" | "google" | "credentials">;
  disabledAt: Date | null;
};
export async function countUsers(adminId: string): Promise<number>;                // 0 for a non-admin actor
export async function listUsersForAdmin(adminId: string, limit?: number): Promise<AdminUserRow[]>; // [] for a non-admin actor, default limit 500
// lastActiveAt = greatest(max(sessions.started_at), max(api_requests.created_at)), computed in SQL.
// Neither function names answers, feedback, mistakes or vocab_notebook.
```

(`countUsers` and `listUsersForAdmin` take `adminId` and check it in SQL, like the invite functions. That replaces the argument-free signatures in section 11.)

**auth-builder:**
- The three Gemini routes (`/api/question`, `/api/evaluate`, `/api/model-answer`) pass `{ role: user.role }` from `requireUser` to `consumeDailyAllowance`. `requireUser` stays the first await in each handler, so maintenance and disabled refusals happen before any cap or Gemini call. A refusal replies 429 with `errorKind: "quota_<limit>"`, as today.
- `app/admin/data.ts` (server-only, not a server action file):
  ```ts
  export type AdminPageData = { admin: CurrentUser; userCount: number; users: AdminUserRow[]; invites: InviteRow[] };
  export async function loadAdminPage(): Promise<AdminPageData>; // requireAdminPage() first; every query through dbCall
  ```
- `app/admin/actions.ts` (`"use server"`). Every action calls the admin helper first and re-checks the actor in SQL through the db function.
  ```ts
  export type CreateInviteState =
    | { status: "idle" }
    | { status: "created"; code: string; maxUses: number; expiresAt: string; label: string | null }
    | { status: "error"; message: string };
  export async function createInviteAction(prev: CreateInviteState, form: FormData): Promise<CreateInviteState>;
  //   fields: maxUses (int 1..50, default 1), expiresInDays (int 1..30, default 7), label (optional, trimmed, <= 60 chars)
  //   The code goes back ONLY in this return value: never in a URL, a cookie, a log or the database.
  export async function revokeInviteAction(form: FormData): Promise<void>;       // field inviteId; redirect /admin?notice=invite_revoked | ?error=not_found
  export async function clearInviteLabelAction(form: FormData): Promise<void>;   // field inviteId; /admin?notice=label_cleared | ?error=not_found
  export async function setUserDisabledAction(form: FormData): Promise<void>;    // fields userId, disabled ("1" | "0"); /admin?notice=user_disabled|user_enabled | ?error=not_found
  ```
- `lib/auth/messages.ts` gains `adminMessageFor(kind: "error" | "notice", code: string | undefined): string | null`, with notices `invite_revoked`, `label_cleared`, `user_disabled`, `user_enabled` and errors `not_found`, `invalid_input`. Unknown codes return null.

**ui-builder:**
- `app/admin/page.tsx`: calls `loadAdminPage()`, renders the notice or error through `adminMessageFor`, the user count, the invite list and the user list. A non-admin never reaches it (the helper redirects).
- `components/InviteCreateForm.tsx` (client): `useActionState(createInviteAction, { status: "idle" })`. It shows the code once, with a copy button and the words "This code is shown once. Copy it now." The code lives only in component state.
- Disable, enable, revoke and clear-label are plain `<form action>` buttons. Disable asks for confirmation with a native `<dialog>`, or the button text says exactly what happens. An admin row shows no disable button.
- The invite status and the user's disabled and verified state are shown as text badges, never by colour alone.
- `Nav` shows an "Admin" entry only when `isAdmin` is true.
- Styles go in `app/styles/pages.css`, inside a layer, using tokens only.

**Deviations from this contract (what was built, 30 Nov 2026).**
- **A refused request still spends one burst unit.** Without that, a client sitting at its daily or evaluation cap could retry without limit and each retry would take a database round trip. So such a client is throttled to the burst rate, and `limit: "burst"` can appear for a client that is really at its daily or evaluation cap. The earlier statement that "a refusal refunds every unit taken earlier" is therefore not quite true: it refunds every unit except the burst unit.
- **The three new caps accept `0`**, meaning closed for non-admins. A garbage or negative value falls back to the default. `DAILY_REQUEST_CAP` and `BURST_REQUEST_CAP` are unchanged.
- **Window starts are computed in JS from one `Date`** per call, so the app server's clock picks the window (not `select now()`). Each scope has its own window.
- **A database error midway rolls back** the units taken in that call.
- **Admins are exempt from the three new caps** (per-user evaluations, global evaluations, global requests), and still bound by `DAILY_REQUEST_CAP` and the burst cap. *Amended 1 Dec 2026 at the owner's request: admins are now exempt from `DAILY_REQUEST_CAP` too, and bound only by the burst cap. See CLAUDE.md, `lib/rate-limit.ts`.*
- **`/api/evaluate` creates its session only after the allowance is granted**, so a refused request leaves no empty session.
- **Test-only export `consumeDailyAllowanceAt`** (with `consumeLimitAt` and `refundLimit`) takes a fixed time for the window-boundary tests. Nothing outside the tests should import them. A structure test enforcing that is **not yet written**; it is the one low review finding carried forward, to be added with the Stage 5 tests.
- **`countUsers` and `listUsersForAdmin` take `adminId`**, as the note above says.
- **No-op disable or enable** (the user is already in that state) changes nothing, including `session_version`.
- **Label validation** rejects C1 control, zero-width, bidi, separator and BOM characters.
- **Files built:** `app/admin/page.tsx`, `app/admin/data.ts`, `app/admin/actions.ts`, `lib/auth/admin-forms.ts` (strict form parsing), `adminMessageFor` in `lib/auth/messages.ts`, `countUsers`/`listUsersForAdmin` in `lib/db/admin.ts`, `components/InviteCreateForm.tsx`, and an Admin nav entry (shield icon). The disable button reads "Disable and sign out". The invite code is shown once, only in the server action's return value.
- **Route order:** the three Gemini routes pass the database-read role, and `requireUser` is the first await in each; a structure test pins it.

### 11d. Stage 5 contract (settings, export, deletion, privacy, first-run notice)

**db-builder** (`lib/db/`, `tests/db/`):

```ts
// identity.ts
export type AccountSummary = {
  email: string; emailVerified: boolean; role: Role; createdAt: Date;
  hasPassword: boolean; noticeSeenAt: Date | null;
  methods: Array<{ provider: Provider; createdAt: Date }>;
};
export async function getAccountSummary(userId: string): Promise<AccountSummary | null>;
export async function getPasswordHash(userId: string): Promise<string | null>;  // change-password only

// account.ts
export const EXPORTED_TABLES: readonly string[];                      // sql table names included in the export
export const NOT_EXPORTED: Readonly<Record<string, string>>;          // table name -> reason (rate_buckets, password_reset_tokens, accounts' internal ids if any, ...)
export type AccountExport = {
  formatVersion: 1; exportedAt: string;
  profile: { email: string; emailVerified: boolean; role: Role; createdAt: string;
             signInMethods: Array<{ provider: Provider; linkedAt: string }> };
  sessions: object[]; answers: object[]; feedback: object[]; mistakes: object[];
  vocab: object[]; apiRequests: object[];
};
export async function exportAccount(userId: string): Promise<AccountExport | null>;
// Every statement filters by user_id. Never includes password_hash, token hashes, provider_account_id,
// session_version, rate_buckets or limit_buckets. Rows are camelCased; user_id is dropped from each row.
```
- A db test on `dev`: give a user one row in every user-owned table, delete the account, and expect 0 rows left in every table that has `user_id`, plus no signup tokens for that verified email. A second user's rows must be untouched.
- An export test: the export contains the user's rows and none of a second user's, and none of the excluded fields.

**auth-builder:**
- `app/settings/data.ts` (server-only module): `loadSettingsPage(): Promise<SettingsPageData>`. It calls `requirePageUser()` first, then `getAccountSummary` through `dbCall`.
  `SettingsPageData = { summary: AccountSummary; linkable: Array<"github" | "google"> }`. `linkable` holds the providers that are configured (both env vars set) and not yet linked.
- `app/settings/actions.ts` (`"use server"`). Each action starts with `requirePageUser()`. Plain `<form action>` and redirects, so it works without JavaScript.
  - `startLinkAction(form)`. Field `provider`, either `github` or `google`, and it must be in `linkable`. It sets the sealed `link` cookie (`{ userId, provider }`, 10 minutes) and calls `signIn(provider, { redirectTo: "/settings" })`. The `signIn` callback already redirects to `/settings?linked=<p>` or `?link_error=elsewhere|provider_taken`.
  - `changePasswordAction(form)`. Fields `current`, `password` and `confirm`. Credentials users only; otherwise the result is `invalid_input`.
    1. Take the three login limits, keyed on the account email and the client IP. When a limit is hit, redirect to `?error=rate_limited`.
    2. Verify `current` against `getPasswordHash`. A wrong password goes to `?error=password_wrong`.
    3. Check the password rules and the confirmation, giving `password_rules` or `password_mismatch`.
    4. Hash and save with `setPassword`, which bumps `sv`.
    5. Call `signOut({ redirectTo: "/login?error=password_changed" })`.
  - `deleteAccountAction(form)`. Field `confirmEmail` must equal the account email, compared case-insensitively; otherwise `?error=confirm_mismatch`. Then it calls `deleteAccount`:
    - `last_admin` goes to `?error=last_admin`;
    - `AccountDeleteContention` goes to `?error=try_again`;
    - `deleted` calls `signOut({ redirectTo: "/login?notice=account_deleted" })`.
  - `dismissNoticeAction()`. It calls `markNoticeSeen`, then redirects back. Use a hidden `returnTo` field, which must be a same-origin path from a fixed list (`/`, `/practice`); anything else goes to `/`.
- `GET /api/account/export`. It calls `requireUser` first. Each `dbCall` uses `exportAccount`. The response:
  - `200 application/json`;
  - `Content-Disposition: attachment; filename="ielts-coach-export-<YYYY-MM-DD>.json"`;
  - `Cache-Control: no-store`.
  It is counted against no cap. The log line carries no content.
- `lib/auth/first-run.ts`: `firstRunNoticeNeeded(userId): Promise<boolean>`. It is true when `noticeSeenAt` is null. A database failure returns false, so the notice never blocks the app.
- `lib/auth/messages.ts`:
  - add the notice `account_deleted` ("Your account and all its data were deleted.") to `messageFor`;
  - add `settingsMessageFor(params: { notice?, error?, linked?, link_error? }): { kind: "error" | "notice"; text: string } | null`. Its codes:
    - errors: `rate_limited`, `password_wrong`, `password_rules`, `password_mismatch`, `confirm_mismatch`, `last_admin`, `try_again`, `invalid_input`;
    - link errors: `elsewhere` ("That GitHub/Google account is already linked to a different account here."), `provider_taken` ("You already have a GitHub/Google account linked.");
    - `linked=github|google`.
    Anything unknown returns null.

**ui-builder:**
- `app/settings/page.tsx` has these sections:
  - **Account:** email, a Verified or Unverified badge, member since.
  - **Sign-in methods:** each method with the date it was linked. A "Link Google" or "Link GitHub" button is a form per `linkable` entry. A short line explains that a method can only be linked while signed in. Unlinking and adding a password are not offered (section 15).
  - **Change password:** only when `summary.hasPassword`.
  - **Your data:** a link to `/api/account/export` ("Download all my data (JSON)").
  - **Delete account:** explains that deletion is permanent and immediate, with nothing kept. The person types their email to confirm, then presses a danger button. A last admin sees the `last_admin` message.
  - Links to `/privacy` and `/terms`.
- `components/FirstRunNotice.tsx` is a server-renderable panel. It says:
  - "Every score is an AI estimate, not an official IELTS band, and it has not been calibrated against official IELTS examiners."
  - "Pronunciation is shown only as an indicator, never as a band."
  It has a "Got it" form posting to `dismissNoticeAction` with `returnTo`. The home page and `app/practice/page.tsx` render it when `firstRunNoticeNeeded(user.id)` is true. It must keep `tests/structure/result-labels.test.ts` passing.
- `app/privacy/page.tsx` and `app/terms/page.tsx` are public. They start with a "Draft for review" banner, and they make no claim of legal compliance. Their content:
  - everything in section 6;
  - emails are sent from the owner's Gmail account;
  - data is hosted with Neon (database) and Vercel (app);
  - cookies: the session cookie, the theme cookie, and the short-lived invite and link cookies. There are no analytics and no adverts;
  - deleted data may survive in database backups for a limited time (the provider's restore window is 6 hours; snapshot branches the owner takes may last longer);
  - the daily limits, and that the service can be paused or ended;
  - a contact placeholder, `[Owner: add a contact address]`, for the owner to fill in.
- `Nav` gets a "Settings" entry for signed-in users.
- **Single-user copy sweep:** check every page and component for copy that assumes one user or names the owner, such as "my", a hard-coded name, or "your coach" meaning the owner. Fix it in files ui-builder owns; report anything in other files.

## 11e. Stage 5 as built: deviations

Where the code differs from section 11d, the code is right and this list says how.

- **Export is streamed.** `GET /api/account/export` sends compact JSON through `lib/auth/export-stream.ts` rather than building one large string. It has a per-user limit, `export_user`, 5 an hour, kept in `limit_buckets`.
- **Export works during maintenance** (`USERS_ENABLED=0`): the route calls `requireUser(log, { allowMaintenance: true })`, and it is the only caller of that option. Disabled and ended accounts are still refused. This is a deliberate choice.
- **Explicit column allow-lists** in `lib/db/account.ts`: `EXPORTED_COLUMNS` and `EXCLUDED_COLUMNS` (with `EXPORTED_TABLES` and `NOT_EXPORTED`). A new column is not exported until it is listed, and a test fails until it is classified. `feedback.rawJson` is kept, because the filler and repetition notes, grammar counts and pronunciation issues live only there. `answers.clientToken` is excluded.
- **Change password order:** rules, then login limits (a budget shared with `/login`), then verify the current password, then `setPasswordIfUnchanged`, then sign out everywhere. Section 11d put limits before rules; the built order is intentional, so that rules give no oracle on the current password and a typo spends no login attempt. `setPasswordIfUnchanged` is one statement: it bumps `sv`, deletes outstanding reset tokens, and a concurrent change gives `try_again` with no sign-out.
- **First-run notice** (`components/FirstRunNotice.tsx`, on home and `/practice`) is dismissed through `users.notice_seen_at`, read by one query, `getNoticeSeenAt`.
- **`loadSettingsPage`** redirects to `/auth/end?reason=ended` if the account vanished.
- **Interfaces added** beyond section 11: in `lib/db/identity.ts`, `getAccountSummary`, `getPasswordHash`, `setPasswordIfUnchanged` and `getNoticeSeenAt`; in `lib/db/account.ts`, `exportAccount`, `EXPORTED_COLUMNS`, `EXCLUDED_COLUMNS`. Files: `app/settings/{page.tsx,data.ts,actions.ts}`, `app/api/account/export/route.ts`, `lib/auth/{settings-forms,first-run,export-stream}.ts`, and `settingsMessageFor` and `account_deleted` in `lib/auth/messages.ts`.
- **`/privacy` and `/terms`** are public drafts marked "Draft for review". They hold owner placeholders for the contact address and for what Google's Gemini plan terms allow. **Do not invite anyone until the second is filled in.**
- **Navigation:** the sidebar now needs the window at least 48rem wide, 38rem tall and 608px tall (rem and px both). The 38rem and 608px figures are arithmetic from the CSS, not measured.
- **Recorded, not built:** showing which GitHub or Google account was linked (needs a migration); requiring the current password to delete.

## 12. Env vars (names only; values are set by the owner)

| Name | Stage | Notes |
|---|---|---|
| `SIGNUP_MODE` | 3 | `closed` (default) or `invite`. `open` behaves as `closed`. |
| `USERS_ENABLED` | 3 (read by the session helpers) | `0` puts the app in maintenance for non-admins. Unset or any other value means on. |
| `USER_DAILY_EVAL_CAP` | 4 | default 10. Non-admin, `/api/evaluate` only. `0` closes it for non-admins; garbage or negative falls back to the default. |
| `GLOBAL_DAILY_EVAL_CAP` | 4 | default 60. All non-admin users together, evaluate only. `0` closes it. |
| `GLOBAL_DAILY_REQUEST_CAP` | 4 | default 150. All non-admin users together, every Gemini request. `0` closes it. |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | 3 | Google OAuth client |
| `APP_BASE_URL` | 3 | absolute base for links in emails; must be https in production or no link is sent |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | 3 | Gmail SMTP through the built-in sender. The app password needs 2-Step Verification. Both must be set, or email is unavailable. |
| (Stage 5) | 5 | No new env vars. The export limit (`export_user`, 5 an hour) is a constant, not a variable. |
| `ALLOWED_GITHUB_IDS`, `ALLOWED_EMAILS` | 3 | **retired**. No code on `multi-user` reads them and they are removed from `.env.example`. `main` still reads them, so leave them set in Vercel until Stage 3 merges, then delete them. |

## 13. Ownership changes from `.claude/agents/`

auth-builder also takes the following, by owner's decision 9:
- the user-resolution lines in the 17 route and page call sites;
- the sanitising of `detail:` in those routes;
- the session read in `app/layout.tsx`;
- `actions.ts` files under `app/settings/` and `app/admin/`;
- `app/auth/end/`;
- `app/api/account/`.

ui-builder keeps all markup and styles in those folders.

## 14. Deploy ordering and rollback (expanded in Stage 6)

- **The owner-link script must be run and verified against production before the Stage 3 code is merged.** Otherwise your next sign-in is a "new account in closed mode" and is refused. Recovery would then be the SQL in `DEPLOY.md`.
- The order is: snapshot, migrate, link and verify (dry run), set env vars, merge, sign in.
- **Apply `0008` only with `npm run db:migrate`**, which runs it in one transaction. Never paste it statement by statement into the Neon SQL editor: it drops the old unique email index before it creates the two new ones, so a partial run leaves the table with no email index.
- **`scripts/link-owner-account.mts` and `DATABASE_URL`.** The script uses a `DATABASE_URL` already set in the shell in preference to `.env.local`, because `process.loadEnvFile` does not override an existing variable. An exported but **empty** `DATABASE_URL` also wins, and the script then fails. So for production the owner sets `DATABASE_URL` in the shell and must check the endpoint the dry run prints before running `--apply`. Do not run `--apply` against `dev`: the database tests fail if `dev` holds an enabled admin they did not create (`CLAUDE.md`, Commands).
- **Between applying `0008` to production and merging Stage 3, do not change the GitHub email or `ALLOWED_EMAILS`.** The legacy `ensureUser` has no unique email index left to stop it creating a duplicate row.
- **Rollback after Stage 3 is the kill switches, not a code revert to pre-Stage-3 `main`** (approval item E).

## 15. Not in scope (recorded)

- `SIGNUP_MODE=open`.
- Unlinking a sign-in method.
- Adding a password to an OAuth-only account.
- Changing your email.
- A per-user time zone. `APP_TIME_ZONE` stays Kuala Lumpur for everyone, which drives "today" and the streak.
- Guest mode.
- Showing which GitHub or Google account was linked. It needs a stored display handle, which is a migration.
- Re-entering the password to delete an account. Typing the email guards against a mistake, not against someone holding the session.
