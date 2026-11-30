"use server";

/**
 * Server actions for /signup (MULTI_USER.md sections 2 and 3).
 *
 * The order in every action is the same, and none of the early checks depends
 * on an email: per-IP limit, then the mode, then the invite. Only after those
 * does anything that could depend on whether an email has an account run, and
 * for the email path that work happens in after(), so timing reveals nothing.
 *
 * redirect() works by throwing, so it is always called OUTSIDE any try block.
 */
import { cookies, headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { after } from "next/server";
import { signIn } from "@/auth";
import { logAuthEvent, logAuthFailure } from "@/lib/auth/auth-log";
import { clientIp } from "@/lib/auth/client-ip";
import { INVITE_COOKIE, sealedCookieOptions } from "@/lib/auth/cookies";
import { signupEmailFlow } from "@/lib/auth/email-flows";
import { signupFlowDeps } from "@/lib/auth/email-flows-deps";
import { formString, oneOf, outcome } from "@/lib/auth/forms";
import { hashEnteredInviteCode } from "@/lib/auth/invite-code";
import { open, seal } from "@/lib/auth/keys";
import { consumeIpLimit } from "@/lib/auth/limits";
import { signupMode } from "@/lib/auth/signup-mode";
import { emailSignupStep, type EmailStep } from "@/lib/auth/signup-step";
import { dbCall } from "@/lib/db-guard";
import { checkInvite, checkInviteById } from "@/lib/db/invites";
import { RequestLog } from "@/lib/log";

const PROVIDERS = ["google", "github"] as const;

/** The invite id from the sealed cookie, or null when absent, forged, wrong-purpose or expired. */
async function inviteFromCookie(): Promise<string | null> {
  const sealed = open<{ inviteId: string }>(
    "invite",
    (await cookies()).get(INVITE_COOKIE)?.value,
  );
  return sealed && typeof sealed.inviteId === "string" ? sealed.inviteId : null;
}

/** The three checks that come first and depend on no email. Null means go on. */
async function gate(): Promise<string | null> {
  if (!(await consumeIpLimit("signup_ip", clientIp(await headers())))) {
    return "/signup?error=rate_limited";
  }
  if (signupMode() !== "invite") return "/signup?error=signup_closed";
  return null;
}

/** Runs one step; any unexpected failure becomes `?error=unavailable`, never a bare 500. */
async function guarded(event: string, step: () => Promise<string>): Promise<string> {
  try {
    return await step();
  } catch (error) {
    logAuthFailure(event, error);
    return "/signup?error=unavailable";
  }
}

export async function checkInviteCode(formData: FormData): Promise<void> {
  const log = new RequestLog("/signup", "POST");
  const to = await guarded("auth_invite_check_failed", async () => {
    const refused = await gate();
    if (refused) return refused;

    // A malformed code is "invalid", the same answer as an unknown one.
    const codeHash = hashEnteredInviteCode(formString(formData, "code", 128));
    const found = codeHash ? await dbCall("checkInvite", () => checkInvite(codeHash)) : null;
    if (!found) return "/signup?error=invite_invalid";

    // Holds the invite's id, never the code: the code must not reach a cookie,
    // a URL or a log. Redemption happens later, atomically, when the user is created.
    (await cookies()).set(
      INVITE_COOKIE,
      seal("invite", { inviteId: found.inviteId }),
      sealedCookieOptions("invite"),
    );
    return "/signup";
  });
  redirect(outcome(log, to));
}

export async function signUpWithProvider(formData: FormData): Promise<void> {
  const log = new RequestLog("/signup", "POST");
  const provider = oneOf(formString(formData, "provider", 16), PROVIDERS);

  // "" means every check passed.
  const refused = await guarded("auth_signup_provider_failed", async () => {
    const stop = await gate();
    if (stop) return stop;
    if (!provider) return "/signup?error=credentials";
    if (!(await inviteFromCookie())) return "/signup?error=invite_required";
    return "";
  });
  if (refused !== "" || !provider) {
    redirect(outcome(log, refused || "/signup?error=credentials"));
  }

  // The callback decides again (mode, invite, email) before anything is
  // created. signIn() redirects to the provider by throwing a Next navigation
  // error, which must pass through: unstable_rethrow rethrows those and
  // returns for anything else.
  let failed = false;
  try {
    await signIn(provider, { redirectTo: "/" });
  } catch (error) {
    unstable_rethrow(error);
    logAuthFailure("auth_signup_provider_failed", error);
    failed = true;
  }
  if (failed) redirect(outcome(log, "/signup?error=unavailable"));
}

export async function requestEmailSignup(formData: FormData): Promise<void> {
  const log = new RequestLog("/signup", "POST");

  let step: EmailStep;
  try {
    step = await emailSignupStep(
      {
        gate,
        inviteFromCookie,
        checkInviteById: (id) => dbCall("checkInviteById", () => checkInviteById(id)),
      },
      formString(formData, "email", 512),
    );
  } catch (error) {
    logAuthFailure("auth_signup_email_failed", error);
    step = { to: "/signup?error=unavailable" };
  }

  const pending = step.pending;
  if (pending) {
    // Everything that depends on whether the address has an account runs after
    // the response is sent. The body catches its own errors: Next logs an
    // uncaught error from after() WITH its message, which could carry parameters.
    after(async () => {
      try {
        const result = await signupEmailFlow(signupFlowDeps(), pending);
        if (result !== "sent" && result !== "sent_existing") {
          logAuthEvent(`auth_signup_email_${result}`, { kind: result });
        }
      } catch (error) {
        logAuthFailure("auth_signup_email_failed", error);
      }
    });
  }
  redirect(outcome(log, step.to));
}
