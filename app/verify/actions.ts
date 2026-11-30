"use server";

/**
 * Finishing an email sign-up (MULTI_USER.md section 3, "On /verify").
 *
 * The account does not exist yet: it is created here, from a token that was
 * emailed, so nobody can create an account with an address they do not own.
 *
 * The order of operations (limit, mode re-check, rules, read-only token peek,
 * hash, consume, create) lives in lib/auth/token-flows.ts, where it is unit
 * tested. Errors redirect with no fragment: the token is never sent back; the
 * page keeps it across a same-route navigation.
 *
 * redirect() works by throwing, so it is always called OUTSIDE any try block.
 */
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { logAuthFailure } from "@/lib/auth/auth-log";
import { formString, outcome } from "@/lib/auth/forms";
import { completeSignupFlow, type VerifyResult } from "@/lib/auth/token-flows";
import { verifyDeps } from "@/lib/auth/token-flows-deps";
import { RequestLog } from "@/lib/log";

export async function completeSignup(formData: FormData): Promise<void> {
  const log = new RequestLog("/verify", "POST");

  let result: VerifyResult;
  try {
    result = await completeSignupFlow(verifyDeps(), {
      token: formString(formData, "token", 256),
      password: formString(formData, "password", 1024),
      confirm: formString(formData, "confirm", 1024),
    });
  } catch (error) {
    logAuthFailure("auth_verify_failed", error);
    result = { to: "/verify?error=unavailable" };
  }

  let to = result.to;
  if (result.signIn) {
    try {
      await signIn("credentials", { ...result.signIn, redirect: false, redirectTo: "/" });
    } catch (error) {
      // The account exists; only the automatic sign-in failed. Send them to
      // the sign-in page rather than reporting an error that is not one.
      logAuthFailure("auth_verify_signin_failed", error);
      to = "/login";
    }
  }
  redirect(outcome(log, to));
}
