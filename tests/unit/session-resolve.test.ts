/**
 * Each session state maps to the right response for routes and pages
 * (MULTI_USER.md section 4). Pure: routeRefusal / pageOutcome / resolveRawSession.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { RequestLog } from "../../lib/log";
import {
  maintenanceOn,
  pageOutcome,
  resolveRawSession,
  routeRefusal,
  type ResolvedSession,
} from "../../lib/auth/resolve-session";

const USER = { id: "u-1", role: "user", email: "a@example.test" } as const;
const ADMIN = { id: "a-1", role: "admin", email: "b@example.test" } as const;
const ok = (user: typeof USER | typeof ADMIN): ResolvedSession => ({ kind: "ok", user });

const originalLog = console.log;
const originalWarn = console.warn;
const originalError = console.error;
function quiet() {
  console.log = console.warn = console.error = () => {};
}
afterEach(() => {
  console.log = originalLog;
  console.warn = originalWarn;
  console.error = originalError;
});

async function bodyOf(response: Response | null) {
  assert.ok(response);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("resolveRawSession", () => {
  it("no session is none", () => {
    assert.deepEqual(resolveRawSession(null), { kind: "none" });
  });

  it("ok needs state ok AND an id AND a known role", () => {
    assert.deepEqual(
      resolveRawSession({ state: "ok", user: { id: "u", role: "admin", email: "e@example.test" } }),
      { kind: "ok", user: { id: "u", role: "admin", email: "e@example.test" } },
    );
    for (const user of [{}, { id: "u" }, { role: "user" }, { id: "", role: "user" }, { id: 5, role: "user" }, { id: "u", role: "root" }, null]) {
      assert.deepEqual(resolveRawSession({ state: "ok", user }), { kind: "state", state: "ended" }, JSON.stringify(user));
    }
  });

  it("carries the three non-ok states", () => {
    for (const state of ["ended", "disabled", "db_unavailable"] as const) {
      assert.deepEqual(resolveRawSession({ state }), { kind: "state", state });
    }
  });

  it("a session with no or an unknown state fails closed as ended", () => {
    for (const state of [undefined, "", "OK", "admin", 1, null]) {
      assert.deepEqual(resolveRawSession({ state, user: { id: "u", role: "admin" } }), { kind: "state", state: "ended" });
    }
  });
});

describe("routeRefusal: routes", () => {
  it("no session: 401", async () => {
    quiet();
    const r = await bodyOf(routeRefusal(new RequestLog("/t", "GET"), { kind: "none" }, false));
    assert.equal(r.status, 401);
  });

  it("ended: 401 with code ended", async () => {
    quiet();
    const r = await bodyOf(routeRefusal(new RequestLog("/t", "GET"), { kind: "state", state: "ended" }, false));
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "ended");
  });

  it("disabled: 403 with code disabled", async () => {
    quiet();
    const r = await bodyOf(routeRefusal(new RequestLog("/t", "GET"), { kind: "state", state: "disabled" }, false));
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "disabled");
  });

  it("db_unavailable: the classified 503, not a 401 and not a pass", async () => {
    quiet();
    const r = await bodyOf(routeRefusal(new RequestLog("/t", "GET"), { kind: "state", state: "db_unavailable" }, false));
    assert.equal(r.status, 503);
    assert.match(String(r.body.error), /database could not be reached/i);
  });

  it("ok passes", () => {
    quiet();
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(USER), false), null);
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(ADMIN), false), null);
  });

  it("maintenance: a non-admin gets 503 maintenance, an admin passes", async () => {
    quiet();
    const r = await bodyOf(routeRefusal(new RequestLog("/t", "GET"), ok(USER), true));
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "maintenance");
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(ADMIN), true), null);
  });

  it("no response carries an email or a stack", async () => {
    quiet();
    for (const s of [{ kind: "none" }, { kind: "state", state: "ended" }, { kind: "state", state: "disabled" }, { kind: "state", state: "db_unavailable" }, ok(USER)] as ResolvedSession[]) {
      const response = routeRefusal(new RequestLog("/t", "GET"), s, true);
      if (response) assert.doesNotMatch(await response.text(), /example\.test|stack|at \w+ \(/);
    }
  });
});

describe("pageOutcome: pages", () => {
  it("none goes to /login", () => {
    assert.deepEqual(pageOutcome({ kind: "none" }, false), { kind: "redirect", to: "/login" });
  });

  it("ended and disabled go to /auth/end with their reason", () => {
    assert.deepEqual(pageOutcome({ kind: "state", state: "ended" }, false), { kind: "redirect", to: "/auth/end?reason=ended" });
    assert.deepEqual(pageOutcome({ kind: "state", state: "disabled" }, false), { kind: "redirect", to: "/auth/end?reason=disabled" });
  });

  it("db_unavailable is unavailable (the error page), never a redirect that could sign someone out", () => {
    assert.deepEqual(pageOutcome({ kind: "state", state: "db_unavailable" }, false), { kind: "unavailable" });
  });

  it("ok returns the user; maintenance redirects a non-admin only", () => {
    assert.deepEqual(pageOutcome(ok(USER), false), { kind: "ok", user: USER });
    assert.deepEqual(pageOutcome(ok(USER), true), { kind: "redirect", to: "/login?error=maintenance" });
    assert.deepEqual(pageOutcome(ok(ADMIN), true), { kind: "ok", user: ADMIN });
  });

  it("no page redirect target is itself a page that redirects back (no loop)", () => {
    // /login only bounces state ok to "/", and a paused non-admin is excluded
    // there; /auth/end is public. So every target below is a terminal page.
    const targets = new Set(
      (["ended", "disabled"] as const).map((state) => {
        const outcome = pageOutcome({ kind: "state", state }, false);
        return outcome.kind === "redirect" ? outcome.to.split("?")[0] : "";
      }),
    );
    assert.deepEqual([...targets], ["/auth/end"]);
  });
});

describe("maintenanceOn", () => {
  it('is on only for the exact value "0" (trimmed)', () => {
    assert.equal(maintenanceOn("0"), true);
    assert.equal(maintenanceOn(" 0 "), true);
    for (const v of [undefined, "", "1", "false", "off", "00"]) assert.equal(maintenanceOn(v), false, String(v));
  });
});
