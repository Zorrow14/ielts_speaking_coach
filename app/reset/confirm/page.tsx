import Link from "next/link";
import AuthCard from "@/components/AuthCard";
import AuthMessages from "@/components/AuthMessages";
import FragmentToken from "@/components/FragmentToken";
import { completeReset } from "../actions";

/** Landing page for the reset email link; the token is in the fragment. */
export default async function ResetConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; notice?: string | string[] }>;
}) {
  const { error, notice } = await searchParams;

  return (
    <AuthCard
      id="reset-confirm-title"
      title="Choose a new password"
      lede="Choose a new password for your account."
    >
      <AuthMessages error={error} notice={notice} />

      <form action={completeReset} className="auth-form">
        <div className="field">
          <label htmlFor="reset-password">New password</label>
          <input
            id="reset-password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
            aria-describedby="reset-password-hint"
          />
          <p id="reset-password-hint" className="field__hint">
            At least 10 characters. No other rules.
          </p>
        </div>
        <div className="field">
          <label htmlFor="reset-confirm">Confirm new password</label>
          <input
            id="reset-confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
          />
        </div>
        <FragmentToken submitLabel="Save password" />
      </form>

      <div className="auth-links">
        <Link className="button button--ghost" href="/login">
          Back to sign in
        </Link>
      </div>
    </AuthCard>
  );
}
