/**
 * Whether to show the first-run notice (MULTI_USER.md 11d). True only when the
 * account exists and has never dismissed it. Any doubt - a database failure, a
 * vanished user - is false, so the notice can never block the app. The failure
 * is logged as a class name, step and SQLSTATE only.
 */
import { dbCall } from "../db-guard";
import { getAccountSummary } from "../db/identity";
import { logAuthFailure } from "./auth-log";

export async function firstRunNoticeNeeded(userId: string): Promise<boolean> {
  try {
    const summary = await dbCall("firstRunNotice", () => getAccountSummary(userId));
    return summary !== null && summary.noticeSeenAt === null;
  } catch (error) {
    logAuthFailure("first_run_notice_failed", error);
    return false;
  }
}
