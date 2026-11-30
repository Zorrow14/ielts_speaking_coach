import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Terms (draft)" };

/**
 * Plain-English terms draft. Public: it reads no session. Limits match
 * MULTI_USER.md section 5 (10 marked answers a day for regular accounts).
 * Never claims legal compliance.
 */
export default function TermsPage() {
  return (
    <main className="shell legal">
      <header className="shell__header">
        <h1>Terms of use</h1>
        <p className="muted">The ground rules for using this app.</p>
      </header>

      <p className="notice" role="note">
        <span>
          <strong>Draft for review.</strong> These terms describe how the app
          works today. The owner has not reviewed them yet, and they are not
          legal advice or a claim of legal compliance.
        </span>
      </p>

      <section className="legal__section" aria-labelledby="service">
        <h2 id="service">The service</h2>
        <p>
          The app is free and invite-only. There is no guarantee that it will be
          available, or that it will stay as it is. It may be paused or ended at
          any time, and an account may be disabled.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="limits">
        <h2 id="limits">Limits</h2>
        <ul className="legal__list">
          <li>Regular accounts get 10 marked answers a day.</li>
          <li>
            All users share a daily limit, so it can run out before your own.
          </li>
          <li>There is also a per-minute limit on requests.</li>
        </ul>
        <p>These limits may change.</p>
      </section>

      <section className="legal__section" aria-labelledby="scores">
        <h2 id="scores">About the scores</h2>
        <p>
          Scores and feedback are AI estimates for practice. They are not
          official IELTS results and are not calibrated against examiners.
          Pronunciation is only an indicator. Nothing here guarantees any test
          outcome.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="use">
        <h2 id="use">Acceptable use</h2>
        <ul className="legal__list">
          <li>
            Record only your own voice. Do not record anyone else without their
            permission.
          </li>
          <li>
            Do not try to get around the limits, or to reach another
            person&apos;s account.
          </li>
          <li>Do not submit abusive content.</li>
        </ul>
      </section>

      <section className="legal__section" aria-labelledby="content">
        <h2 id="content">Your content</h2>
        <p>
          What you say and write stays yours. It is used only to give you
          feedback. See the <Link href="/privacy">privacy page</Link> for what
          is stored. You can download or delete it at any time in{" "}
          <Link href="/settings">Settings</Link>. While the app is paused for
          maintenance you can still download everything, using the link shown
          on the sign-in page.
        </p>
      </section>

      <section className="legal__section" aria-labelledby="contact">
        <h2 id="contact">Contact</h2>
        <p>[Owner: add a contact address]</p>
      </section>
    </main>
  );
}
