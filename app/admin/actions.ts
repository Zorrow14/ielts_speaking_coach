"use server";

/**
 * Admin actions (MULTI_USER.md sections 7 and 11c).
 *
 * Each starts with requireAdminPage(): a non-admin gets a 404, a disabled or
 * ended session is sent to /auth/end, maintenance mode to /login, and nothing
 * below it runs. The db function then re-checks "enabled admin" in SQL, so a
 * stale session still cannot write.
 *
 * The invite code exists in exactly one place after creation: the value this
 * action returns to the form. It is never put in a redirect, cookie, log line
 * or the database (only its hash is stored).
 *
 * redirect() works by throwing, so it is always called OUTSIDE any try block.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { logAuthFailure } from "@/lib/auth/auth-log";
import {
  expiryFrom,
  parseDisabledFlag,
  parseId,
  parseInviteForm,
} from "@/lib/auth/admin-forms";
import { outcome } from "@/lib/auth/forms";
import { generateInviteCode } from "@/lib/auth/invite-code";
import { requireAdminPage } from "@/lib/auth/session";
import { dbCall } from "@/lib/db-guard";
import { setUserDisabled } from "@/lib/db/admin";
import { clearInviteLabel, createInvite, revokeInvite } from "@/lib/db/invites";
import { RequestLog } from "@/lib/log";

export type CreateInviteState =
  | { status: "idle" }
  | {
      status: "created";
      code: string;
      maxUses: number;
      expiresAt: string;
      label: string | null;
    }
  | { status: "error"; message: string };

const CREATE_INVALID = "Check the values: 1 to 50 uses, 1 to 30 days, and a label of 60 characters or fewer.";
const CREATE_REFUSED = "The invite could not be created.";
const CREATE_UNAVAILABLE = "Something went wrong on our side. Please try again in a moment.";

export async function createInviteAction(
  _previous: CreateInviteState,
  form: FormData,
): Promise<CreateInviteState> {
  const log = new RequestLog("/admin", "POST");
  const admin = await requireAdminPage();
  log.setUser(admin.id);

  const input = parseInviteForm(form);
  if (!input) {
    outcome(log, "/admin?error=invalid_input");
    return { status: "error", message: CREATE_INVALID };
  }

  try {
    const fresh = generateInviteCode();
    const expiresAt = expiryFrom(new Date(), input.expiresInDays);
    const created = await dbCall("admin.createInvite", () =>
      createInvite(admin.id, {
        codeHash: fresh.codeHash,
        maxUses: input.maxUses,
        expiresAt,
        label: input.label,
      }),
    );
    if (!created) {
      outcome(log, "/admin?error=not_found");
      return { status: "error", message: CREATE_REFUSED };
    }
    revalidatePath("/admin");
    outcome(log, "/admin?notice=invite_created");
    return {
      status: "created",
      code: fresh.display,
      maxUses: input.maxUses,
      expiresAt: expiresAt.toISOString(),
      label: input.label,
    };
  } catch (error) {
    logAuthFailure("admin_invite_create_failed", error);
    return { status: "error", message: CREATE_UNAVAILABLE };
  }
}

/**
 * A failed write is the usual error page, not "not found": the admin must not
 * read an outage as "that invite does not exist". The summary is logged, and a
 * fresh error with no cause is thrown so nothing from the driver travels on.
 */
function failed(event: string, error: unknown): never {
  logAuthFailure(event, error);
  throw new Error("The admin action could not be completed.");
}

/** Shared tail: run one write, log it, and pick the redirect. */
async function runInviteWrite(
  form: FormData,
  step: string,
  event: string,
  notice: string,
  write: (adminId: string, inviteId: string) => Promise<boolean>,
): Promise<string> {
  const log = new RequestLog("/admin", "POST");
  const admin = await requireAdminPage();
  log.setUser(admin.id);

  const inviteId = parseId(form.get("inviteId"));
  if (!inviteId) return outcome(log, "/admin?error=invalid_input");

  try {
    const done = await dbCall(step, () => write(admin.id, inviteId));
    if (!done) return outcome(log, "/admin?error=not_found");
  } catch (error) {
    failed(event, error);
  }
  revalidatePath("/admin");
  return outcome(log, `/admin?notice=${notice}`);
}

export async function revokeInviteAction(form: FormData): Promise<void> {
  await requireAdminPage();
  redirect(
    await runInviteWrite(form, "admin.revokeInvite", "admin_invite_revoke_failed", "invite_revoked", revokeInvite),
  );
}

export async function clearInviteLabelAction(form: FormData): Promise<void> {
  await requireAdminPage();
  redirect(
    await runInviteWrite(form, "admin.clearInviteLabel", "admin_invite_clear_failed", "label_cleared", clearInviteLabel),
  );
}

export async function setUserDisabledAction(form: FormData): Promise<void> {
  const log = new RequestLog("/admin", "POST");
  const admin = await requireAdminPage();
  log.setUser(admin.id);

  const userId = parseId(form.get("userId"));
  const disabled = parseDisabledFlag(form.get("disabled"));
  if (!userId || disabled === null) redirect(outcome(log, "/admin?error=invalid_input"));

  let to: string;
  try {
    const done = await dbCall("admin.setUserDisabled", () =>
      setUserDisabled(admin.id, userId, disabled),
    );
    to = done
      ? `/admin?notice=${disabled ? "user_disabled" : "user_enabled"}`
      : "/admin?error=not_found";
  } catch (error) {
    failed("admin_user_disable_failed", error);
  }
  if (!to.includes("error=")) revalidatePath("/admin");
  redirect(outcome(log, to));
}
