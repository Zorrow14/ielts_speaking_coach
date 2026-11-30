---
name: project-rules
description: Non-negotiable rules for the IELTS Speaking Coach. Load before writing or reviewing any code, schema, route or UI in this repo.
---

# Project rules (never break these)

## Data
- Every table holding a user's data has `user_id` with ON DELETE CASCADE, and every query on it filters by `user_id` in the WHERE clause, never in a later check. The only tables without `user_id` are `invites`, `signup_tokens` and `limit_buckets` (MULTI_USER.md §9). Identity and admin lookups in `lib/db/identity.ts`, `admin.ts` and `invites.ts` return identity or admin fields only, never practice data.
- Schema changes are migrations only (`npm run db:generate`), additive, numbered on top of current `main`. Never edit an applied migration. Never hand-write a journal entry.
- Only `db-builder` runs `db:generate`. Nobody touches the production Neon branch. Tests and writes go to `dev` only.
- Store transcripts and feedback only. Never save or log audio, transcripts, prompts, emails, tokens, invite codes or passwords.

## Server
- Gemini is called only from `lib/gemini/`, server side, `store: false`. Never from the browser.
- Every `await` in a route sits inside the `try`. Reply with `errorResponse()`; never return a stack.
- Wrap database calls with `dbCall()` so a failure is a classified 503, not a bare 500.
- Caps are atomic: one `insert ... on conflict do update ... where used < cap`. Never read-then-write.
- `scripts/*.mts` run on Node type stripping: files in `lib/` they import may only use `import type` for other `lib` files.

## Scores
- Every score carries "AI estimate, not an official IELTS band". Pronunciation is an indicator with a confidence badge and never a band.
- The headline overall is the core overall (fluency, lexical, grammar). A null core shows nothing: never zero, never the other number.

## UI
- No raw colours outside `app/styles/tokens.css`. Every CSS rule sits inside an `@layer`. BEM class names, and every className in TSX needs a rule.
- Tap targets 44px, one focus ring, state never by colour alone, native elements first.
- No localStorage or sessionStorage for app data.

## Process
- `npm run lint && npm run typecheck && npm run test` must pass before any stage is called done.
- Never weaken or delete a test to make new code pass. Never add a dependency without asking the owner.
- Never print or commit `.env*` or a connection string.
