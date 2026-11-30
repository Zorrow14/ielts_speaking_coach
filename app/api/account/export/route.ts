/**
 * GET /api/account/export: everything the signed-in user's account holds, as one
 * JSON download (MULTI_USER.md section 6), streamed as compact JSON. Limited to
 * EXPORT_PER_HOUR per user, and allowed in maintenance mode. The log line
 * carries the route, user id, status and duration, and nothing of the content.
 *
 * Every await sits inside the try. The export function filters every statement
 * by user_id and leaves out secrets (see EXPORTED_TABLES / NOT_EXPORTED).
 */
import { exportJsonStream } from "@/lib/auth/export-stream";
import { isCrossSiteRequest } from "@/lib/auth/fetch-site";
import { keyHash } from "@/lib/auth/keys";
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { exportAccount } from "@/lib/db/account";
import { RequestLog, errorResponse } from "@/lib/log";
import { EXPORT_PER_HOUR, consumeLimit } from "@/lib/rate-limit";

export async function GET(request: Request) {
  const log = new RequestLog("/api/account/export", "GET");

  try {
    // Works while the app is paused (USERS_ENABLED=0): people can always take
    // their data out. Disabled and ended sessions are still refused.
    const current = await requireUser(log, { allowMaintenance: true });
    if (!current.ok) return current.response;

    // The Lax cookie is sent on cross-site top-level navigations; refuse those
    // before they spend the budget or force a download.
    if (isCrossSiteRequest(request.headers.get("sec-fetch-site"))) {
      return errorResponse(log, 403, "Open Settings and use the download button.", {
        errorKind: "cross_site",
        detail: "cross-site export request",
      });
    }

    const allowed = await dbCall("exportLimit", () =>
      consumeLimit("export_user", keyHash("export_user", current.user.id), EXPORT_PER_HOUR),
    );
    if (!allowed) {
      return errorResponse(
        log,
        429,
        `You can download your data ${EXPORT_PER_HOUR} times an hour. Try again later.`,
        { errorKind: "quota_export", detail: "export limit reached" },
      );
    }

    const result = await dbCall("exportAccount", () => exportAccount(current.user.id));
    if (!result) {
      return errorResponse(log, 404, "Account not found.", {
        errorKind: "not_found",
        detail: "no such account",
      });
    }

    const day = new Date().toISOString().slice(0, 10);
    return log.finish(
      new Response(exportJsonStream(result), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="ielts-coach-export-${day}.json"`,
          "Cache-Control": "no-store",
        },
      }),
    );
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not export your data. Try again in a moment.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
