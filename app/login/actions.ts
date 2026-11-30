"use server";

/**
 * Server actions for /login. Each answers with a redirect: to the provider, to
 * "/" on success, or back to /login?error=<code>. The page renders the code
 * only through messageFor(), so unknown values never show raw.
 *
 * redirect() works by throwing, so it is always called OUTSIDE any try block.
 */
import { redirect, unstable_rethrow } from "next/navigation";
import { signIn } from "@/auth";
import { formString, oneOf, outcome } from "@/lib/auth/forms";
import { classifyLoginError } from "@/lib/auth/login-errors";
import { logAuthFailure } from "@/lib/auth/auth-log";
import { RequestLog } from "@/lib/log";

const PROVIDERS = ["google", "github"] as const;

export async function signInWithProvider(formData: FormData): Promise<void> {
  const provider = oneOf(formString(formData, "provider", 16), PROVIDERS);
  if (!provider) {
    redirect(outcome(new RequestLog("/login", "POST"), "/login?error=credentials"));
  }
  // Starts the OAuth round trip; a brand-new identity is decided in the
  // signIn callback (invite, mode), not here. signIn() redirects to the
  // provider by throwing a Next navigation error, which must pass through:
  // unstable_rethrow rethrows those and returns for anything else.
  let failed = false;
  try {
    await signIn(provider, { redirectTo: "/" });
  } catch (error) {
    unstable_rethrow(error);
    logAuthFailure("auth_login_provider_failed", error);
    failed = true;
  }
  if (failed) redirect(outcome(new RequestLog("/login", "POST"), "/login?error=unavailable"));
}

export async function signInWithPassword(formData: FormData): Promise<void> {
  const log = new RequestLog("/login", "POST");
  // Passed through untouched: authorize() consumes the limits, then validates.
  const email = formString(formData, "email", 512);
  const password = formString(formData, "password", 2048);

  let failure: string | null = null;
  try {
    await signIn("credentials", { email, password, redirect: false, redirectTo: "/" });
  } catch (error) {
    unstable_rethrow(error);
    failure = classifyLoginError(error);
    if (failure === "unavailable") logAuthFailure("auth_login_failed", error);
  }
  redirect(outcome(log, failure ? `/login?error=${failure}` : "/"));
}
