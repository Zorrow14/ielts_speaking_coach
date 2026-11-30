"use server";

/**
 * Settings actions (MULTI_USER.md 11d). Plain form posts and redirects, so they
 * work without JavaScript. Each starts with requirePageUser(); the decisions
 * live in lib/auth/settings-forms.ts, where their order is unit tested.
 *
 * redirect() and signIn()/signOut() work by throwing, so they are always called
 * OUTSIDE any try block. A database failure is logged as a summary (class,
 * step, SQLSTATE) and a fresh error with no cause is thrown, so the usual error
 * page shows and no driver text travels on.
 */
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { logAuthFailure } from "@/lib/auth/auth-log";
import { clientIp } from "@/lib/auth/client-ip";
import { LINK_COOKIE, sealedCookieOptions } from "@/lib/auth/cookies";
import { formString, outcome } from "@/lib/auth/forms";
import { seal } from "@/lib/auth/keys";
import { consumeLoginLimits } from "@/lib/auth/limits";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { requirePageUser } from "@/lib/auth/session";
import {
  computeLinkable,
  confirmEmailMatches,
  parseLinkProvider,
  parseReturnTo,
  runChangePassword,
} from "@/lib/auth/settings-forms";
import { dbCall } from "@/lib/db-guard";
import { AccountDeleteContention, deleteAccount } from "@/lib/db/account";
import {
  getAccountSummary,
  getPasswordHash,
  markNoticeSeen,
  setPasswordIfUnchanged,
} from "@/lib/db/identity";
import { RequestLog } from "@/lib/log";

function failed(event: string, error: unknown): never {
  logAuthFailure(event, error);
  throw new Error("The settings action could not be completed.");
}

export async function startLinkAction(form: FormData): Promise<void> {
  const log = new RequestLog("/settings", "POST");
  const user = await requirePageUser();
  log.setUser(user.id);

  // Recomputed here: the form is never trusted to say what is linkable.
  let provider: ReturnType<typeof parseLinkProvider> = null;
  try {
    const summary = await dbCall("settings.link.summary", () => getAccountSummary(user.id));
    if (summary) {
      provider = parseLinkProvider(
        formString(form, "provider", 16),
        computeLinkable(summary.methods),
      );
    }
  } catch (error) {
    failed("settings_link_failed", error);
  }
  if (!provider) redirect(outcome(log, "/settings?error=invalid_input"));

  (await cookies()).set(
    LINK_COOKIE,
    seal("link", { userId: user.id, provider }),
    sealedCookieOptions("link"),
  );
  outcome(log, "/settings");
  // Redirects to the provider by throwing a Next navigation error; it passes through.
  await signIn(provider, { redirectTo: "/settings" });
}

export async function changePasswordAction(form: FormData): Promise<void> {
  const log = new RequestLog("/settings", "POST");
  const user = await requirePageUser();
  log.setUser(user.id);

  const current = formString(form, "current", 2048);
  const password = formString(form, "password", 2048);
  const confirm = formString(form, "confirm", 2048);

  let result: Awaited<ReturnType<typeof runChangePassword>>;
  try {
    const summary = await dbCall("settings.password.summary", () => getAccountSummary(user.id));
    const ip = clientIp(await headers());
    result = await runChangePassword(
      {
        limitsAllowed: () => consumeLoginLimits(user.email, ip),
        getHash: () => dbCall("settings.password.hash", () => getPasswordHash(user.id)),
        verify: verifyPassword,
        hash: hashPassword,
        save: (expectedHash, newHash) =>
          dbCall("settings.password.save", () =>
            setPasswordIfUnchanged(user.id, expectedHash, newHash),
          ),
      },
      { hasPassword: summary?.hasPassword === true, current, password, confirm },
    );
  } catch (error) {
    failed("settings_password_failed", error);
  }

  if (result.signOut) {
    // A success, so not outcome(): its "error=" reading would log it as a refusal.
    log.finish(new Response(null, { status: 303 }));
    await signOut({ redirectTo: result.to });
  }
  redirect(outcome(log, result.to));
}

export async function deleteAccountAction(form: FormData): Promise<void> {
  const log = new RequestLog("/settings", "POST");
  const user = await requirePageUser();
  log.setUser(user.id);

  if (!confirmEmailMatches(formString(form, "confirmEmail", 512), user.email)) {
    redirect(outcome(log, "/settings?error=confirm_mismatch"));
  }

  let result: "deleted" | "last_admin" | "contention";
  try {
    // Contention is caught inside the dbCall callback: dbCall would otherwise
    // wrap it in a DatabaseError and hide the class.
    result = await dbCall("settings.deleteAccount", async () => {
      try {
        return await deleteAccount(user.id);
      } catch (error) {
        if (error instanceof AccountDeleteContention) return "contention" as const;
        throw error;
      }
    });
  } catch (error) {
    failed("settings_delete_failed", error);
  }

  if (result === "last_admin") redirect(outcome(log, "/settings?error=last_admin"));
  if (result === "contention") redirect(outcome(log, "/settings?error=try_again"));
  outcome(log, "/login?notice=account_deleted");
  await signOut({ redirectTo: "/login?notice=account_deleted" });
}

export async function dismissNoticeAction(form: FormData): Promise<void> {
  const log = new RequestLog("/", "POST");
  const user = await requirePageUser();
  log.setUser(user.id);

  try {
    await dbCall("settings.markNoticeSeen", () => markNoticeSeen(user.id));
  } catch (error) {
    failed("settings_notice_failed", error);
  }
  redirect(outcome(log, parseReturnTo(form.get("returnTo"))));
}
