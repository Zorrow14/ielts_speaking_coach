/**
 * What /settings reads. Server only, and deliberately not a "use server" file.
 *
 * requirePageUser() runs first, so a disabled user, an ended session and
 * maintenance mode are handled before any query. The summary read goes through
 * dbCall, so a database failure reaches the error page as a classified
 * DatabaseError, never driver text.
 *
 * A null summary means the account vanished between the session check and this
 * read (for instance deleted in another tab): the session is ended via
 * /auth/end, which clears the cookie.
 */
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { computeLinkable, type LinkProvider } from "@/lib/auth/settings-forms";
import { dbCall } from "@/lib/db-guard";
import { getAccountSummary, type AccountSummary } from "@/lib/db/identity";

export type SettingsPageData = {
  summary: AccountSummary;
  linkable: LinkProvider[];
};

export async function loadSettingsPage(): Promise<SettingsPageData> {
  const user = await requirePageUser();
  const summary = await dbCall("settings.summary", () => getAccountSummary(user.id));
  if (!summary) redirect("/auth/end?reason=ended");
  return { summary, linkable: computeLinkable(summary.methods) };
}
