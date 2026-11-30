/**
 * Stage 4: USERS_ENABLED (maintenance) read from the environment, and
 * "disabled within one request" (MULTI_USER.md sections 4 and 10).
 *
 * session-resolve.test.ts pins the mappings with the maintenance flag passed in
 * explicitly, and token-state.test.ts pins the token rules in isolation. This
 * file pins what they leave open: the real default of the flag (process.env,
 * read per call), and the whole path from a fresh database read to the
 * response a route would send.
 */
import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import { RequestLog } from "../../lib/log";
import {
  maintenanceOn,
  pageOutcome,
  resolveRawSession,
  routeRefusal,
  type ResolvedSession,
} from "../../lib/auth/resolve-session";
import { nextTokenState, type SessionRead, type TokenLike } from "../../lib/auth/token-state";

const USER = { id: "u-1", role: "user", email: "a@example.test" } as const;
const ADMIN = { id: "a-1", role: "admin", email: "b@example.test" } as const;
const ok = (user: typeof USER | typeof ADMIN): ResolvedSession => ({ kind: "ok", user });

const originalUsersEnabled = process.env.USERS_ENABLED;
const originalLog = console.log;
const originalWarn = console.warn;
const originalError = console.error;
function quiet() {
  console.log = console.warn = console.error = () => {};
}
before(() => {
  delete process.env.USERS_ENABLED;
});
afterEach(() => {
  console.log = originalLog;
  console.warn = originalWarn;
  console.error = originalError;
  delete process.env.USERS_ENABLED;
});
after(() => {
  if (originalUsersEnabled === undefined) delete process.env.USERS_ENABLED;
  else process.env.USERS_ENABLED = originalUsersEnabled;
});

describe("USERS_ENABLED is read from the environment on every call", () => {
  it("unset, 1, empty and any other value leave the app on", () => {
    quiet();
    delete process.env.USERS_ENABLED;
    assert.equal(maintenanceOn(), false, "unset");
    for (const v of ["1", "", "true", "yes", "off", "false", "00", "no"]) {
      process.env.USERS_ENABLED = v;
      assert.equal(maintenanceOn(), false, JSON.stringify(v));
      assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(USER)), null, `route, ${JSON.stringify(v)}`);
      assert.deepEqual(pageOutcome(ok(USER)), { kind: "ok", user: USER }, `page, ${JSON.stringify(v)}`);
    }
  });

  it('"0" pauses a non-admin on a route: 503 with code maintenance', async () => {
    quiet();
    process.env.USERS_ENABLED = "0";
    assert.equal(maintenanceOn(), true);
    const response = routeRefusal(new RequestLog("/t", "GET"), ok(USER));
    assert.ok(response);
    assert.equal(response.status, 503);
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.code, "maintenance");
    assert.match(String(body.error), /paused for maintenance/i);
    assert.match(String(body.error), /data is safe/i);
  });

  it('"0" pauses a non-admin on a page, and never an admin', () => {
    quiet();
    process.env.USERS_ENABLED = "0";
    assert.deepEqual(pageOutcome(ok(USER)), { kind: "redirect", to: "/login?error=maintenance" });
    assert.deepEqual(pageOutcome(ok(ADMIN)), { kind: "ok", user: ADMIN });
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(ADMIN)), null);
  });

  it("the flag is read per call, so flipping it takes effect with no restart", () => {
    quiet();
    delete process.env.USERS_ENABLED;
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(USER)), null);
    process.env.USERS_ENABLED = "0";
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(USER))?.status, 503);
    process.env.USERS_ENABLED = "1";
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), ok(USER)), null);
  });

  it("maintenance never hides a worse state: disabled and ended keep their own responses", () => {
    quiet();
    process.env.USERS_ENABLED = "0";
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), { kind: "state", state: "disabled" })?.status, 403);
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), { kind: "state", state: "ended" })?.status, 401);
    assert.equal(routeRefusal(new RequestLog("/t", "GET"), { kind: "none" })?.status, 401);
    assert.deepEqual(pageOutcome({ kind: "state", state: "disabled" }), {
      kind: "redirect",
      to: "/auth/end?reason=disabled",
    });
  });
});

/** What the session callback in auth.ts hands to resolveRawSession for a token. */
function sessionFor(token: TokenLike) {
  const state = token.state;
  return resolveRawSession({
    state,
    user:
      state === "ok" && typeof token.appUserId === "string"
        ? { id: token.appUserId, role: token.role, email: "x@example.test" }
        : {},
  });
}

const found = (over: Partial<Extract<SessionRead, { kind: "found" }>> = {}): SessionRead => ({
  kind: "found",
  role: "user",
  disabledAt: null,
  sessionVersion: 0,
  email: "someone@example.test",
  ...over,
});

describe("disabled within one request", () => {
  const issuedAsAdmin: TokenLike = { appUserId: "a-1", sv: 0, state: "ok", role: "admin" };

  it("a token that last said ok and admin is disabled on the very next call, with no role left", () => {
    const next = nextTokenState(issuedAsAdmin, found({ role: "admin", disabledAt: new Date() }));
    assert.equal(next.state, "disabled");
    assert.equal(next.role, undefined, "a disabled token must not keep admin");
  });

  it("and the route answers 403 disabled, with or without maintenance, before anything else runs", async () => {
    quiet();
    const session = sessionFor(nextTokenState(issuedAsAdmin, found({ disabledAt: new Date() })));
    assert.deepEqual(session, { kind: "state", state: "disabled" });
    for (const maintenance of [false, true]) {
      const response = routeRefusal(new RequestLog("/t", "POST"), session, maintenance);
      assert.ok(response);
      assert.equal(response.status, 403);
      assert.equal(((await response.json()) as Record<string, unknown>).code, "disabled");
    }
    assert.deepEqual(pageOutcome(session, false), { kind: "redirect", to: "/auth/end?reason=disabled" });
  });

  it("the role comes from the fresh read: an admin demoted since the last call is a user now", () => {
    const next = nextTokenState(issuedAsAdmin, found({ role: "user" }));
    assert.equal(next.state, "ok");
    assert.equal(next.role, "user");
    const session = sessionFor(next);
    assert.equal(session.kind === "ok" ? session.user.role : null, "user");
  });

  it("the role comes from the fresh read: a user promoted since is an admin now", () => {
    const next = nextTokenState({ appUserId: "u-1", sv: 0, state: "ok", role: "user" }, found({ role: "admin" }));
    assert.equal(next.role, "admin");
  });

  it("re-enabling does not revive the old token: disabling bumped sv, so it is ended", () => {
    // Disabled at sv 0 bumps the row to sv 1; the old cookie still says 0.
    const next = nextTokenState(issuedAsAdmin, found({ disabledAt: null, sessionVersion: 1 }));
    assert.equal(next.state, "ended");
    assert.equal(next.role, undefined);
  });

  it("a stale ok state in the token never survives a failed read", () => {
    quiet();
    const next = nextTokenState(issuedAsAdmin, { kind: "failed" });
    assert.equal(next.state, "db_unavailable");
    assert.equal(next.role, undefined);
    const session = sessionFor(next);
    assert.deepEqual(session, { kind: "state", state: "db_unavailable" });
    assert.equal(routeRefusal(new RequestLog("/t", "POST"), session, false)?.status, 503);
  });
});
