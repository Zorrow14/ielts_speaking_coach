TASK: Make the IELTS Speaking Coach properly responsive across phones, tablets,
laptops and large monitors, and prove it with measurements, not guesses.

Read CLAUDE.md (especially "Design system", "Redesign stages: what has
evidence", and "Known limitations"), UI_CHECKLIST.md and the project-rules skill.
Use the subagents in .claude/agents/ per ORCHESTRATOR_PROMPT.md (ui-builder and
test-writer; security-reviewer on the diff). Work on a new branch
`responsive-pass` off current main. One stage at a time; STOP at each STOP; run
`npm run lint && npm run typecheck && npm run test` before calling a stage done;
commit after each working step.

HARD LIMITS
- No new CSS framework or UI library. Stay in the existing design system: tokens
  in tokens.css, rules inside @layer, BEM names, existing primitives.
- No new dependency without asking me. If a browser-automation tool is needed
  for measurement, ask first (Playwright as a devDependency is the likely ask).
- NEVER add an authentication bypass, test login route or debug backdoor to see
  signed-in pages. Use one of: rendering components with fixture data (as was
  done for ResultCard), or a Playwright storage state that I create by signing in
  myself on `dev`, kept in a gitignored file that is never committed.
- Do not touch production, Vercel settings or the database. No migrations.
- Do not weaken any existing test. Keep the contrast, form-label, class-name,
  design-token and result-label tests passing.
- Keep every existing rule: 44px tap targets, one focus ring, state never by
  colour alone, native elements first, reduced motion respected, no localStorage
  for app data.

STAGE 0 - AUDIT, read only, then STOP
1. Read every page and component and list, per route, how its layout adapts:
   /login, /, practise (parts 1-3, recording dock, level meter, prep ring),
   results, history and history detail, progress (Chart.js charts and the
   expandable data table), mistakes, vocabulary and review, weekly, error and
   not-found pages, the More sheet and dialogs.
2. Search the CSS and TSX for the usual responsive failures and report each hit
   with file and line:
   - 100vh or vh used for full-height layouts (iOS Safari toolbars; should use
     dvh/svh with a fallback)
   - inputs, selects and textareas below 16px font size (iOS Safari zooms the
     page on focus)
   - fixed widths or heights in px that can overflow below 360px
   - flex/grid children missing min-width: 0, and long strings (emails, IDs,
     transcripts, URLs) without overflow-wrap handling
   - tables or wide content without a scroll container
   - Chart.js options: responsive, maintainAspectRatio, resize on rotation
   - hover-only styles not guarded by (hover: hover)
   - sticky or fixed bars with no scroll-padding or bottom safe-area spacing, and
     what happens to them when the on-screen keyboard opens
   - the 36px segmented control options (a known shortfall against 44px)
   - viewport meta: confirm it does NOT block zoom (no maximum-scale or
     user-scalable=no)
   - layout switches that depend on a pair of conditions (sidebar at 48rem wide
     AND 35rem tall) and anywhere the pair is not used consistently
3. Define the device matrix and say which sizes you can measure here and which
   need a real device:
   widths 320, 360, 390, 430, 600, 768, 820, 1024, 1280, 1440, 1920 and 2560;
   phone landscape (about 844x390 and 667x375); browser text size increased
   (200% zoom and larger default font); iPhone Safari, Android Chrome, iPad,
   desktop Chrome and Firefox.
4. Report the findings ranked by severity, a plan per stage, and disagreements.

STAGE 1 - TARGETS, written to RESPONSIVE_PLAN.md, then STOP
Write down, with reasons:
- Pass criteria that are measurable: zero horizontal overflow
  (documentElement.scrollWidth <= clientWidth) at every width in the matrix on
  every route; every interactive target >= 44px including the segmented control;
  inputs >= 16px; no content hidden behind a fixed bar or the keyboard; charts
  resize on rotation; readable at 200% zoom with no loss of function; the
  sidebar never scrolls and the bottom bar never covers content.
- Layout rules for each class of device: phone, large phone/small tablet, tablet
  portrait, tablet landscape and laptop, wide desktop (including a maximum
  content width and readable line length on 1920 and 2560). Prefer container
  queries and fluid clamp() values over adding more media-query breakpoints.
- How measurement will work: static previews of compiled CSS and fixture pages,
  structure tests that read the source, and, only if I approve, Playwright with
  a storage state I create myself.

STAGE 2 - FIXES, then STOP
Fix the issues from the audit in severity order, using tokens and the existing
layers. Typical changes: dvh/svh with fallback, 16px inputs, min-width: 0 and
overflow-wrap where needed, scroll containers for wide tables, 44px segmented
options (check the narrow sidebar), (hover: hover) guards, safe-area and
scroll-padding fixes, a max content width for very wide screens, chart resize
handling. Do not redesign; change as little as each fix needs. After each group
of changes show before/after evidence (screenshots or measured numbers) at the
widths affected.

STAGE 3 - GUARDS THAT STAY, then STOP
Add structure tests (read the source, assert a property for every file, so they
catch future regressions) that fail when:
- a stylesheet uses 100vh without a dvh/svh alternative
- a form control's font size resolves below 1rem
- the viewport meta blocks zoom
- an interactive element's tap-target rule is below var(--tap-min)
- a table is rendered without a scroll container
- a media query that chooses between the sidebar and bottom bar does not use the
  same pair of conditions
Each test must be able to fail: show me that it fails on a deliberate break, then
revert the break. If Playwright was approved, add an overflow sweep over the
matrix for every route that can render without sign-in or with fixture data.

STAGE 4 - MEASUREMENT AND CHECKLIST, then STOP
1. Run the sweep or previews across the whole matrix and list any remaining
   failure honestly. Do not mark anything as verified that you did not measure.
2. Update UI_CHECKLIST.md with the exact steps I should run by hand on a real
   iPhone, an Android phone, an iPad and a laptop, including: the level meter on
   iPhone Safari (CLAUDE.md says it is not confirmed), typing in the vocabulary
   search with the keyboard open, rotating during a recording, and 200% zoom.
3. Update CLAUDE.md's "Redesign stages: what has evidence" table so each stage
   states only what was measured and what remains for a human. Update the test
   count to a real run.

STAGE 5 - DEPLOY PLAN, written down, NOT executed
Add to DEPLOY.md: merge steps, confirm the Vercel build and schema gate pass,
run `npm run smoke -- <url>`, then the manual device checklist. This change has
no migration, so rollback is reverting the merge commit.