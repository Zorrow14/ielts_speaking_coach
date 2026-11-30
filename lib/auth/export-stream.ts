/**
 * Pure serialiser for the account export: yields compact JSON in pieces whose
 * concatenation is exactly JSON.stringify(value). Top-level arrays go out one
 * element at a time, everything else in one piece per key, so the response can
 * be streamed instead of built as one large string.
 *
 * Mirrors JSON.stringify's rules at the top level: a key whose value is
 * undefined (or a function or symbol) is left out, and toJSON is honoured.
 */

function piece(value: unknown): string | undefined {
  return JSON.stringify(value);
}

export function* exportJsonChunks(value: unknown): Generator<string> {
  const top =
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { toJSON?: unknown }).toJSON !== "function";
  if (!top) {
    // Not a plain object: nothing to split. One piece (or "null" for undefined).
    yield piece(value) ?? "null";
    return;
  }

  yield "{";
  let first = true;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(item)) {
      yield `${first ? "" : ","}${JSON.stringify(key)}:[`;
      first = false;
      for (let i = 0; i < item.length; i++) {
        yield `${i === 0 ? "" : ","}${piece(item[i]) ?? "null"}`;
      }
      yield "]";
      continue;
    }
    const body = piece(item);
    if (body === undefined) continue; // JSON.stringify omits it
    yield `${first ? "" : ","}${JSON.stringify(key)}:${body}`;
    first = false;
  }
  yield "}";
}

/** A web ReadableStream of UTF-8 bytes for the chunks. Pull-based: no buffering ahead. */
export function exportJsonStream(value: unknown): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const chunks = exportJsonChunks(value);
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      try {
        const next = chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      chunks.return(undefined);
    },
  });
}
