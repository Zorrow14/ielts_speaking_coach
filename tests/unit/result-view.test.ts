/**
 * buildResultView and the second overall. Pure; no database.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildResultView } from "../../lib/result-view";
import type { Evaluation } from "../../lib/schemas";
import { score } from "../../lib/scoring";

function evaluation(): Evaluation {
  return {
    transcript: "Enough words here to be scored by the app without any trouble at all.",
    fluency: { band: 6, evidence: ["q"] },
    lexical: { band: 6, evidence: ["q"] },
    grammar: { band: 6, evidence: ["q"], sentences_total: 2, sentences_with_errors: 0, error_types: [] },
    pronunciation: { band: 7, confidence: "medium", evidence: ["w"], issues: [] },
    filler_notes: [],
    repetition_notes: [],
    strengths: [],
    next_steps: ["a", "b", "c"],
    mistakes: [],
  };
}

const provenance = { promptVersion: "p", model: "m" };

describe("result view: overallCore", () => {
  it("a fresh evaluation carries both overalls, formatted", () => {
    const scored = score({ evaluation: evaluation(), part: 1, durationSec: 40 });
    assert.ok(scored);
    const view = buildResultView({ evaluation: evaluation(), scored, provenance });
    assert.equal(view.overall, "6.5", "unchanged: includes pronunciation");
    assert.equal(view.overallCore, "6.0");
  });

  it("a stored row not yet backfilled gives null, not zero, and keeps overall", () => {
    const scored = score({ evaluation: evaluation(), part: 1, durationSec: 40 });
    assert.ok(scored);
    const view = buildResultView({
      evaluation: evaluation(),
      scored: { ...scored, overallCore: null },
      provenance,
    });
    assert.equal(view.overallCore, null);
    assert.equal(view.overall, "6.5");
  });
});
