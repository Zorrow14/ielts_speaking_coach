# UI checklist

The hands-on half of verifying the redesign. Static checks run in `npm run test`:
token contrast, defined class names, form labels and the estimate labels. Lighthouse
on `/login` was measured by Claude. Everything below needs a signed-in browser and,
for some rows, a real phone, so it can only be done by you.

Use the deployed app: `https://ieltsspeakingcoach.vercel.app`. Tick a box only when
you have looked. Note the device, browser and date at the top of each run.

## 0. Already measured (29 Nov 2026, by Claude, without signing in)

**Lighthouse 13.6.0 on `/login`, local production builds, median of 3 runs:**
`8928409` is the commit before Stage 1; `ui-followup` is this branch.

| Build | Form | Perf | A11y | Best pr. | LCP | TBT | CLS | Weight |
|---|---|---|---|---|---|---|---|---|
| before (`8928409`) | mobile | 100 | 100 | 100 | 762 ms | 14 ms | 0 | 208 KB |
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
least 44px. **One shortfall against the project's 44px rule:** the segmented control
options (the theme switch, and the part/source filters on Mistakes and Vocabulary)
are **36px** tall. That passes WCAG 2.2 AA (24px) but not this project's own rule.
The `.tab` primitive has the same 36px size but is not used anywhere. Not changed
in this branch; the fix is to give `.segmented__option span` a `min-height` of
`var(--tap-min)`, which makes the control 8px taller.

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
clipped sidebar.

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

If the meter never moves on iPhone, the recording should still work and a plain
pulsing dot should show instead. That is the designed fallback, so report it but it
is not a failure.

## 3. Keyboard only (desktop)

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
- ☐ Windows High Contrast (Settings → Accessibility → Contrast themes): buttons and inputs keep visible borders.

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
