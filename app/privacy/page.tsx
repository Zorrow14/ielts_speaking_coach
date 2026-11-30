import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Privacy (draft)" };

/**
 * Plain-English privacy draft. Written from what the app does (lib/db/schema.ts,
 * lib/theme.ts, lib/auth/cookies.ts, MULTI_USER.md sections 5, 6 and 11d).
 * Public: it reads no session. Never claims legal compliance.
 */
export default function PrivacyPage() {
  return (
    <main className="shell legal">
      <header className="shell__header">
        <h1>Privacy</h1>
        <p className="muted">What this app stores, and what happens to it.</p>
      </header>

      <p className="notice" role="note">
        <span>
          <strong>Draft for review.</strong> This page describes what the app
          does. The owner has not reviewed it yet, and it is not legal advice or
          a claim of legal compliance.
        </span>
      </p>

      <section className="legal__section" aria-labelledby="who">
        <h2 id="who">Who runs this</h2>
        <p>
          This is a small practice app run by one individual, for invited people
          only. It is not a company service.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="stored">
        <h2 id="stored">What is stored</h2>
        <ul className="legal__list">
          <li>Your account email, and whether it has been verified.</li>
          <li>
            Which sign-in methods you use (Google, GitHub, email and password),
            and when each was added.
          </li>
          <li>
            Your practice sessions, and your answers as{" "}
            <strong>transcripts</strong> (text).
          </li>
          <li>
            The feedback and scores you were given, and the mistakes found in
            your answers.
          </li>
          <li>Your vocabulary notebook.</li>
          <li>
            A log of which features you used and when. The daily limits count
            from it.
          </li>
          <li>
            If you use a password, only a scrypt hash of it. The password itself
            is never kept.
          </li>
        </ul>
      </section>

      <section className="legal__section" aria-labelledby="audio">
        <h2 id="audio">Your audio</h2>
        <p>
          <strong>Audio is never stored.</strong> Your recording is sent to
          Google&apos;s Gemini API, which transcribes it and marks it. The app
          then discards it. Google handles what it receives under Google&apos;s
          own terms.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="scores">
        <h2 id="scores">About the scores</h2>
        <p>
          Scores are AI estimates. They are{" "}
          <strong>not calibrated against official IELTS examiners</strong> and
          are not official IELTS bands. Pronunciation is only an indicator, not
          a band.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="admin">
        <h2 id="admin">What the admin can see</h2>
        <p>
          The admin can see your email, whether it is verified, your sign-in
          methods, when your account was created and when you were last active.
          The admin <strong>cannot see your answers, transcripts or
          feedback</strong> through the app. Invites can carry a label written
          by the admin, for example a name to remember who the invite was for.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="services">
        <h2 id="services">Who else handles data</h2>
        <ul className="legal__list">
          <li>Neon hosts the database.</li>
          <li>Vercel hosts the app.</li>
          <li>
            Google&apos;s Gemini API processes your audio and transcript to mark
            your answer, under Google&apos;s own terms.
          </li>
          <li>
            Sign-up and password reset emails are sent from the owner&apos;s
            Gmail account.
          </li>
        </ul>
      </section>

      <section className="legal__section" aria-labelledby="cookies">
        <h2 id="cookies">Cookies</h2>
        <ul className="legal__list">
          <li>A sign-in session cookie, so you stay signed in.</li>
          <li>A theme cookie that remembers light, dark or system.</li>
          <li>
            Short-lived invite and link cookies, used only while you sign up or
            link another sign-in method.
          </li>
        </ul>
        <p>There are no analytics, advertising or tracking cookies.</p>
      </section>

      <section className="legal__section" aria-labelledby="logs">
        <h2 id="logs">Logs</h2>
        <p>
          Request logs hold a random user id, the route, how long the request
          took and the kind of error. They never hold your email, transcript,
          audio or password.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="yours">
        <h2 id="yours">Download or delete your data</h2>
        <p>
          In <Link href="/settings">Settings</Link>, choose{" "}
          <strong>Download all my data</strong> to get a JSON file of what is
          stored about you. Choose <strong>Delete account</strong> to remove your
          account and everything in it. Deletion is immediate and permanent.
        </p>
        <p>
          Deleted data may survive in database backups for a limited time. The
          database provider&apos;s restore window is currently 6 hours. A
          snapshot backup the owner takes before maintenance may last longer.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="contact">
        <h2 id="contact">Contact</h2>
        <p>[Owner: add a contact address]</p>
        <p className="muted">
          See also the <Link href="/terms">terms of use</Link>.
        </p>
      </section>
    </main>
  );
}
