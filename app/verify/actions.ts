"use server";

/**
 * Finishing an email sign-up (MULTI_USER.md section 3, "On /verify").
 *
 * The account does not exist yet: it is created here, from a token that was
 * emailed, so nobody can create an account with an address they do not own.
 *
 * Order, and why:
 *   1. the per-IP token-submission limit, before anything costly;
 *   2. SIGNUP_MODE is re-checked, so closing sign-ups stops half-finished ones;
 *   3. the password rules and the confirmation are checked BEFORE the token is
 *      spent, so a typo does not burn a single-use link (the address comes
 *      back with the token in its fragment so the form can be tried again);
 *   4. the password is hashed (the limit already bounds how often);
 *   5. the token is consumed (delete ... returning, which is what makes it
 *      single-use);
 *   6. one statement redeems the invite, creates the user and its credentials
 *      account;
 *   7. every other pending token for that address is deleted;
 *   8. the person is signed in.
 *
 * redirect() works by throwing, so it is always called OUTSIDE any try block.
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { logAuthFailure } from "@/lib/auth/auth-log";
import { clientIp } from "@/lib/auth/client-ip";
import { formString, outcome } from "@/lib/auth/forms";
import { consumeIpLimit } from "@/lib/auth/limits";
import {
  checkPasswordRules,
  hashPassword,
  normalisePassword,
} from "@/lib/auth/password";
import { hashToken, looksLikeToken } from "@/lib/auth/secret-token";
import { signupMode } from "@/lib/auth/signup-mode";
import { dbCall } from "@/lib/db-guard";
import { createUserWithAccount } from "@/lib/db/identity";
import { consumeSignupToken, deleteSignupTokensForEmail } from "@/lib/db/tokens";
import { RequestLog } from "@/lib/log";

type Result = { to: string; signIn?: { email: string; password: string } };

/** The token goes back in the fragment only when it was NOT spent and has the shape of one of ours. */
function retryUrl(code: string, token: string): string {
  return looksLikeToken(token) ? `/verify?error=${code}#t=${token}` : `/verify?error=${code}`;
}

async function complete(formData: FormData): Promise<Result> {
  const token = formString(formData, "token", 256);
  const password = formString(formData, "password", 1024);
  const confirm = formString(formData, "confirm", 1024);

  if (!(await consumeIpLimit("token_ip", clientIp(await headers())))) {
    return { to: "/verify?error=rate_limited" };
  }
  if (signupMode() !== "invite") return { to: "/verify?error=signup_closed" };
  if (!looksLikeToken(token)) return { to: "/verify?error=token_invalid" };

  if (checkPasswordRules(password) !== "ok") return { to: retryUrl("password_rules", token) };
  if (normalisePassword(password) !== normalisePassword(confirm)) {
    return { to: retryUrl("password_mismatch", token) };
  }

  const passwordHash = await hashPassword(password);

  const pending = await dbCall("consumeSignupToken", () =>
    consumeSignupToken(hashToken(token)),
  );
  if (!pending) return { to: "/verify?error=token_invalid" };

  const created = await dbCall("createUserWithAccount", () =>
    createUserWithAccount({
      provider: "credentials",
      providerAccountId: "self",
      email: pending.email,
      emailVerified: true,
      inviteId: pending.inviteId,
      passwordHash,
    }),
  );
  if ("error" in created) {
    return {
      to:
        created.error === "invite_unavailable"
          ? "/verify?error=invite_invalid"
          : "/verify?error=email_in_use",
    };
  }

  await dbCall("deleteSignupTokensForEmail", () =>
    deleteSignupTokensForEmail(pending.email),
  );
  return { to: "/", signIn: { email: pending.email, password } };
}

export async function completeSignup(formData: FormData): Promise<void> {
  const log = new RequestLog("/verify", "POST");

  let result: Result;
  try {
    result = await complete(formData);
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
