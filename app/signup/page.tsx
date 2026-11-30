import Link from "next/link";
import AuthCard from "@/components/AuthCard";
import AuthMessages from "@/components/AuthMessages";
import Icon from "@/components/Icon";
import ProviderButtons from "@/components/ProviderButtons";
import { redirectIfSignedIn, signupPageState } from "@/lib/auth/page-state";
import {
  checkInviteCode,
  requestEmailSignup,
  signUpWithProvider,
} from "./actions";

type Param = string | string[] | undefined;

/**
 * Sign-up is by invite. The page has three states, decided on the server:
 * closed, waiting for an invite code, or (with a valid invite) choose how to
 * sign up. Messages come only from messageFor().
 */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: Param; notice?: Param }>;
}) {
  await redirectIfSignedIn();
  const [state, { error, notice }] = await Promise.all([
    signupPageState(),
    searchParams,
  ]);
  const sent = (Array.isArray(notice) ? notice[0] : notice) === "signup_sent";

  const toLogin = (
    <Link className="button button--ghost" href="/login">
      Already have an account? Sign in
    </Link>
  );

  if (state === "closed") {
    return (
      <AuthCard id="signup-title" title="Sign-up is closed">
        <AuthMessages error={error} />
        <p className="notice" role="status">
          New accounts are not being created right now. If you already have an
          account, you can still sign in.
        </p>
        <div className="auth-links">{toLogin}</div>
      </AuthCard>
    );
  }

  if (state === "need_invite") {
    return (
      <AuthCard
        id="signup-title"
        title="Create an account"
        lede="This app is invite-only. Enter the invite code you were given."
      >
        <AuthMessages error={error} notice={notice} />
        <form action={checkInviteCode} className="auth-form">
          <div className="field">
            <label htmlFor="invite-code">Invite code</label>
            <input
              id="invite-code"
              name="code"
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              aria-describedby="invite-code-hint"
            />
            <p id="invite-code-hint" className="field__hint">
              Looks like XXXX-XXXX-XXXX-XXXX.
            </p>
          </div>
          <button type="submit" className="button button--large button--block">
            Continue
            <Icon name="arrowRight" />
          </button>
        </form>
        <div className="auth-links">{toLogin}</div>
      </AuthCard>
    );
  }

  if (sent) {
    return (
      <AuthCard id="signup-title" title="Check your inbox">
        <AuthMessages error={error} notice={notice} />
        <p className="login__lede">
          If that address can be used, a message with a link to finish creating
          your account is on its way. Open the link on this device to choose a
          password.
        </p>
        <div className="auth-links">
          <Link className="button button--ghost" href="/signup">
            Use a different address
          </Link>
          {toLogin}
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      id="signup-title"
      title="Create an account"
      lede="Your invite is accepted. Choose how you want to sign in."
    >
      <AuthMessages error={error} notice={notice} />

      <ProviderButtons action={signUpWithProvider} />

      <div className="divider" role="separator">
        <span className="divider__text">or</span>
      </div>

      <form action={requestEmailSignup} className="auth-form">
        <div className="field">
          <label htmlFor="signup-email">Email</label>
          <input
            id="signup-email"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
          <p className="field__hint">
            We will email you a link to set a password.
          </p>
        </div>
        <button type="submit" className="button button--large button--block">
          Email me a link
          <Icon name="arrowRight" />
        </button>
      </form>

      <div className="auth-links">{toLogin}</div>
    </AuthCard>
  );
}
