/**
 * Shown once to a new account, on home and the practice index, until they
 * press "Got it". A server component: the button is a plain form posting to
 * dismissNoticeAction, so it works without JavaScript.
 */
import { dismissNoticeAction } from "@/app/settings/actions";

export default function FirstRunNotice({ returnTo }: { returnTo: "/" | "/practice" }) {
  return (
    <section className="card first-run" aria-labelledby="first-run-title">
      <h2 id="first-run-title" className="first-run__title">
        Before you start
      </h2>
      <p>
        Every score is an AI estimate, not an official IELTS band, and it has not been
        calibrated against official IELTS examiners.
      </p>
      <p>Pronunciation is shown only as an indicator, never as a band.</p>
      <form action={dismissNoticeAction}>
        <input type="hidden" name="returnTo" value={returnTo} />
        <button type="submit" className="button">
          Got it
        </button>
      </form>
    </section>
  );
}
