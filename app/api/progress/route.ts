/**
 * Everything the progress page and the weekly report need, in one request.
 *
 * All aggregation happens in SQL (see lib/db/progress.ts); this route only
 * fans out the queries and shapes the response. Every underlying query filters
 * by user_id.
 *
 * Optional `?part=1|2|3` narrows the score aggregates to one part. The streak
 * and the activity view deliberately ignore it: practising Part 2 today is
 * still practising today.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import {
  activity,
  baseline,
  currentStreak,
  dailyAverages,
  fixTheseFirst,
  mistakesByCategory,
  promptWindows,
  retrySeries,
  scoreSeries,
  weekComparison,
  weeklyAverages,
} from "@/lib/db/progress";
import { RequestLog, errorResponse } from "@/lib/log";
import { partSchema } from "@/lib/schemas";
import { APP_TIME_ZONE } from "@/lib/time";

export async function GET(request: Request) {
  const log = new RequestLog("/api/progress", "GET");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const raw = new URL(request.url).searchParams.get("part");
    let part: 1 | 2 | 3 | undefined;
    if (raw !== null && raw !== "" && raw !== "all") {
      const parsed = partSchema.safeParse(Number(raw));
      if (!parsed.success) {
        return errorResponse(log, 400, "part must be 1, 2, 3 or omitted.", {
          errorKind: "validation",
          detail: "bad part",
        });
      }
      part = parsed.data;
    }

    const [
      series,
      daily,
      weekly,
      activityDays,
      streak,
      categories,
      fixFirst,
      base,
      prompts,
      weeks,
      retries,
      // One label for the fan-out: the SQLSTATE in the log says which column
      // or table was missing, which is the part worth knowing.
    ] = await dbCall("progressAggregates", () =>
      Promise.all([
        scoreSeries(userId, part),
        dailyAverages(userId, part),
        weeklyAverages(userId, part),
        activity(userId),
        currentStreak(userId),
        mistakesByCategory(userId, part ? { part } : {}),
        fixTheseFirst(userId),
        baseline(userId, part),
        promptWindows(userId, part),
        weekComparison(userId, part),
        retrySeries(userId, part),
      ]),
    );

    return log.finish(
      Response.json({
        timeZone: APP_TIME_ZONE,
        part: part ?? null,
        series,
        daily,
        weekly,
        activity: activityDays,
        streak,
        mistakes: { categories, fixTheseFirst: fixFirst },
        baseline: base,
        promptVersions: prompts,
        weeks,
        // Their own series: excluded from every aggregate above.
        retries,
      }),
    );
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;

    return errorResponse(
      log,
      500,
      "Could not load your progress. Try again in a moment.",
      {
        errorKind: "unexpected",
        detail: "unexpected failure",
      },
    );
  }
}
