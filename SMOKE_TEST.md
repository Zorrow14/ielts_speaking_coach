# Smoke test

Two halves:

1. **`npm run smoke -- <url>`**: about ten seconds, no sign-in, run from any
   machine. It proves the deployment is up, the schema matches, routes are
   protected and the security headers are on. Run it first; if it fails, the
   phone test is pointless.
2. **The phone checklist below**: about fifteen minutes, signed in, one real
   answer recorded end to end. This is what the automated check cannot do. It
   is the only proof that the core loop works in production.

```powershell
npm run smoke -- https://ieltsspeakingcoach.vercel.app
```

All nine rows should say `PASS`, and the health row should show
`schema N/N applied` with the two numbers equal. Exit code 0 means everything
passed; 1 means a check failed.

---

## Before you start

- **Use the production URL**, `https://ieltsspeakingcoach.vercel.app`, not a
  preview URL. Previews may sit behind Vercel's login wall, and today they share
  the production database (see DEPLOY.md section 2).
- **Note the time zone.** Vercel shows log times in your browser's local time.
  Write down times in the same zone, to the minute.
- **This test writes real data**: one Part 1 session of four answers, one retry
  and one notebook phrase. That is intended, because it is your own history.
  Delete the phrase from `/vocab` afterwards if you don't want it.
- **Budget**: one session uses about 10 of the 40 daily Gemini requests
  (4 questions, 4 evaluations, 1 retry, plus any model answer you open).

### Capturing a failure

For every step, if it fails, write down three things:

1. **The exact on-screen message**, word for word, or take a screenshot.
2. **The time**, to the minute, from the phone's clock.
3. **The request id**, if you can get it (see below).

**Where the request id is.** Every API error the app returns carries a
`requestId` in its JSON body and an `x-request-id` response header. **Under the
error message the app shows `Reference 1a2b3c4d`**: the first 8 characters of
that id. This appears on practice errors (question loading and marking), the
comparison, the band 7.5 example, saving a phrase, and the "Something broke"
page, where it is the start of Next's error digest. Tap the code to copy it.
It never contains anything you said.

- **To find the log line from it**: Vercel → Logs → paste the 8 characters
  into the search box. They match the start of the `requestId` in exactly one
  `"event":"request"` line (or the digest in the server's error line).
- **No reference shown?** The request never reached the server (no connection,
  or a timeout), so there is no log line to find. The message and the time are
  then all there is.
- **On desktop**, the full id is also in DevTools → Network: click the failed request (red,
  `question`, `evaluate`, `vocab` or `model-answer`), and read `requestId` from
  the Response tab or `x-request-id` from the Headers tab.
- **To get it from a phone**, connect the phone to a computer:
  - iPhone: Settings → Apps → Safari → Advanced → Web Inspector on. Then on a
    Mac, use Safari → Develop → *your iPhone* → the page. Network tab.
  - Android: on a computer, open Chrome and go to `chrome://inspect`, then
    inspect the tab and open the Network tab.

**Finding the log line in Vercel.**

1. Vercel → the `ielts_speaking_coach` project → **Logs**. Runtime logs are kept
   only briefly on the Hobby plan (check Vercel's current retention limit), so
   look them up soon after the failure.
2. If you have the request id, paste it into the search box. Exactly one
   `"event":"request"` line matches.
3. If you don't, set the time range to a few minutes around the failure and
   filter **Request Path** to the route (`/api/evaluate` and so on). Look for a
   line with `"level":"error"` or `"warn"`.
4. The line has `status`, `errorKind` (for example `quota`, `timeout`,
   `schema_behind` or `validation`) and a short `detail`. It never contains your
   transcript, audio or any secret. Quote `errorKind` and `detail` when
   reporting.

---

## The checklist

Run it in full once on **iPhone Safari**, once on **Android Chrome**, and once on
**desktop**. The steps are the same everywhere; the variants at the end of each
step are what differs.

### 1. Sign in with GitHub

| | |
|---|---|
| **Do** | Open the production URL in a private or incognito tab. You should land on the sign-in page. Tap **Sign in with GitHub** and approve. |
| **Success** | You land on the home page with a greeting ("Good morning" and so on) and **Start today's practice**. |
| **On failure** | A bounce straight back to the sign-in page with no message means the GitHub OAuth callback URL is wrong (DEPLOY.md section 3). An "access denied" page means the allowlist refused your account. Capture the URL in the address bar (it contains `error=`) and the time. Vercel logs: path `/api/auth/callback/github`. |
| **iPhone** | Safari can open GitHub in the GitHub app if it is installed. If you come back signed out, sign in to github.com in Safari first and try again. |
| **Android** | Chrome may offer a Custom Tab; stay in it until you are returned to the app. |
| **Desktop** | Use a private window so an old session cookie cannot mask a problem. |

### 2. One full Part 1 session (four questions)

A Part 1 session is **four questions**. Each one is load question → record →
mark → result.

| | |
|---|---|
| **Do** | **Start today's practice** → **Part 1**. Wait for the first question. Tap **Start recording**, allow the microphone, and answer for 20 to 40 seconds in full sentences (at least 15 words, or it will not be marked). Tap **Stop and submit**. |
| **Success** | The header reads **Question 1 of 4**. While recording, the timer runs and the level meter bars move with your voice. After you stop, the status goes **Uploading**, then **Marking** ("The examiner is listening and thinking"), and a result appears within about 20 seconds. |
| **On failure** | Microphone errors appear before anything is sent; quote them exactly (for example "The microphone could not be opened. Check your browser's site permissions and try again."). After sending, a failure shows **That did not go through** with a message and a **Try again** button. Your recording is kept, so press it once and note whether it recovers. Capture the message, the time, and whether Try again worked. Vercel logs: `/api/question` if the question never loaded, `/api/evaluate` if marking failed. |
| **iPhone** | The first tap triggers Safari's microphone prompt. If you tapped Don't Allow: aA in the address bar → Website Settings → Microphone → Allow, then reload. **Check that the level meter moves**: it is the one part of the redesign that has only been tested on desktop. |
| **Android** | If the prompt never appears, check that the site has microphone permission: the lock icon → Permissions. |
| **Desktop** | Use a headset if you can. A laptop microphone near the fan lowers pronunciation confidence. |

Then tap **Next question** and repeat for questions 2, 3 and 4 (but read step 4
first, and do the retry on one of them). After question 4 the button reads
**Finish session**.

| | |
|---|---|
| **Success** | **Session complete** — "You answered 4 questions. Everything is saved." — with **Review this session**. |
| **On failure** | If it says fewer than 4, note which question did not count. |

### 3. The results screen

Check this on any one of the four results.

| | |
|---|---|
| **Success** | An overall estimate with **"AI estimate, not an official IELTS band"** directly under it. Four criteria: Fluency and Coherence, Lexical Resource and Grammatical Range and Accuracy each show a band, a bar, the same estimate label and quoted evidence from what you said. **Pronunciation** shows **"Indicator only, not a band"**, a confidence level, and **no band bar**. Below that: next steps, mistakes with corrections, and the transcript. |
| **On failure** | Any score without the estimate label, or Pronunciation drawn as a band, is a bug in its own right: screenshot it. A transcript that is not what you said suggests the audio is wrong (the format the browser chose), not the marking. |
| **All devices** | Tap **Show a Band 7.5 style example** once. It should appear in a few seconds. A failure here is `/api/model-answer` in the logs. |

### 4. Retry and compare

| | |
|---|---|
| **Do** | On a result (before tapping Next question), tap **Try this question again**. The same question comes back. Record a second answer that fixes one of the listed mistakes. |
| **Success** | The new result appears with **First attempt vs this one** underneath: a table of First, This time and Change for each criterion except Pronunciation, then the mistakes split into fixed, **Still there** and **New this time**. The question counter does not advance; a retry is not a new question. |
| **On failure** | **Could not load the comparison.** is the comparison request failing, not the marking. Capture it and the time. Vercel logs: path `/api/compare/<answer id>`. |
| **Phone (360–390 px wide)** | The Change column shows +0.5 or −0.5 without the word; that is intended. Nothing should scroll sideways. |

### 5. History survives a reload

| | |
|---|---|
| **Do** | On **Session complete**, tap **Review this session**. Then **reload the page** (pull down on mobile, or Ctrl+R / Cmd+R on desktop). Then open **History** from the navigation. |
| **Success** | After the reload, the session still shows all its answers with their full results, including the retry. History lists the session at the top with its part, topic and answer count. |
| **On failure** | An empty session after a reload means the save did not happen, even though a result was shown. That is the most serious possible failure: capture everything, and the `/api/evaluate` log lines for each answer. |

### 6. The progress page

| | |
|---|---|
| **Do** | Open **Progress**. |
| **Success** | The streak shows at least 1. With four answers the trend charts draw; with fewer than 3 they say **Not enough data yet** and give the count. Expand the data table under a chart; it lists the same numbers. **Baseline vs now** says there is nothing to compare yet, or shows the first and recent buckets. Retries are not in the trend line. |
| **On failure** | A 500 or error page here, when practice worked, usually means a missing migration. Run `npm run smoke` and look at the health row. |
| **Both themes** | Switch the theme (sidebar on desktop, **More** on a phone) and check the chart lines are still distinguishable. |

### 7. Save a phrase to the notebook

| | |
|---|---|
| **Do** | On any result with mistakes, under one correction, tap **Save this phrase**. The phrase is prefilled; tap **Save**. Then open **Vocabulary** (under **More** on a phone) and reload it. |
| **Success** | The button confirms it was saved. After the reload, the phrase is in the notebook with its source answer. |
| **On failure** | **Could not save that phrase.** is the server; **Could not reach the server. Check your connection.** is the network. Vercel logs: `/api/vocab`. If it saved but vanished after the reload, the POST failed silently, which should be impossible. Report it. |

### 8. Sign out

| | |
|---|---|
| **Do** | Desktop: **Sign out** at the bottom of the sidebar. Phone: **More** → **Sign out**. Then press Back, and then try opening `/history` directly. |
| **Success** | You land on the sign-in page. Back and the direct link both return you to sign-in; no history is visible. |
| **On failure** | Seeing any of your data after signing out is a security bug. Screenshot it and stop. |

---

## Reporting

One line per failure is enough:

```
step 2, iPhone Safari, 14:07 MYT, "That did not go through - Marking failed.",
Reference 1a2b3c4d (if shown), Try again recovered: no
```

Then the matching Vercel log line's `status`, `errorKind` and `detail`.
