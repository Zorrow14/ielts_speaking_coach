"use client";

/**
 * "Reference 1a2b3c4d" under an error message, tappable to copy.
 *
 * The value comes from formatReference(), which only ever lets through an
 * opaque server-generated id, so nothing the learner said can end up here.
 * SMOKE_TEST.md explains how to turn it into the matching Vercel log line.
 *
 * Copying uses the async Clipboard API. Where that is refused (an old browser,
 * a permission prompt dismissed), it says so rather than failing silently, and
 * the code stays on screen to copy by hand.
 */
import { useState } from "react";

export default function ErrorReference({ reference }: { reference: string | null }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  if (!reference) return null;

  async function copyReference(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <p className="error-ref">
      <span className="error-ref__label">Reference</span>
      <button
        type="button"
        className="error-ref__code"
        onClick={() => void copyReference(reference)}
        aria-label={`Copy reference ${reference}`}
      >
        <code>{reference}</code>
      </button>
      <span className="error-ref__status" role="status">
        {copy === "copied"
          ? "Copied"
          : copy === "failed"
            ? "Could not copy; note it down"
            : ""}
      </span>
    </p>
  );
}
