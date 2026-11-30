"use server";

/**
 * Password reset (MULTI_USER.md section 3).
 *
 * requestReset answers "Check your inbox" immediately and identically whether
 * or not the address has an account; the lookup, the token and the email all
 * happen in after(). completeReset spends a single-use token, sets the new
 * password and bumps session_version, which signs out every session.
 *
 * redirect() works by throwing, so it is always called OUTSIDE any try block.
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { logAuthEvent, logAuthFailure } from "@/lib/auth/auth-log";
import { clientIp } from "@/lib/auth/client-ip";
import { resetEmailFlow } from "@/lib/auth/email-flows";
import { resetFlowDeps } from "@/lib/auth/email-flows-deps";
import { formString, normaliseEmail, outcome } from "@/lib/auth/forms";
import { consumeIpLimit } from "@/lib/auth/limits";
import { completeResetFlow } from "@/lib/auth/token-flows";
import { resetDeps } from "@/lib/auth/token-flows-deps";
import { RequestLog } from "@/lib/log";

type RequestStep = { to: string; email?: string };

async function requestStep(formData: FormData): Promise<RequestStep> {
  if (!(await consumeIpLimit("reset_ip", clientIp(await headers())))) {
    return { to: "/reset?error=rate_limited" };
  }
  const email = normaliseEmail(formString(formData, "email", 512));
  // Whether the text looks like an address says nothing about any account.
  if (!email) return { to: "/reset?error=email_invalid" };
  return { to: "/reset?notice=reset_sent", email };
}

export async function requestReset(formData: FormData): Promise<void> {
  const log = new RequestLog("/reset", "POST");

  let step: RequestStep;
  try {
    step = await requestStep(formData);
  } catch (error) {
    logAuthFailure("auth_reset_request_failed", error);
    step = { to: "/reset?error=unavailable" };
  }

  const email = step.email;
  if (email) {
    // The body catches its own errors: Next logs an uncaught error from
    // after() with its message.
    after(async () => {
      try {
        const result = await resetEmailFlow(resetFlowDeps(), { email });
        if (result !== "sent") {
          logAuthEvent(`auth_reset_email_${result}`, { kind: result });
        }
      } catch (error) {
        logAuthFailure("auth_reset_email_failed", error);
      }
    });
  }
  redirect(outcome(log, step.to));
}

export async function completeReset(formData: FormData): Promise<void> {
  const log = new RequestLog("/reset/confirm", "POST");

  let to: string;
  try {
    to = await completeResetFlow(resetDeps(), {
      token: formString(formData, "token", 256),
      password: formString(formData, "password", 1024),
      confirm: formString(formData, "confirm", 1024),
    });
  } catch (error) {
    logAuthFailure("auth_reset_confirm_failed", error);
    to = "/reset/confirm?error=unavailable";
  }
  redirect(outcome(log, to));
}
