/**
 * The short reference shown under an error message.
 *
 * Every API error carries a request id (a UUID) in its JSON body and in the
 * x-request-id header (lib/log.ts), and the matching server log line carries
 * the same id. The first eight characters are enough to find that line in
 * Vercel's log search, and short enough to read out or type.
 *
 * The rule that matters: a reference can contain NO user content. Only an
 * opaque identifier the server generated is accepted: hex digits and hyphens,
 * starting with a hex digit. Anything else (a sentence, an email, markup, a
 * number) gives null, and no reference is shown. Next's error digest (for
 * app/error.tsx) is a decimal hash, which passes the same check.
 */

export const REFERENCE_LENGTH = 8;

/** A UUID, or another server-generated hex or decimal id. */
const OPAQUE_ID = /^[0-9a-f][0-9a-f-]{7,63}$/i;

export function formatReference(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!OPAQUE_ID.test(trimmed)) return null;
  const compact = trimmed.replace(/-/g, "");
  if (compact.length < REFERENCE_LENGTH) return null;
  return compact.slice(0, REFERENCE_LENGTH).toLowerCase();
}

/**
 * The reference for a failed API response: the body's requestId first, then
 * the x-request-id header (a non-JSON or truncated body still has the header).
 */
export function referenceFrom(
  body: unknown,
  headerValue: string | null | undefined,
): string | null {
  const fromBody =
    typeof body === "object" && body !== null
      ? (body as { requestId?: unknown }).requestId
      : undefined;
  return formatReference(fromBody) ?? formatReference(headerValue);
}
