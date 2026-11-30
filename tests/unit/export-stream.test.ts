import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { exportJsonChunks, exportJsonStream } from "../../lib/auth/export-stream";
import { routeRefusalWith } from "../../lib/auth/resolve-session";
import { RequestLog } from "../../lib/log";

const SAMPLES: unknown[] = [
  { profile: { id: "u1", email: "a@b.co", n: 3, t: true, z: null }, answers: [], sessions: [] },
  {
    profile: { name: "Zoë 日本語   \"quoted\" \ \n" },
    answers: [{ id: 1, nested: { a: [1, { b: "😀" }], c: null } }, { id: 2, at: new Date(0) }, null],
    vocab: [{ w: "x" }],
  },
  { a: undefined, b: [undefined, () => 1], c: 1, d: undefined },
  { first: [], second: [1], third: "s" },
  {},
  [],
  [1, 2],
  "plain",
  null,
];

async function read(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

describe("export serialiser", () => {
  it("chunks concatenate to exactly JSON.stringify, compact", () => {
    for (const sample of SAMPLES) {
      assert.equal([...exportJsonChunks(sample)].join(""), JSON.stringify(sample));
    }
  });
  it("arrays go out element by element", () => {
    const chunks = [...exportJsonChunks({ rows: [1, 2, 3] })];
    assert.ok(chunks.length >= 5);
  });
  it("the byte stream decodes to the same JSON, and parses", async () => {
    for (const sample of SAMPLES) {
      const text = await read(exportJsonStream(sample));
      assert.equal(text, JSON.stringify(sample));
      JSON.parse(text);
    }
  });
});

describe("requireUser allowMaintenance option (routeRefusalWith)", () => {
  const log = () => new RequestLog("/t", "GET");
  const user = { kind: "ok", user: { id: "u", role: "user", email: "e@x.co" } } as const;
  it("default is unchanged: a paused non-admin is refused", () => {
    assert.equal(routeRefusalWith(log(), user, {}, true)?.status, 503);
  });
  it("allowMaintenance lets a paused non-admin through", () => {
    assert.equal(routeRefusalWith(log(), user, { allowMaintenance: true }, true), null);
  });
  it("disabled, ended, none and db_unavailable are still refused", () => {
    const opts = { allowMaintenance: true };
    assert.equal(routeRefusalWith(log(), { kind: "state", state: "disabled" }, opts, true)?.status, 403);
    assert.equal(routeRefusalWith(log(), { kind: "state", state: "ended" }, opts, true)?.status, 401);
    assert.equal(routeRefusalWith(log(), { kind: "none" }, opts, true)?.status, 401);
    assert.equal(routeRefusalWith(log(), { kind: "state", state: "db_unavailable" }, opts, true)?.status, 503);
  });
});
