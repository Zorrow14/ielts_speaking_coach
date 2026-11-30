import Link from "next/link";
import AuthCard from "@/components/AuthCard";
import AuthMessages from "@/components/AuthMessages";
import FragmentToken from "@/components/FragmentToken";
import { completeSignup } from "./actions";

/**
 * Landing page for the sign-up email link. The token travels in the address
 * fragment, so it is read in the browser (FragmentToken) and never sent to
 * the server until the form is submitted.
 */
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; notice?: string | string[] }>;
}) {
  const { error, notice } = await searchParams;

  return (
    <AuthCard
      id="verify-title"
      title="Choose a password"
      lede="Your email is confirmed. Choose a password to finish creating your account."
    >
      <AuthMessages error={error} notice={notice} />

      <form action={completeSignup} className="auth-form">
        <div className="field">
          <label htmlFor="verify-password">Password</label>
          <input
            id="verify-password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
            aria-describedby="verify-password-hint"
          />
          <p id="verify-password-hint" className="field__hint">
            At least 10 characters. No other rules.
          </p>
        </div>
        <div className="field">
          <label htmlFor="verify-confirm">Confirm password</label>
          <input
            id="verify-confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
          />
        </div>
        <FragmentToken submitLabel="Create account" />
      </form>

      <div className="auth-links">
        <Link className="button button--ghost" href="/login">
          Back to sign in
        </Link>
      </div>
    </AuthCard>
  );
}
