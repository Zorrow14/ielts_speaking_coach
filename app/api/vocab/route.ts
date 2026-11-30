/**
 * The vocabulary notebook collection: list and create.
 *
 * No Gemini call here, so no daily cap - saving a phrase should never be
 * rationed. Every query filters by user_id.
 */
import { requireUser } from "@/lib/auth/session";
import { dbCall, databaseFailure } from "@/lib/db-guard";
import { addVocab, listVocab, vocabCounts } from "@/lib/db/vocab";
import { RequestLog, errorResponse } from "@/lib/log";
import { vocabCreateSchema, vocabSourceSchema } from "@/lib/schemas";

export async function GET(request: Request) {
  const log = new RequestLog("/api/vocab", "GET");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    const params = new URL(request.url).searchParams;
    const sourceRaw = params.get("source");
    const source = sourceRaw
      ? vocabSourceSchema.safeParse(sourceRaw)
      : ({ success: true, data: "all" } as const);
    if (!source.success) {
      return errorResponse(log, 400, "source must be all, feedback or manual.", {
        errorKind: "validation",
        detail: "bad source",
      });
    }

    // Bounded so a pathological query string cannot drive an expensive ILIKE.
    const search = (params.get("search") ?? "").slice(0, 200);

    const [entries, counts] = await dbCall("listVocab", () =>
      Promise.all([
        listVocab(userId, { search, source: source.data }),
        vocabCounts(userId),
      ]),
    );

    return log.finish(Response.json({ entries, counts }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(
      log,
      500,
      "Could not load your notebook. Try again in a moment.",
      {
        errorKind: "unexpected",
        detail: "unexpected failure",
      },
    );
  }
}

export async function POST(request: Request) {
  const log = new RequestLog("/api/vocab", "POST");

  try {
    const current = await requireUser(log);
    if (!current.ok) return current.response;
    const userId = current.user.id;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse(log, 400, "Expected a JSON body.", {
        errorKind: "validation",
        detail: "json parse failed",
      });
    }

    const parsed = vocabCreateSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(
        log,
        400,
        "A phrase is required, up to 200 characters.",
        { errorKind: "validation" },
      );
    }

    /**
     * addVocab enforces ownership in SQL: a source_answer_id that is not this
     * user's answer is stored as null, never as a foreign key violation. So a
     * failure here is a real database failure, and goes through dbCall to
     * become a classified 503 rather than being mislabelled as the caller's
     * fault.
     */
    const entry = await dbCall("addVocab", () => addVocab(userId, parsed.data));
    return log.finish(Response.json({ entry }, { status: 201 }));
  } catch (error) {
    const dbFailed = databaseFailure(log, error);
    if (dbFailed) return dbFailed;
    return errorResponse(log, 500, "Could not save that phrase.", {
      errorKind: "unexpected",
      detail: "unexpected failure",
    });
  }
}
