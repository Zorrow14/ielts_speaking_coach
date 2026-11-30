/**
 * GET /api/account/export: everything the signed-in user's account holds, as one
 * JSON download (MULTI_USER.md section 6). Counted against no cap. The log line
 * carries the route, user id, status and duration, and nothing of the content.
 *
 * Every await sits inside the try. The export function filters every statement
 * by user_id and leaves out secrets (see EXPORTED_TABLES / NOT_EXPORTED).
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { exportAccount } from "@/lib/db/account";
import { RequestLog, errorResponse } from "@/lib/log";

export async function GET() {
  const log = new RequestLog("/api/account/export", "GET");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;

    const result = await dbCall("exportAccount", () => exportAccount(current.user.id));
    if (!result) {
      return errorResponse(log, 404, "Account not found.", {
        errorKind: "not_found",
        detail: "no such account",
      });
    }

    const day = new Date().toISOString().slice(0, 10);
    return log.finish(
      new Response(JSON.stringify(result, null, 2), {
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
