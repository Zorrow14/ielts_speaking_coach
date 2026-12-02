# UI checklist

The hands-on half of verifying the redesign and the responsive pass. Static checks run in `npm run test`:
token contrast, defined class names, form labels and the estimate labels. Lighthouse
on `/login` was measured by Claude. Everything below needs a signed-in browser and,
for some rows, a real phone, so it can only be done by you.

**Nothing in this list has been run on a real device.** Every box is unticked. Tick a
box only when you have looked.

## How to use this file

- Sections **R1 to R5** (the device pass) are the new, numbered steps for the
  `responsive-pass` branch, grouped by device: iPhone, Android, iPad, laptop, forced
  colours. Do these first.
- Sections **0 to 7** are the earlier checklist. They are still valid except where a
  line says **Superseded**; those lines are kept for the record, and the R steps replace them.
- **Which build to test.** The responsive pass is live in production: merged into `main` as `05e2cdf` and
  deployed on 2 Dec 2026 (`DEPLOY.md` section 10). Run the R steps against
  `https://ieltsspeakingcoach.vercel.app`, signed in. A phone on a plain `http://` address on your
  network cannot record, because browsers allow the microphone only on https or localhost, so use the
  production URL for the recording steps.
- Note the device, OS version, browser and date at the top of each run.

Run: device ____________  OS ________  browser ________  date ________

## What the sweep already measured

By Claude, with `npm run sweep` (local only, headless Playwright). It ran in **Chromium,
WebKit and Firefox**, on the compiled app, with fixture pages standing in for the
signed-in screens. **This is a local headless browser, not a real device.** WebKit in
Playwright approximates Safari's layout engine; it is not iOS Safari's toolbar, on-screen
keyboard, notch or Web Audio.

- It measures: horizontal overflow, content poking out of its box, tap target sizes, input
  font size, content behind the bottom bar, chart resizing, a 200% zoom emulated as half
  the CSS width, a larger default font where the headless profile allows it, the sidebar
  height bands, and the dock leaving the question readable.
- **Chromium, the full matrix** (2 Dec 2026): 12 widths at 800 tall, height probes 600 to 900,
  844x390, 667x375, 200% and 400% zoom, both themes, 32 targets (7 public routes plus 25
  fixture pages). Every criterion passes except **10 checks at 400% zoom (320x200)**, where
  focusable table regions are taller than the visible band. The criteria: overflow, an
  element escaping its box, tap targets of at least 44px, inputs of at least 16px, the bar
  over content, focus under the bar, the sidebar never clipping, the question at least 96px
  above the dock, the More sheet fitting, field and button heights, the skip link, and
  charts resizing on rotation.
- **Before Stage 2 the same sweep found:** overflow 86, escape 84, tap targets 770, bar
  overlap 600, focus or scroll under the bar 662, question hidden by the dock 52, oversized
  fields 288, sheet 16.
- **WebKit and Firefox** (Playwright engines, not real Safari or Firefox; cells 320, 390, 768,
  1280 and 844x390, both themes): everything passes except A4b, "focus a control, then hit-test it".
  WebKit has 140 failures, because programmatic `focus()` does not scroll a partly visible
  control or apply scroll-padding there, while `scrollIntoView` passes. Firefox has 26,
  mostly tall table regions. Whether real Safari and Firefox keyboard focus behaves the same
  way needs a device: see R4.2 and R4.3 (keyboard), R1.3 and R1.4 (on-screen keyboard).
- **Large default font:** Firefox at 20px and 24px works, with overflow now 0. Headless
  Chromium does not honour the preference, so that case is recorded unsupported and left to
  R4.8 and R1.10/R2.6. Known and left: at 844x390 with a 20px font the question shows 62px
  above the dock (target 96), and some focus-under-the-bar failures remain at the large font.
- **Not measured at all:** a real iPhone, Android phone or iPad; the level meter on iPhone
  Safari; the on-screen keyboard; the notch on hardware; the Safari toolbar; forced-colours
  rendering; signed-in pages on a live server (the storage-state sweep was skipped by the
  owner's choice, so signed-in screens are fixtures only).

What it cannot measure, and the reason this file exists: the on-screen keyboard,
rotation during a real recording, the notch value on hardware, the Safari toolbar
collapsing, iPad touch hover, the iPhone level meter, real font rendering, and
Windows High Contrast. Those are the steps in R1 to R5.

## What changed on this branch (what you are checking)

- Button labels wrap. Notch (safe-area) padding is kept in landscape.
- Column-form fields are their content height.
- Segmented options, the brand link and the settings links are 44px.
- The home grid, the part list and the result criteria follow their container, not the window.
- The bottom bar has spacing tokens, and focused controls scroll clear of it.
- In short or landscape windows (inside the bottom-bar layout): a compact idle and
  recording dock with a short visible "Audio is never saved." line, a compact practice
  header, and a two-column More sheet.
- Table row labels wrap. Progress, weekly and mistakes widen to 64rem. Chart heights are
  capped and the legend sits at the bottom. Every scroll table is a labelled, focusable region.
- Hover styles apply only where hover exists. Forced colours shows the checked segmented
  option. There is a "Skip to content" link. The global error page has a viewport meta.

---

## R1. iPhone (Safari)

Use a real iPhone, Safari, on the deployed https URL, signed in.

- ☐ **R1.1 Level meter.** Open `/practice/1`, wait for the question, tap **Start recording**, **Allow** the microphone. *Pass:* recording starts without a second tap, and the level-meter bars move with your voice and fall when you stop talking. CLAUDE.md says the meter is not yet confirmed on an iPhone, so this step settles it.
- ☐ **R1.2 Meter fallback.** If the bars never move, note it. *Pass:* recording still works and a plain pulsing dot shows instead of bars. That is the designed fallback: report it, but it is not a failure. Neither dot nor bars, or a recording that does not start, is a failure.
- ☐ **R1.3 Keyboard in vocabulary search.** Open `/vocab`, tap the **Search** field so the keyboard opens, type a few letters. *Pass:* the field stays visible above the keyboard, the bottom bar does not cover what you are typing, the bar does not jump over the field, and the page does not zoom in.
- ☐ **R1.4 Keyboard in Add a phrase.** On `/vocab`, open **Add a phrase**, tap each field in turn and type. *Pass:* for every field what you type is visible, neither the field nor the bottom bar covers it, the bar does not jump over the field, and **Save** can be reached after the keyboard closes.
- ☐ **R1.5 Rotate during a recording.** Start a Part 1 recording in portrait. Say a few words, rotate to landscape, wait five seconds, rotate back. *Pass:* the recording does not stop; the timer keeps counting through both turns; in landscape the compact dock appears; the question stays readable above the dock; **Stop and submit** is reachable (scroll if you must) and works; the result then appears.
- ☐ **R1.6 Compact dock, idle, landscape.** Before recording, in landscape. *Pass:* the dock is compact and shows the short "Audio is never saved." line; the question is readable above it.
- ☐ **R1.7 Notch in landscape.** Rotate to landscape with the notch on the left, then on the right. Visit `/`, `/practice`, `/history`, `/progress`, `/vocab`, `/settings`. *Pass:* no text, button or icon sits under the notch or a rounded corner on any page.
- ☐ **R1.8 Safari toolbar.** In portrait, on `/history` and on `/practice/1`, scroll down and up slowly so the address bar and toolbar collapse and return. *Pass:* the bottom bar and the dock do not jump, flicker or leave a gap, and neither covers the last line of content at the end of the page.
- ☐ **R1.9 More sheet, landscape.** In landscape, tap **More**. *Pass:* every option (links, theme switch, Sign out) is visible without scrolling and tappable, and the sheet closes again.
- ☐ **R1.10 Larger Text.** Settings → Accessibility → Display & Text Size → Larger Text, set to the largest size. Visit `/`, `/practice`, `/practice/1`, `/history`, `/progress`, `/vocab`, `/settings`. *Pass:* nothing is cut off; nothing scrolls sideways except inside a table; the bottom bar is usable and its labels readable; button labels wrap instead of being clipped. Set it back afterwards.
- ☐ **R1.11 Segmented options.** Tap the theme options, and the filters on `/mistakes` and `/vocab`, with a thumb. *Pass:* no mis-taps on a neighbouring option.

## R2. Android phone (Chrome)

Use a real phone, Chrome, the deployed https URL, signed in.

- ☐ **R2.1 Level meter.** As R1.1. *Pass:* bars move with your voice, or the plain pulsing dot shows and recording still works.
- ☐ **R2.2 Keyboard in vocabulary search.** As R1.3. *Pass:* the field is visible, and the bottom bar neither covers it nor jumps over it.
- ☐ **R2.3 Keyboard in Add a phrase.** As R1.4. *Pass:* same.
- ☐ **R2.4 Rotate during a recording.** As R1.5. *Pass:* the recording continues, the timer keeps counting, the compact dock appears in landscape, the question stays readable, **Stop and submit** is reachable.
- ☐ **R2.5 Browser toolbar.** Scroll `/history` and `/practice/1` so Chrome's address bar hides and shows. *Pass:* no jump, no gap, nothing covered.
- ☐ **R2.6 Font size.** Settings → Display → Font size, set to the largest. Visit the pages in R1.10. *Pass:* as R1.10. Set it back afterwards.
- ☐ **R2.7 Display size.** If the phone has Display size, set it to the largest as well. *Pass:* the bottom bar is used and nothing overlaps.
- ☐ **R2.8 More sheet, landscape.** As R1.9. *Pass:* all visible and tappable.
- ☐ **R2.9 Gesture bar.** If the phone uses gesture navigation, look at the bottom bar. *Pass:* all five tabs are fully visible and tappable, not cut by the gesture bar.
- ☐ **R2.10 Notch or punch-hole in landscape.** If the phone has a cutout, repeat R1.7. *Pass:* nothing sits under the cutout.

## R3. iPad (Safari)

- ☐ **R3.1 Portrait.** Visit `/`, `/practice`, `/history`, `/progress`, `/vocab`, `/settings`. *Pass:* either the sidebar or the bottom bar is used, never both, and nothing covers content.
- ☐ **R3.2 Sidebar never scrolls.** Where the sidebar shows, look at all of it, then try to scroll it. *Pass:* it does not scroll, **Sign out** is visible, no item is cut off. If the window is too short the bottom bar is used instead, which is correct.
- ☐ **R3.3 Landscape.** Rotate and repeat R3.2. *Pass:* same, and no page scrolls sideways.
- ☐ **R3.4 No stuck hover.** Tap a card, a nav item, a button and a filter chip, then tap empty space. *Pass:* no hover colour stays on anything you tapped.
- ☐ **R3.5 Split View.** If your iPad supports it, shrink the window to a narrow width. *Pass:* the layout changes to the bottom bar and nothing breaks.
- ☐ **R3.6 Wide pages.** Open `/progress`, `/weekly` and `/mistakes` in landscape, then rotate. *Pass:* they use the wider width, charts fill their box, and after rotating the charts redraw to fit within a second.

## R4. Laptop (Chrome and Firefox, keyboard only)

Do this once in Chrome and once in Firefox. Unplug the mouse or do not touch it.

- ☐ **R4.1 Skip link.** Load `/` and press Tab once. *Pass:* a "Skip to content" link appears first, visibly. Press Enter: focus moves to the main content, and the next Tab goes to the first control inside it, not back to the sidebar.
- ☐ **R4.2 Focus ring.** Tab through all of `/`, `/practice`, `/vocab` and `/settings`. *Pass:* every focused control shows the 3px accent ring, in both themes.
- ☐ **R4.3 Scroll tables.** On `/progress` (open the data table), `/weekly` and the retry comparison, Tab to each table. *Pass:* the table is a focusable region with an announced name, shows the focus ring, and the arrow keys scroll it when it overflows.
- ☐ **R4.4 Theme switch.** Tab to System/Light/Dark and use the arrow keys. *Pass:* the theme changes with each arrow and the selected option is visibly marked.
- ☐ **R4.5 Filters.** On `/mistakes` and `/vocab`, change a filter by keyboard and press Enter. *Pass:* it applies and a chip for it appears.
- ☐ **R4.6 No trap.** *Pass:* you can always Tab out, and Shift+Tab goes back.
- ☐ **R4.7 200% browser zoom.** Press Ctrl+Plus until 200%, then 300%. Visit `/`, `/practice`, `/practice/1`, `/history`, `/progress`, `/vocab`, `/settings`. *Pass:* nothing is cut off; no sideways scrolling except inside tables; the sidebar or the bottom bar (the layout may switch at this zoom) is still usable and its last item (**Sign out**, or **More**) is reachable; the main control on each page still works. Reset with Ctrl+0.
- ☐ **R4.8 Larger default font.** Chrome: Settings → Appearance → Font size **Very large**. Firefox: Settings → General → Fonts → Size. Repeat the pages in R4.7. *Pass:* as R4.7. Put it back afterwards.
- ☐ **R4.9 Resize.** With `/progress` open, drag the window from wide to narrow and back. *Pass:* the charts resize to their box and do not keep the old size.

## R5. Forced colours (Windows High Contrast)

Windows: Settings → Accessibility → Contrast themes, pick one → Apply. Use Edge or Chrome, then Firefox.

- ☐ **R5.1 Theme switch.** Look at System/Light/Dark in the sidebar (or **More**). *Pass:* the selected option is visibly different from the others (border or fill), not by colour alone.
- ☐ **R5.2 Filters.** On `/mistakes` and `/vocab`, look at the part and source options. *Pass:* the selected option is visible, and unselected options keep a visible border.
- ☐ **R5.3 Controls.** *Pass:* buttons, inputs, the active nav item and the focus ring all stay visible. Switch the contrast theme off afterwards.

---

## Earlier checklist (kept)

Sections 0 to 7 are the earlier checklist, with their original numbering. Where a line is
marked **Superseded**, the R steps above replace it.

## 0. Already measured (29 Nov 2026, by Claude, without signing in)

**Lighthouse 13.6.0 on `/login`, local production builds, median of 3 runs:**
`d3dd2f4` is the commit before Stage 1; `ui-followup` is this branch.

| Build | Form | Perf | A11y | Best pr. | LCP | TBT | CLS | Weight |
|---|---|---|---|---|---|---|---|---|
| before (`d3dd2f4`) | mobile | 100 | 100 | 100 | 762 ms | 14 ms | 0 | 208 KB |
| after (`ui-followup`) | mobile | 100 | 100 | 100 | 758 ms | 14 ms | 0 | 241 KB |
| before | desktop | 100 | 100 | 100 | 208 ms | 0 | 0 | 208 KB |
| after | desktop | 100 | 100 | 100 | 210 ms | 0 | 0 | 241 KB |

There's no performance regression. The extra 33 KB is the self-hosted serif font
and the design-system CSS.

**Static checks, now permanent tests:**
- **Contrast** (`tests/structure/contrast.test.ts`): 88 token pairings, 44 per
  theme, computed from `tokens.css`. All pass WCAG AA. The tightest is the control
  border on `surface-2`: 3.19:1 light and 3.33:1 dark, against a 3:1 minimum.
- **Form labels** (`tests/structure/form-labels.test.ts`): all 12 controls are
  labelled.
- **Class names** (`tests/structure/class-names.test.ts`): none undefined.

**Tap targets, read from the CSS.** Buttons, inputs and selects, chips, nav links and
tabs, disclosure summaries, the record button and the reference button are all at
least 44px.

The segmented control options were 36px at the time of this measurement. That is fixed on
the `responsive-pass` branch (44px); the sweep measured it, and R1.11 checks it by thumb.

---

## 1. Layouts: every page, four widths, two themes

**How:** Chrome on desktop → DevTools (F12) → device toolbar (Ctrl+Shift+M) →
**Responsive** → type the width, height 800. Switch the theme with the app's own
System/Light/Dark control (sidebar, or **More** on a phone layout).

**Pass for each cell:**
- nothing scrolls sideways;
- no text is clipped or overlapping;
- the navigation is the sidebar at 768 and 1280 and the bottom bar at 360 and 390;
- every score shows "AI estimate, not an official IELTS band".

| Page | 360 L | 360 D | 390 L | 390 D | 768 L | 768 D | 1280 L | 1280 D |
|---|---|---|---|---|---|---|---|---|
| `/login` (signed out) | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/` home | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/practice` | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/practice/1`: question ready | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/practice/2`: preparation ring | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| Result screen (both overall figures) | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| Retry comparison table | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/history` | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/history/<session>` | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/progress` (charts + table open) | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/mistakes` (a filter applied) | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/vocab` | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/vocab/review` | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| `/weekly` | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |
| A missing page (`/nope`) | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ | ☐ |

Also check one **landscape phone** (844 × 390): the bottom bar should be used, not a
clipped sidebar. **Superseded in part** by R1.5, R1.6, R1.7, R1.9 and R2.4, which check landscape on real phones. The widths table above is still valid.

**On the result screen in particular:**
- the big number is labelled "Overall (fluency, vocabulary, grammar)";
- the smaller "With pronunciation indicator" figure appears only when Pronunciation shows a value;
- each figure has its own estimate line.

## 2. The recorder on a real phone

Do this on **iPhone Safari** and **Android Chrome**. A desktop browser does not count
for this section.

| State | What to check | iPhone | Android |
|---|---|---|---|
| First tap on **Start recording** | The microphone permission prompt appears; after **Allow**, recording starts without a second tap | ☐ | ☐ |
| Recording | The clock runs; **the level-meter bars move with your voice** and fall when you stop talking | ☐ | ☐ |
| Recording, Part 2 cue card | The dock becomes the compact bar; the cue-card bullets stay readable above it | ☐ | ☐ |
| Past 2 minutes (Part 2) | "You have passed two minutes…" appears | ☐ | ☐ |
| **Stop and submit** | The status goes Uploading, then Marking, then the result | ☐ | ☐ |
| Permission denied | Deny the microphone: a clear message, no crash. Then re-allow it in site settings and retry | ☐ | ☐ |
| Airplane mode before submit | "That did not go through" with **Try again**; turn the network back on, Try again works, and the recording was kept | ☐ | ☐ |
| An API error | If one ever shows, a **Reference** code appears under it; tap it and check it copied | ☐ | ☐ |
| Phone locked mid-recording | On unlock the app explains what happened; nothing hangs | ☐ | ☐ |

**Superseded for the level meter, the compact dock and rotation** by R1.1 to R1.6 and R2.1, R2.4. The other rows of this table (permission denied, airplane mode, error reference, phone locked, the two-minute warning) are still valid and have no R step.

If the meter never moves on iPhone, the recording should still work and a plain
pulsing dot should show instead. That is the designed fallback, so report it but it
is not a failure.

## 3. Keyboard only (desktop)

**Superseded in part** by R4 (the skip link, scroll tables and theme switch). The task-flow rows below (recording, evidence, saving a phrase, the More sheet) are not in R4 and are still valid.

Unplug the mouse, or simply don't touch it. Use Tab, Shift+Tab, Enter, Space and
the arrow keys.

- ☐ From `/`, Tab reaches **Start today's practice**; Enter opens `/practice`.
- ☐ Part cards are reachable and open with Enter.
- ☐ **Start recording** starts with Enter or Space; **Stop and submit** is the next Tab stop and works.
- ☐ On the result, Tab moves through each "Evidence from your answer" disclosure; Enter/Space opens and closes it.
- ☐ **Save this phrase** form: every field is reachable, **Save** works with Enter.
- ☐ **Next question**, **Try this question again** and **Finish session** all work.
- ☐ The theme control: Tab to it, then the arrow keys change System/Light/Dark.
- ☐ On a phone-width window, **More** opens the sheet; focus moves into it; Escape closes it and focus returns to **More**.
- ☐ Filters on `/mistakes` and `/vocab` apply with Enter.
- ☐ Nothing traps focus. You can always Tab out.

## 4. Focus visibility

- ☐ Every focused control shows the 3px accent ring, in **both themes**, on every surface (page, card, grey hero, alert).
- ☐ The ring is never hidden behind the sticky dock or the bottom bar. Tab near the bottom of a long result to check.
- ☐ Windows High Contrast (Settings → Accessibility → Contrast themes): buttons and inputs keep visible borders. **Superseded** by R5, which also checks the selected theme and filter options.

## 5. Reduced motion

Turn it on:
- **Windows:** Settings → Accessibility → Visual effects → Animation effects **off**.
- **macOS:** Accessibility → Display → Reduce motion.
- **iPhone:** Settings → Accessibility → Motion → Reduce Motion.
- **Android:** Settings → Accessibility → Remove animations.

- ☐ The result screen appears at once: no rising bands, no filling bars.
- ☐ The preparation ring and clocks still update, as numbers, without easing.
- ☐ The recording dot does not pulse.
- ☐ Opening the **More** sheet and disclosures has no slide.

## 6. Screen reader: timers and stages

**iPhone VoiceOver** (Settings → Accessibility → VoiceOver), or **NVDA** on Windows
(free) with Chrome.

| What happens | What should be announced | ☐ |
|---|---|---|
| Each stage change | The status chip, once: "Ready to record", "Recording", "Uploading", "Marking", "Marked" | ☐ |
| Part 2 preparation | Only at 60, 45, 30, 15 and 5 seconds left, then "Preparation time finished", **not** every second | ☐ |
| While recording | The elapsed time about every 30 seconds, **not** the 5-times-a-second clock | ☐ |
| Past 2 minutes | "You have passed two minutes…" once | ☐ |
| An error | The message is read immediately (role="alert"); the Reference button is announced as "Copy reference …" | ☐ |
| Charts on `/progress` | Each canvas is announced with its label and points you to the table; the table reads row by row | ☐ |
| Result | Headings in order: the question, then each criterion. Each band is read with "AI estimate, not an official IELTS band". | ☐ |

## 7. Lighthouse on signed-in pages

Lighthouse in DevTools uses your signed-in session, so it can audit pages behind
sign-in without any change to the app.

1. Chrome, a normal (not incognito) window, signed in at the production URL.
2. **Close other extensions' influence:** use a separate Chrome profile with no
   extensions, or the scores mix in extension scripts.
3. Open the page, DevTools → **Lighthouse** tab.
4. Mode **Navigation**, Device **Mobile**, categories **Performance, Accessibility,
   Best practices** → **Analyze page load**. Repeat with Device **Desktop**.
5. Run each one **three times** and write down the middle score.

| Page | Mobile perf | Mobile a11y | Mobile best pr. | Desktop perf | Desktop a11y | Desktop best pr. |
|---|---|---|---|---|---|---|
| `/` | | | | | | |
| `/practice` | | | | | | |
| `/practice/1` (question loaded) | | | | | | |
| `/history` | | | | | | |
| `/history/<session>` | | | | | | |
| `/progress` | | | | | | |
| `/mistakes` | | | | | | |
| `/vocab` | | | | | | |
| `/weekly` | | | | | | |

**Target:** accessibility **95 or more** on every page. For anything below,
expand the failed audits and send the audit names. Performance on a signed-in
page includes your real data and network, so compare pages with each other
rather than with `/login`.

Note: `/practice/1` spends one question from your daily allowance per load.
