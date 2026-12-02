# RESPONSIVE_PLAN.md (Stage 1 of RESPONSIVE_TASK.md)

Status: plan only. Nothing here has been built or measured. Every number marked
**arithmetic** is computed from CSS values, never from a browser. **[measure]** means
Stage 2/4 must measure it before it is believed. Stage 0 findings are the input; file:line
refers to branch `responsive-pass` as audited.

## 0. Owner decisions (fixed, not re-opened here)

1. The sidebar/bottom-bar pair stays `38rem AND 608px` tall (plus `48rem` wide). The task
   file's 35rem is wrong; an existing test forbids it. This pair is the only
   sidebar/bottom-bar switch.
2. Playwright is approved as a devDependency: the `playwright` library, not
   `@playwright/test`. The repo stays on `node:test`. Browsers: Chromium, WebKit, Firefox.
   Source: the owner's reply on 2 Dec 2026 ("2. Okay") to the Stage 0 question about
   Playwright with Chromium, WebKit and Firefox. That approval covers the dependency only;
   every safety control in D-v is a condition of using it.
3. Reading pages keep `--content-max: 44rem`. Only the data pages (progress, weekly,
   mistakes) get a wider maximum, and only after the table row-label fix lands.
4. The tap-target guard covers an explicit class list only: `.button` and its variants,
   `.icon-button`, `.chip`, `.segmented__option`, `.disclosure > summary`, `.nav__link`,
   `.nav__tab`, `.nav__brand`, `.error-ref__code`, `.settings-links a`.
5. Dead CSS (`.toast*`, `.tab`/`.tabs`, `.shell--centred`) is removed only if a fix needs it
   removed. Otherwise it stays and is recorded in section F.

Needs a decision from the owner (one new ask, section D-ii): adding `esbuild` as an
explicit devDependency (constraints in D-v item 8), or accepting the fallback described there.

No sweep script is run until the controls in section D-v are implemented and reviewed.

## A. Pass criteria (each is a measurement with a threshold)

All sweeps run in both themes (`data-theme` light and dark). Chromium for everything;
WebKit and Firefox for the subset in the matrix note. "Measurable route" means public
routes on a local build, plus fixture pages for signed-in components, plus the optional
owner storage-state sweep (section D).

**Matrix.**
- Widths: 320, 360, 390, 430, 600, 768, 820, 1024, 1280, 1440, 1920, 2560. Height 800.
- Height probes for the sidebar band edges, at widths of at least 768:
  600 (must be bottom bar), 607, 608, 640, 704, 768, 900.
- Phone landscape: 844x390 and 667x375.
- WebKit and Firefox run: 320, 390, 768, 1280, 844x390.
- WebKit in Playwright approximates Safari's layout engine. It is not iOS Safari's chrome,
  keyboard or notch.

| # | Criterion | Exact measurement | Threshold | Where measured |
|---|---|---|---|---|
| A1 | No horizontal overflow | `document.documentElement.scrollWidth <= document.documentElement.clientWidth` after load and after `networkidle`. | Pass at every matrix cell, every measurable route. | Playwright |
| A1b | Nothing pokes out of its box (A1 misses overflow that stays inside the page) | For every element matching `.badge, .tag, .button, .chip, .status, .delta, .error-ref__code, .estimate-note, h1, h2, h3, h4, p`, `getBoundingClientRect().right <= nearest ancestor .card/.result/.criterion/.indicator/.dock/.login__card right + 0.5`. Skip elements inside `.table-scroll`. | 0 violations. Catches the pronunciation badge, the ghost links on `/login` and the streak card. | Playwright |
| A2 | Tap targets (decision-4 list) | For each element matched by the list, `getBoundingClientRect()` width and height. The hit area for `.segmented__option` is the `<input>` overlay (`position:absolute; inset:0`), measured as that input's rect. Inline text links are out of scope by decision 4. | Height >= 44 and width >= 44, tolerance 0. This includes the segmented control in the sheet and in the narrow sidebar. | Playwright; Stage 3 source guard |
| A3 | Inputs >= 16px | `getComputedStyle(el).fontSize` for every `input, select, textarea` that is not `type=hidden|radio|checkbox`. Rerun under the 20px and 24px default font cell (A7). | >= 16px in every state. | Playwright; Stage 3 source guard |
| A4 | Nothing hidden behind a fixed bar | (a) After `scrollTo(bottom)`, the bottom of the last element in `main` is <= the top of `.nav` (bottom-bar layout) with at most 0.5px slack. (b) For every focusable element, call `focus()` then `elementFromPoint` at its centre; the result must be the element or a descendant, never `.nav`, `.dock` or `.dialog`. (c) Same with `scrollIntoView({block:"end"})`. | 0 failures at every bottom-bar cell. | Playwright |
| A4b | Nothing hidden behind the on-screen keyboard | Not measurable in a desktop browser. Playwright cannot open an on-screen keyboard or change the visual viewport. | **Device-only** (section D-iv). The plan supplies `scroll-padding-bottom` so the browser's own focus scroll clears the bar. | Real iPhone and Android |
| A5 | Charts resize on rotation | Hydrated page: size 390x844, wait for the first draw, then 844x390, then 390x844. After each change, within 1000 ms: `canvas.clientWidth === container.clientWidth +/- 1` and `canvas.width === Math.round(canvas.clientWidth * devicePixelRatio) +/- 1`. | Pass for all three `.chart` canvases. Only possible with a hydrated bundle (section D-ii fallback). | Playwright, storage-state sweep or esbuild fixture |
| A6 | 200% zoom | Emulated as half the CSS width: 1280→640, 1024→512, 768→384, 640→320, each at half the original height. Run A1, A1b, A2 (CSS px are unchanged by zoom), A4 and the sidebar check A8 in those cells. Also 400%: 1280→320. | All pass. Function is checked by clicking the main control on each **fixture page only** (never on a real route, see D-v item 5). | Playwright |
| A7 | Large default font (20px and 24px) | Firefox: `firefoxUserPrefs: { "font.size.variable.x-western": 20 | 24 }`. Chromium: a temp profile (an `fs.mkdtemp` folder, deleted afterwards, D-v item 6) with a `Preferences` file with `webkit.webprefs.fonts` standard size. If the headless profile cannot set it, this row is **device-only** and recorded as such. Run A1, A1b, A2, A3, A4, A8, A9 and the dock criterion (A10). Both `rem` and `px` clauses in the nav query matter here (`shell.css:30-37`). | All pass, or the unsupported browser is named. | Playwright (if the pref works), else device |
| A8 | Sidebar never scrolls or clips | At every sidebar cell, including the admin worst case (a fixture `Nav` with `isAdmin`): `.nav__sidebar.scrollHeight <= .nav__sidebar.clientHeight` and the bottom of its last child (Sign out) <= its `clientHeight`. At the height probes 607/608: the sidebar must be absent below 608 and complete at 608. | 0 violations. 608 arithmetic after the fixes: see C-G2. | Playwright |
| A9 | Bottom bar never covers content | Bottom-bar cells: `.nav` height equals `4rem + env(safe-area-inset-bottom) + 1px`. `main`'s computed `padding-bottom` of its container (`.app__content`) >= that height. Last element clear of the bar (A4a). | Pass at every bottom-bar cell, including 844x390 and 667x375. | Playwright |
| A10 | Dock leaves the question readable | Practice fixture with the dock in its stuck state and, separately, in its recording state. Measure the visible part of `.question-sheet` (parts 1 and 3) or `.cue-card` (part 2) above the dock: `visible = min(question.bottom, dock.top, nav.top) - max(question.top, 0)`, at `scrollY = 0` and at the scroll position where the dock first sticks. | **>= 96px** visible in 844x390, 667x375, 320x568 (also at 320x460 to simulate Safari toolbars), and 360x640. 96px is arithmetic for the eyebrow (about 18px) plus two lines of the 28px serif at 1.35 leading (about 76px). | Playwright (fixture) |
| A11 | No regression of tokens and tests | `npm run lint && npm run typecheck && npm run test`. | Green. Existing contrast, form-label, class-name, design-token and result-label tests untouched. | node:test |

Not claimed by this plan: keyboard-with-bar behaviour, the notch value on real hardware,
the Safari dynamic toolbar, iPad touch hover, rotation during an actual recording (D-iv).

## B. Layout rules per device class

Principles. Use container queries and `clamp()` rather than new viewport breakpoints.
Reason: the sidebar takes 232px (14.5rem) at 48rem and above, so a viewport query at 40rem or
64rem measures space the content does not have (home grid, result criteria). A viewport query
below 48rem is a safe proxy because no sidebar exists there. A viewport query at 48rem or
above is a bug candidate.

**Container.** `.shell` becomes `container: page / inline-size` (shell.css `.shell`). Reason: it
is the single content column, so every page query measures real content width. Risk to
verify **[measure]**: `inline-size` containment also applies layout containment, so
`position:absolute` descendants (the `.visually-hidden` helper) become relative to `.shell`.
Nothing inside `.shell` is `position:fixed`, and the `.dock` is `sticky`, which is
unaffected. `.segmented` and `.filter-panel__group` already use the same mechanism. The
result card becomes a second container (`.result`, `container: result / inline-size`).

**Viewport queries that become container queries**
- `home.css:44` `@media (min-width: 40rem)` for `.home__grid` becomes `@container page (min-width: 37rem)`.
  Reason (arithmetic): the streak card needs about 225px inner width, which means about 579px
  content width at 2fr/3fr; 37rem is 592px. At 768 with the sidebar the content is 472px, so
  it stays one column. At 640-767 without a sidebar the content is 608px, so two columns.
- `home.css:126` and `home.css:140` `@media (min-width: 64rem)` for `.part-list` and `.part-card`
  become `@container page (min-width: 39rem)`. 39rem = 624px, which sits below the 640px
  content width at every wide viewport and leaves 16px for fractional zoom, so it does not flip
  at 1024 where the content is exactly 640px.
- `practice.css:859` `@media (min-width: 40rem)` for `.criteria` becomes
  `@container result (min-width: 34rem)`. Reason (arithmetic): two columns need about 266px
  each (the indicator badge is about 232px plus 32px padding) = 544px = 34rem.

**Queries that stay as they are** (viewport-based, all below 48rem or about a single control
or height): `pages.css:113` (30rem charts), `home.css:188` (30rem), `practice.css:94`,
`practice.css:1292` (30rem), `pages.css:138` (40rem, `.filters-form`; check whether the class
is used before touching it).

**Max widths.** Reading pages: `--content-max` unchanged at 44rem (704px, 640px text) on
purpose: 640px at 16px is about 75-85 characters, inside the 45-90 range, and the IELTS task is
one-column reading. Data pages: a new token `--content-max-data: 64rem` (1024px, 960px
content) in `tokens.css`, applied by a modifier `.shell--data` on progress, weekly and
mistakes. Reason: the progress "Every answer" table has 10 nowrap columns (about 750px,
**arithmetic from header text**), which scrolls inside a 592px card and fits in about 912px.
Chart plots also gain width. Running prose inside `.shell--data` is capped at
`max-width: 70ch` so lines stay readable. The wider max lands in the commit after the
row-label fix (C-G5).

| Class | Width / height | Rules |
|---|---|---|
| Phone | 320-429 | Bottom bar. One column everywhere. Cards 16px page padding. Buttons may wrap their label (C-G1). The result criteria stay one column, the badge wraps. The compact dock is used while recording. Data tables scroll inside `.table-scroll`, but the first numeric column must start inside the card (A-row labels wrap, C-G5). Segmented options 44px. |
| Large phone / small tablet | 430-767 | Bottom bar. Home grid two columns at content >= 592px (viewport >= about 624px). Criteria two columns when the result is >= 544px (about 640px viewport and up). Part list stays one column. |
| Tablet portrait | 768-1023 | Sidebar (232px). Content is 472-760px. Home grid is one column until 592px of content (about 875px viewport), then two. Criteria one column until the result card is 544px (about 890px viewport). `.shell` padding 32px. Dock not sticky. |
| Tablet landscape and laptop | 1024-1439 | Sidebar. Content 640px (reading) or up to 960px (data pages). Part list three columns on home (content >= 624px). Sidebar height bands tighten at 768/704px height as today (`shell.css:346-387`). |
| Wide | 1440+, including 1920 and 2560 | Reading pages: a 640px text column centred in the area right of the sidebar. Large side margins are intended; there is no root font scaling. Data pages: 960px content. No multi-column rewrite of history or progress; out of scope. |
| Phone landscape | height <= 607.98px or <= 37.99rem (844x390, 667x375) | Bottom bar (same pair). `.shell` side padding keeps the notch inset on both sides (C-G1). Idle dock becomes a compact row (disc 3.5rem beside the label, short visible hint "Audio is never saved.", padding 12px); estimated height **arithmetic**: 24 + 56 + 8 about 88px, so the question keeps about 375 − 93 − 88 = 194px at 667x375. Recording dock unchanged (about 110-120px). Chart height `min(18rem, 60dvh)` with a floor of 12rem. More sheet becomes a two-column list. |

The 320x568 portrait phone also satisfies `max-height: 607.98px`. It therefore gets the compact
dock and the compact sheet, which is intended.

## C. Fix list in severity order, grouped for Stage 2

Each group ends with a commit and a before/after sweep run on the affected cells. "Before" is
taken from the same sweep run on the untouched CSS in Stage 2's first step. Reasons come from
the Stage 0 audit and the second auditor's verified findings.

### G1. Safe area, wrapping and narrow-phone overflow (HIGH)

1. **Safe-area padding lost at 48rem+** (`shell.css:84-88`, High). The shorthand `padding: space-7 space-6` replaces
   `padding-left/right: max(space-4, env(safe-area-inset-*))` at `shell.css:77-78`.
   Smallest change: in `.shell` declare `--shell-pad: var(--space-4)` (a runtime custom
   property declared on the element, like `--offset`); the 48rem query sets only
   `--shell-pad: var(--space-6)` and `padding-block`. Then
   `padding-left: max(var(--shell-pad), env(safe-area-inset-left))`, and the same on the right.
   Affects: 844x390 landscape on a notched phone (bottom-bar layout, 768px and wider).
   Measured by: `Emulation.setSafeAreaInsetsOverride` in Chromium (if the pinned Chromium has
   it), assert computed `padding-left >= 47px` at 844x390; otherwise device-only.
   Source guard: section E-8 (no `padding:` shorthand on `.shell` after the inset rule).
2. **Nowrap buttons overflow** (`components.css:32`, High at 320, lower at 360).
   Affected: "Continue with Google/GitHub" (`ProviderButtons.tsx:23`, about 53px over at 320 and
   about 15px at 360), "Have an invite? Create an account" and "Already have an account?
   Sign in" (`home.css:305-308`), "Show all N answers as a table" (`ProgressCharts.tsx:525`),
   "Download all my data (JSON)" (`settings/page.tsx:199`) and "Change password and sign out"
   (`settings/page.tsx:182`).
   Smallest change: `white-space: normal` on `.button`, with `text-align: center` and
   `text-wrap: balance`. Keep `min-height: var(--tap-min)`. Reason: a one-line button that wraps
   to two lines is a legible result, and an overflowing label is not. Check that no icon-less
   short label wraps at 390 and above (the sweep records button heights and flags any
   `.button` over 56px at widths >= 390).
   Measured by: A1b at 320, 360, 390 on `/login`, `/signup`, and the fixtures for settings and progress.
3. **`.field { flex: 1 1 8rem }` inside column forms** (`components.css:206`; used by `.auth-form`
   `home.css:288-298`, `.settings-form` `pages.css:336`, `.save-phrase` `practice.css:1212`; Medium,
   measure). In a column flex container the 8rem basis acts as a height, about 128px, so a field
   may be about 56px taller than its content. Smallest change: `flex: none` for `.field` in those
   three containers. Row contexts (`.invite-form__fields`, `.filters-form`) keep the basis.
   Measured by: each `.field` height equals label + input (about 67px) +/- 2px on `/login`.
4. **Compact recording dock at 320px** (`practice.css:512-520`, Medium, measure). The status column
   gets about 45px for an 80px "Recording" badge. Smallest change after measuring: with
   `white-space: normal` the Stop button can wrap; if the badge still collides, move Stop to
   its own grid row below the status for container widths under 22rem. Measured by A1b on the
   recording fixture at 320 and 360.
5. **Score-hero facts and the pronunciation badge** (`practice.css:824-827`, `components.css:642-657`,
   Medium). Add `flex-wrap: wrap` to `.score-hero__facts` and `white-space: normal` to the badge inside
   `.criterion__head`. Measured by A1b on the result fixture at 320 (arithmetic: about 8px and
   about 28px over).

### G2. Tap targets and the sidebar arithmetic (MEDIUM)

1. **Segmented options 36px** (`components.css:395-402`). `.segmented__option span { min-height: var(--tap-min); }`.
   This is the known fix from `UI_CHECKLIST.md`. Affects: the theme switch in the sheet and
   sidebar, and the Part and Source filters. The `@container (max-width: 17rem)` block
   (`components.css:424-432`) also needs `min-height` kept, not reduced.
2. **`.nav__brand`** is about 35.9px in the very-short sidebar band (`shell.css:371`: 27.9 plus 4 plus 4,
   **arithmetic**). Add `min-height: var(--tap-min)` to `.nav__brand` in `shell.css`, and remove the
   padding reduction at line 371.
3. **Redo the arithmetic in `shell.css:13-22`** (a comment, but a contract):
   - Segmented 44px adds 3.6px to the stacked sidebar option (40.4 to 44): 581.3 to 584.9.
   - Brand at 44px adds 8.1px in the tightest band: 584.9 to 593.0.
   - With the existing 24px safety margin that needs 617.0px, which is above the 608px floor.
   - The floor stays (decision 1), so recover space in the tightest band only: sidebar
     `padding-block` from `space-2` to `space-1` saves 8px, giving 585.0px and a 23px margin to
     608 (**arithmetic**).
   - Measured by A8 at heights 608 and 640 with an admin fixture: no scroll, Sign out fully visible.
   - The existing test that checks bands carry rem and px clauses must be re-run. Any edit to
     it is **additive only**: every query form it rejects today stays rejected, and no existing
     assertion is loosened or removed. The diff of that test file is reviewed (security-reviewer
     and the owner) before the stage is called done.
4. **0.01rem gap between `47.99rem` and `48rem`** (all pair queries): a fractional width (browser zoom,
   `767.9px`) matches neither query. **Decision: no rewrite.** The `not all` complement form is
   dropped, because it would rewrite the existing tests that read the clause strings. The gap
   stays and is recorded in section F as low and accepted.

### G3. Container queries (MEDIUM, High for home)

Implement the three conversions in section B: `.home__grid` (`home.css:44`), `.part-list` and
`.part-card` (`home.css:126, 140`), `.criteria` (`practice.css:859`). Add `.shell` and `.result`
as containers. Affects 768-875px (home) and 768-890px (result) with the sidebar. Measured by:
A1b on the home fixture at 768, 820, 1024; on the result fixture at 768, 820, 1024; plus an
assertion that the streak text column is not narrower than its min-content.

### G4. Dock, landscape, sheet and scroll padding (HIGH for landscape)

1. **Idle dock in short windows** (`practice.css:294-331`, High). Inside the existing height clauses
   (`max-height: 37.99rem`, `607.98px`) only, not the 48rem clause: idle `.dock` becomes
   `flex-direction: row`, padding `space-3 space-4`, and the record button's disc becomes `3.5rem`.
   The long hint is replaced by a **short visible** version, for example "Audio is never saved."
   (one line, `--text-xs`, beside the button); it is not moved to screen-reader-only text. Reason:
   the privacy statement must stay visible to everyone at the moment of recording. The full text
   stays in tall windows. The compact version adds about 16px, so the estimated dock height is
   about 88-104px (**arithmetic**), still inside A10's 96px question minimum at 667x375
   (375 − 93 − 104 = 178px). Sticky stays,
   because the compact dock leaves enough room by A10. If A10 still fails at 320x460, the
   fallback is `position: static` for the idle dock in short windows (not sticky), and sticky only
   while recording.
   Measured by A10 at 844x390, 667x375, 320x568, 320x460, 360x640.
2. **Scroll padding** (Medium). New tokens in `tokens.css`: `--bottom-bar-space:
   calc(var(--bottom-nav-height) + env(safe-area-inset-bottom) + 1px)` and
   `--dock-offset: calc(var(--bottom-bar-space) + var(--space-2))`. The dock's `bottom` uses
   `--dock-offset` instead of repeating the calc (`practice.css:327`). `.app__content`
   padding uses `--bottom-bar-space` (`shell.css:55-57`), fixing the 1px shortfall. In the
   bottom-bar layout only: `html { scroll-padding-bottom: calc(var(--bottom-bar-space) + var(--space-3)); }`.
   Reason: a browser scrolling a focused input into view then keeps it above the fixed bar.
   No dock term is needed because the practice stage with the dock has no text fields (the
   fields appear in the result stage, where the dock is unmounted). Note: `env()` inside a
   custom property is allowed.
   Measured: A4b is device-only; Playwright checks the property is applied and A4(b) passes.
3. **More sheet in short windows** (`components.css:865-878`, Medium). Content is about 500-550px
   (**arithmetic estimate**) against a 326px maximum at 390px height. In the same height clauses:
   `.more-sheet__list` becomes a two-column grid, the theme and sign-out sections share one row,
   and the `Theme` label is visually hidden. Target about 230-260px. Measured by: sheet
   `scrollHeight <= clientHeight` at 667x375 with an admin fixture (5 links).

### G5. Tables, data pages and charts (MEDIUM)

1. **Table row labels** (`components.css:1057-1063`, `progress/page.tsx:30`, `weekly/page.tsx:31`). Keep the
   numeric `td` nowrap but allow `tbody th` to wrap: `.data-table tbody th { white-space: normal;
   min-width: 9rem; }` (9rem is arithmetic for about 3 lines at 14px of the longest label).
   Reason: the nowrap 280px "Overall (fluency, vocabulary, grammar)" label pushes every number
   off screen at 360px, and the weekly table (about 730px, **arithmetic**) scrolls even at 1280.
   Measured by: at 360, the first numeric cell's left edge is inside the viewport (< `clientWidth`);
   at 768 and above, the weekly `.table-scroll` has `scrollWidth <= clientWidth`.
2. **Wider data pages** (after step 1). Add `--content-max-data: 64rem` to `tokens.css`, `.shell--data`
   (`max-width: var(--content-max-data)` with `p { max-width: 70ch }`) in `shell.css`, and the class
   on `app/progress/page.tsx`, `app/weekly/page.tsx`, `app/mistakes/page.tsx` and their `loading.tsx`
   (ownership: those paths are outside the builder's usual list, so Stage 2 asks first).
   Measured: content width 960px at 1440, 1920, 2560; A1 and A1b everywhere; line length of the
   longest `.muted` paragraph <= 70ch.
3. **Chart heights and legend** (`pages.css:101-121`, `ProgressCharts.tsx:271-305`, Medium, measure).
   `.chart { height: min(18rem, 60dvh) }` with `min-height: 12rem` (and the short variant
   `min(12rem, 45dvh)`, floor 9rem), so a landscape phone does not show a 288px chart in a 390px
   window. The legend label is a contract label; do not change it. Set `legend.position: "bottom"`
   and `y.ticks.maxTicksLimit: 9` so 17 half-band ticks do not crowd about 100px at 320. Measured
   by: A5, and a screenshot at 320, 390, 844x390 (plot height >= 100px: threshold from
   the smallest readable plot, not from a standard).
4. **Table scroll affordance** (Low). `.table-scroll` gets `tabindex="0"`, `role="region"` and an
   `aria-label` so a keyboard user can scroll it, and an inline-end edge shadow using a token.
   Must satisfy the form-label test, and needs an owner decision on the ARIA labels.

### G6. Hover, forced colours, and small accessibility items (LOW)

1. **Sticky hover** (Low): wrap every `:hover` rule in `@media (hover: hover)` (about 14 rules, listed in
   the Stage 0 report). Includes `.button--ghost:hover` (`components.css:83`), the record-button ring
   (`practice.css:376`) and `.nav__link:hover` (`shell.css:275`). The colour collision of
   `.button--ghost:hover` (accent-soft, the same as the selected state) stays unless a different
   token passes `contrast.test.ts`; if one is needed, add the pairing to the test first.
2. **Forced colours, segmented checked state** (`components.css:449`): add in the existing forced-colors
   block `.segmented__option input:checked + span { outline: 2px solid Highlight; }`, since the
   background change disappears.
3. **Skip link and `global-error` viewport** (Low): a skip link as the first child of `.app`, and a
   viewport meta in `global-error.tsx`. Both are outside `components/` and `app/styles/`
   (`app/layout.tsx`, `app/global-error.tsx`), so the coordinator decides who edits them.
4. **Nav tab label 11px** (`shell.css:144`, Low, optional): raise to `0.75rem` only if the sweep shows
   "Progress" fits a 64px tab at 320 (arithmetic: about 46px).
5. **Loading states** are left (section F).

## D. Measurement method

### D-i. Playwright sweep of public routes

- `npm run sweep` runs a new `scripts/sweep.mts`, **not** part of `npm run test` and not part of the
  gate, so CI does not need browsers. Browsers are installed once with
  `npx playwright install chromium webkit firefox`, and not committed.
- It starts **its own** `next start -H 127.0.0.1 -p <free port>` from the existing `next build`
  output and never reuses a server the owner started. It visits a fixed list of the 7 public
  routes that render signed out: `/login`, `/signup`, `/verify`, `/reset`, `/reset/confirm`,
  `/privacy`, `/terms`. No crawling.
- Environment for the child server (full rules in D-v item 1): `DATABASE_URL` and `VERCEL_ENV`
  removed from the inherited environment, the script refuses to run if `VERCEL_ENV` is set, and
  `DATABASE_URL`, `GEMINI_API_KEY`, `GMAIL_USER` and `GMAIL_APP_PASSWORD` passed as empty
  strings (public pages need none of them). The sweep never prints an environment value.
- The script refuses any origin that is not `localhost`/`127.0.0.1` (hard-coded allowlist). That
  allowlist controls **the URL only, not the database**. It is the environment handling above,
  not the allowlist, that keeps the database safe.
- Output: a table of failures per (route x cell x theme x browser) with the A1-A10 values, and
  a non-zero exit when any fails. A `--before` flag stores the baseline for the before/after evidence.
- Signed-out `/nope` redirects to `/login`, so the not-found page is fixture-only.

### D-ii. Fixture pages (signed-in components, no sign-in, never routes)

- A generator script (`scripts/sweep-fixtures.mts`) compiles the real components with a **separate**
  tsconfig of its own (output to `.sweep/`; `tsconfig.tests.json` is not changed), renders them
  with `react-dom/server` `renderToStaticMarkup` using fixture props, and writes HTML files into a
  **gitignored** folder (`.sweep/`, D-v item 7). Fixture sources live outside `app/`
  (`tests/fixtures/responsive/` or `scripts/sweep-fixtures/`). They are never app routes, never
  imported by the app, never shipped or deployed.
- Fixture data is **synthetic only**: `.invalid` email addresses, invented transcripts and scores,
  and nothing copied from `dev` or any real account.
- Components covered: `ResultCard` (with pronunciation, with and without a null core), `RetryComparison`
  (fetch stubbed at the page level), `PrepRing`, the dock in idle and recording states (static
  markup of the real class structure), `Nav` signed in (member and admin; `@/app/actions` is
  replaced by a stub through a path override in the fixture compile), `VocabList`,
  `VocabReview`, the Mistakes and Vocabulary filter panels, and the home page layout, history
  list, weekly and progress tables from fixture rows, plus `NotFound` and `Error`.
  Server-component pages that call the database (`app/page.tsx` etc.) are rebuilt as fixture
  pages that render the same JSX with fixture data; this is a copy of markup, so it can drift.
  The sweep records that limit.
- CSS: the real compiled stylesheet from `next build` (`.next/static/**/*.css`, found by glob). The
  `next/font` variable classes (`.__variable_*`) are taken from that CSS and put on `<html>`.
- **Fonts.** Opening the HTML with `file://` would break the hashed font URLs
  (`/_next/static/media/...`), and fallback fonts would change every width. The runner therefore
  serves `.sweep/` through a tiny static server, mapping `/_next/static` to
  `.next/static`. This differs slightly from "opened from disk" (it is still local, still
  not an app route) and the reason is measurement accuracy. Stated as a deviation. The server is
  hardened as in D-v item 3 (127.0.0.1 only, realpath containment, GET/HEAD only, Host check).
- **Chart.js and other client effects.** Static markup contains empty `<canvas>` elements and no
  behaviour, so A5 and the chart legend/tick measurements cannot come from it. Proposal:
  (a) preferred, add `esbuild` as an explicit devDependency (it is already a transitive dependency
  of drizzle-kit, but is not declared) and bundle `ProgressCharts` plus a fixture entry that
  calls `createRoot().render()`, hydrated in the fixture page. This needs the owner's approval
  as a new dependency, with the constraints in D-v item 8 (pinned 0.25.0 or later, build API only,
  never `serve`, output only to `.sweep/`). (b) fallback, if declined: the fixtures measure only the CSS box
  (`.chart` height, width, rotation of the container), and the Chart.js drawing
  (ResizeObserver, legend wrap, ticks) is measured only in D-iii and on devices. A5 is then
  marked "box only" in the results.

### D-iii. Optional storage-state sweep of signed-in pages (owner-created state)

Preconditions (all must hold, listed in D-v): the owner signs in with **email and password only,
never OAuth**; the local `AUTH_SECRET` differs from production's (owner checks this without
printing either value); and the script starts its own server with the environment rules of D-v.

- `scripts/auth-state.mts` starts its own `next dev -H 127.0.0.1` (environment rules of D-v item 1,
  so `.env.local` and therefore the Neon `dev` branch applies) and opens a **headed** Chromium
  from a fresh `browser.newContext()` (never `channel: "chrome"`, never a real profile) at that
  server's `/login`. The **owner** signs in by hand with email and password.
- The script saves only when all three hold: the page origin is exactly the local origin, the path
  is not a public path (`lib/auth/public-paths.ts`), and the Auth.js session cookie is present.
  Before writing, it filters the state down to the localhost session cookie (no other cookies, no
  `localStorage` entries). It prints only "saved" and the path, never a value.
- Storage location: a temp folder outside the repo is preferred. If it must be `.auth/`, the script
  refuses to write unless `git check-ignore -q <path>` confirms the path is ignored. The file is
  never committed, never printed, and is read only by `sweep.mts --signed-in`, never against
  production or any non-local origin.
- After the sweep the owner revokes the session with "sign out everywhere" on dev, because
  deleting the file does not revoke the session. Then the owner deletes the file.
- There is no auth bypass, no test-login route and no debug endpoint of any kind.
- Open question for the owner: whether an email-and-password account exists on `dev`. If not,
  D-iii is skipped and everything signed-in stays fixture-only. Signing in on `dev` writes
  login-limit rows to the dev database; that is the owner's own choice and is recorded here.
- Routes (fixed list, no crawling): `/`, `/practice`, `/history`, `/history/<id>`, `/progress`,
  `/mistakes`, `/vocab`, `/vocab/review`, `/weekly`, `/settings`, `/nope`. `/admin` is skipped by
  default (D-v item 5). `/practice/N` is excluded because it spends a Gemini request.
  Read-only: real routes get no clicks and no form submits (D-v item 5).

### D-iv. What stays device-only

- iPhone Safari: the level meter (AudioContext in the tap) and the MediaRecorder end to end.
- The on-screen keyboard with the fixed bar and sticky dock (iOS and Android).
- The notch inset value on real hardware (Chromium override is only an approximation).
- The Safari dynamic toolbar (`dvh` behaviour as the toolbar collapses).
- Android rotation during a recording.
- iPad touch hover behaviour (sticky `:hover`).
- Real device font rendering, and 20px/24px default font if the headless profile cannot set it.

### D-v. Safety controls (required before any sweep runs)

Every script below (`sweep.mts`, `sweep-fixtures.mts`, `auth-state.mts`) implements all of these.
The security-reviewer checks them on the Stage 2 diff before the first run. Each is a
condition of the owner's Playwright approval (section 0, decision 2).

1. **Database and environment isolation (High).**
   - Every script starts **its own** Next server. It never reuses a server the owner started.
   - The child environment is built from the inherited one with `DATABASE_URL` and `VERCEL_ENV`
     **removed**, so that only `.env.local` (the `dev` branch) can apply. The script **refuses to
     run if `VERCEL_ENV` is set** in the inherited environment.
   - For the D-i public sweep the child also gets `DATABASE_URL`, `GEMINI_API_KEY`, `GMAIL_USER`
     and `GMAIL_APP_PASSWORD` as **empty strings**. Public pages need none of them, and an empty
     value overrides anything `.env.local` supplies.
   - The localhost origin allowlist stays, but it **only controls the URL, not the database**. The
     environment handling here is what keeps the database safe. The scripts say so in their
     header comment.
2. **Storage state (High).** Detailed in D-iii. Summary: email and password only, never OAuth (so no
   Google or GitHub cookies enter the context); save only when the origin is exactly the local
   origin, the path is not public and the Auth.js session cookie is present; filter the saved state
   to the localhost session cookie; temp folder outside the repo, or `.auth/` only after
   `git check-ignore -q` confirms it is ignored; a fresh `browser.newContext()`, never
   `channel: "chrome"` or a real profile; the owner revokes the session with "sign out everywhere"
   on dev afterwards, because deleting the file does not revoke it. **Precondition for D-iii** (the
   owner checks it without printing either value): the local `AUTH_SECRET` differs from
   production's.
3. **Network binding (Medium).**
   - Every Next server is started with `-H 127.0.0.1`.
   - The fixture static server listens on `127.0.0.1` only, answers GET and HEAD only, and checks the
     `Host` header against `127.0.0.1:<port>` or `localhost:<port>`.
   - It resolves every request path with `realpath` and requires the result to be inside `.sweep/`
     or `.next/static/`. No directory listing, no CORS headers, and it lives only for the run.
4. **Output (Medium).**
   - Signed-in mode outputs **numbers only**: no screenshots, no element text. Failure rows give
     selector, element index and numbers.
   - Any screenshots (public or fixture pages only) go in `.sweep/`, are never committed or
     attached to anything, and agents do not read signed-in screenshots (there are none).
   - No tracing, no video, no HAR. Page console messages are never forwarded.
   - The child server's stdout and stderr go to a file in `.sweep/`, not to the terminal.
5. **No writes (Medium).**
   - `page.route("**")` aborts every request whose origin is not the allowlisted one, including
     redirects. It also aborts every non-GET request and every request to `/api/question`,
     `/api/evaluate`, `/api/model-answer`, `/api/account/export` and `/auth/end`.
   - A fixed route list only; never a crawl.
   - Real routes get **no clicks and no form submits**. Clicks happen on fixture pages only.
   - Signing in on `dev` writes login-limit rows. That is the owner's own choice, recorded here.
   - `/admin` is skipped by default: an enabled admin on `dev` that the DB tests did not create
     makes those tests fail (CLAUDE.md). Never run `link-owner-account --apply` on `dev`.
6. **Fixtures.**
   - Sources live outside `app/` (`tests/fixtures/responsive/` or `scripts/sweep-fixtures/`) with
     their own tsconfig whose output goes to `.sweep/`. `tsconfig.tests.json` is not changed.
   - Data is synthetic only (`.invalid` emails, invented transcripts), never copied from `dev`.
   - The large-font Chromium profile is an `fs.mkdtemp` temporary folder, deleted afterwards.
7. **`.gitignore`** lines added in Stage 2: `/.auth/`, `/.sweep/`, `/test-results/`,
   `/playwright-report/` and `*.har`.
8. **Dependencies.**
   - Pin an exact `playwright` version (no caret). Confirm that the Vercel build downloads no
     browsers: browsers are installed only by an explicit `npx playwright install`, and no Vercel
     setting is changed. Check the install does not run a `postinstall` browser download.
   - If `esbuild` is approved: pin version 0.25.0 or later, use the build API only, never `serve`,
     and write output only to `.sweep/`.
   - The `npm run test` and `npm run build` gates must not import `playwright`.

## E. Stage 3 guards (structure tests that read the source)

Each guard is a `node:test` file under `tests/structure/` (extending existing files where a
related guard already exists, e.g. the sidebar-pair test, rather than duplicating them). Each
must be shown to fail on a deliberate break, then reverted (RESPONSIVE_TASK.md Stage 3).

| # | Guard | How it reads the source | Deliberate break to demonstrate it fails |
|---|---|---|---|
| E1 | No `100vh` without a `dvh`/`svh` alternative | Reads every `app/styles/*.css`, strips comments, scans declarations for `vh` units that are not `dvh`, `svh` or `lvh`. A raw `vh` must share its rule block with a `dvh` or `svh` declaration for the same property. | Add `min-height: 100vh;` to `.login`. |
| E2 | Form control font size resolves to at least 1rem | Parses the rules whose selectors target `input`, `select`, `textarea` or `.input`, resolves `font-size` through `tokens.css` (`max(var(--text-base), 16px)` resolves to 16px; `var(--text-sm)` is 14px), and fails below 16px. Also scans TSX: every non-hidden/radio/checkbox control carries `.field` or `.input` (approximate by nearest preceding `className=`; the limit is stated in the test). | Set `.field input` to `var(--text-sm)`. |
| E3 | Viewport meta does not block zoom | Reads `generateViewport` in `app/layout.tsx`, and greps `app/` and `components/` for `maximumScale`, `userScalable`, `maximum-scale`, `user-scalable`. | Add `maximumScale: 1` to the viewport object. |
| E4 | Tap-target rules >= `var(--tap-min)` for the decision-4 list | Parses the listed selectors (`.button`, `.button--*`, `.icon-button`, `.chip`, `.segmented__option span` as the hit area, `.disclosure > summary`, `.nav__link`, `.nav__tab`, `.nav__brand`, `.error-ref__code`, `.settings-links a`), resolves `min-height`/`height`/`min-block-size` through the tokens (including `calc(var(--tap-min) - 2*...)`), also in `@container` and `@media` blocks, and fails when any resolves below 44px or when a listed selector has no size rule. | Put `.segmented__option span` back to `calc(var(--tap-min) - 2 * var(--space-1))`. |
| E5 | Every table has a scroll container | Scans `app/` and `components/` TSX. For each `<table`, walks back through open/close `div` tags to find the parent; the parent must carry `table-scroll`. | Remove the `table-scroll` wrapper in `app/weekly/page.tsx`. |
| E6 | Sidebar/bottom-bar queries use the same pair | Parses every `@media` in every stylesheet; any prelude that mentions `48rem`, `47.99rem`, `38rem`, `37.99rem`, `608px` or `607.98px` must carry the full clause set for its side, and none may mention `35rem`. Extends the existing check to `components.css` and `practice.css`. **Additive only**: every form the existing test rejects today stays rejected, nothing is loosened, and the test diff is reviewed. | Change `607.98px` to `600px` in `practice.css`. |
| E7 | `:hover` only inside `@media (hover: hover)` | Parses every stylesheet with a brace-depth `@media` stack; any rule whose selector contains `:hover` must be inside a block whose prelude contains `(hover: hover)`. | Add a bare `.button:hover` rule outside the media block. |
| E8 | `.shell` safe-area padding is never overridden | In `shell.css`, rules whose selector is `.shell` must not use the `padding:` shorthand (only `padding-block`, `padding-left`, `padding-right`). | Re-add `padding: var(--space-7) var(--space-6)` in the 48rem query. |

Guards describe properties of source files. They do not claim an element renders at the
measured size; the sweep does.

## F. Out of scope, or known and left

- Dead CSS: `.toast-region`, `.toast` (`components.css:788-817`), `.tab`/`.tabs`
  (`components.css:305-346`, the `.tab` 36px is not in the tap list), `.shell--centred`
  (`shell.css:90`). Removed only if a fix needs it.
- `:has()` (`shell.css:55,60,65`): Firefox before 121 loses the sidebar grid and the bottom padding.
  Accepted; no fallback.
- Chart.js canvas text (axis ticks, legend, the 10px prompt marker label at
  `ProgressCharts.tsx:135`) is drawn in px and does not follow the browser's default font size.
  Accepted limitation of canvas; the data table is the accessible equivalent.
- `dvh` has no fallback for browsers older than about Safari 15.4 or Chrome 108 (`shell.css:51,91,192`,
  `home.css:214`, `components.css:826`). Accepted.
- Loading states (`app/*/loading.tsx`) are a text card without reserved height, so the page
  jumps on load. Not a width problem; left.
- `@container` needs Safari 16 or later and `color-mix` Safari 16.2 or later (already in the code).
- Unused `.filters-form` rules (`pages.css:127-142`) if they prove unused: untouched.
- Inline text links under 44px (`login__note`, "see the answer" links): outside the decision-4
  list.
- A multi-column layout for history/progress on wide screens, a redesign of any page, and a
  change to root font scaling: not part of this task ("Do not redesign").
- The 0.01rem gap between `47.99rem` and `48rem` (a fractional width, e.g. `767.9px` under zoom,
  matches neither navigation query). Low, accepted. Fixing it means rewriting the clause strings
  that existing tests read. No change to the sidebar/bottom-bar pair at all.

## Stage order and gate

G1 → G2 → G3 → G4 → G5 → G6, each followed by `npm run lint && npm run typecheck && npm run test`
and the sweep on the affected cells. Before-numbers are taken once from the untouched CSS and
recorded. Nothing is called verified without a measured number from the sweep or a named
device check.


## Outcome (2 Dec 2026)

Written after the work. Everything here was measured by `npm run sweep` in a local
headless browser (Chromium, WebKit, Firefox) or read from the source. **No real device has
been tested.** Branch `responsive-pass`, not merged, not deployed.

**What was done, per group**
- Tooling: `npm run sweep` and `npm run sweep:fixtures`, with `playwright` 1.65.1 and
  `esbuild` 0.25.12 as exact devDependencies. Its own server, blanked secrets, fixtures for
  signed-in screens, output in gitignored `.sweep/`.
- G1: notch padding kept in landscape, wrapping button labels, column-form fields at content
  height, long strings. G2: 44px segmented options, brand link and settings links.
- G3: the home grid, part list and result criteria follow their container.
- G4: bottom-bar spacing tokens, scroll padding, the compact idle and recording dock, the
  two-column More sheet. G4b and G5: the compact practice header, wrapping table labels, 64rem
  data pages, capped chart heights with the legend at the bottom.
- G6: hover only under `(hover: hover)`, the forced-colours checked state, the skip link
  (added in `4ca49a9`; the message of `a4ec351` said it was there before it was), a viewport
  meta on `global-error`.
- Stage 3: structure guards E1 to E8 in `tests/structure/responsive-*.test.ts`. Stage 4: a
  WebKit radio fill and large-font overflow at 320px.

**Final numbers**
- Tests: 998 offline and 1118 against `dev`, 0 failed. The earlier 858/962 and 868/988 were
  inflated by a stale compiled test in `.testbuild`; the real figures before the branch were
  852 and 972.
- Chromium, full matrix (12 widths at 800 tall, height probes 600 to 900, 844x390, 667x375,
  200% and 400% zoom, both themes, 32 targets): every criterion passes except 10 checks at
  400% zoom (320x200), where focusable table regions are taller than the visible band.
- Before Stage 2: overflow 86, escape 84, tap targets 770, bar overlap 600, focus or scroll
  under the bar 662, question hidden by the dock 52, oversized fields 288, sheet 16.
- WebKit and Firefox (cells 320, 390, 768, 1280, 844x390, both themes): all pass except A4b.
  WebKit 140 failures (programmatic `focus()` neither scrolls a partly visible control nor
  applies scroll-padding; `scrollIntoView`, A4c, passes). Firefox 26, mostly tall table regions.
- Large default font: Firefox at 20px and 24px works, overflow 0. Headless Chromium ignores
  the preference, so it is recorded unsupported.

**Left, not fixed**
- At 844x390 with a 20px font the question shows 62px above the dock (target 96), and some
  focus-under-the-bar failures remain at the large font.
- The 0.01rem query gap; the orientation and aspect-ratio trigger for the compact dock, header
  and sheet (a narrow portrait window with toolbars can get the compact dock); layout
  containment on `.shell` and `.result`; dead CSS (`.toast*`, `.tab`, `.shell--centred`);
  `:has()` needing Firefox 121 or later; Chart.js canvas text not scaling with the default font;
  table-region names awaiting the owner's review.
- Not measured at all: a real iPhone, Android phone or iPad, the level meter on iPhone Safari,
  the on-screen keyboard, the notch, the Safari toolbar, forced-colours rendering, and signed-in
  pages on a live server (the owner skipped the storage-state sweep). These are
  `UI_CHECKLIST.md` R1 to R5, none run. Rollout is `DEPLOY.md` section 10.

**Owner decisions:** 38rem/608px kept; Playwright approved; data pages at 64rem; tap guard
limited to a class list; esbuild approved; signed-in sweep skipped; compact practice header;
orientation trigger kept.
