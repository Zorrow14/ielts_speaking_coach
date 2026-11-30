import Link from "next/link";
import AuthCard from "@/components/AuthCard";
import AuthMessages from "@/components/AuthMessages";
import Icon from "@/components/Icon";
import { requestReset } from "./actions";

/** Ask for a password-reset link. The reply never says whether the address has an account. */
export default async function ResetPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; notice?: string | string[] }>;
}) {
  const { error, notice } = await searchParams;

  return (
    <AuthCard
      id="reset-title"
      title="Reset your password"
      lede="Enter your email and we will send a link to choose a new password, if the address has an account."
    >
      <AuthMessages error={error} notice={notice} />

      <form action={requestReset} className="auth-form">
        <div className="field">
          <label htmlFor="reset-email">Email</label>
          <input
            id="reset-email"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
        </div>
        <button type="submit" className="button button--large button--block">
          Email me a link
          <Icon name="arrowRight" />
        </button>
      </form>

      <div className="auth-links">
        <Link className="button button--ghost" href="/login">
          Back to sign in
        </Link>
      </div>
    </AuthCard>
  );
}
