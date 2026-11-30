/**
 * The session token state machine (MULTI_USER.md section 4). These pin the
 * second security review's blocker: Auth.js lets any holder of the cookie call
 * `trigger: "update"` with arbitrary data, so an ended or disabled session must
 * stay that way whatever is sent.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  nextTokenState,
  signInTokenState,
  type SessionRead,
  type TokenLike,
} from "../../lib/auth/token-state";

const found = (over: Partial<Extract<SessionRead, { kind: "found" }>> = {}): SessionRead => ({
  kind: "found",
  role: "user",
  disabledAt: null,
  sessionVersion: 0,
  email: "someone@example.test",
  ...over,
});

const base: TokenLike = { appUserId: "user-1", sv: 0 };

describe("nextTokenState: recomputed from the database every call", () => {
  it("ok when the row exists, is enabled, and sv matches", () => {
    const t = nextTokenState(base, found({ role: "admin" }));
    assert.equal(t.state, "ok");
    assert.equal(t.role, "admin");
    assert.equal(t.email, "someone@example.test", "email comes from the database, not the token");
  });

  it("a missing sv counts as 0, so tokens issued before this change stay valid", () => {
    const old: TokenLike = { appUserId: "user-1" };
    assert.equal(nextTokenState(old, found({ sessionVersion: 0 })).state, "ok");
    assert.equal(nextTokenState(old, found({ sessionVersion: 1 })).state, "ended");
  });

  it("a non-numeric sv counts as 0, not as a match for anything", () => {
    for (const sv of ["0", null, NaN, {}, "5"]) {
      const t = nextTokenState({ appUserId: "u", sv }, found({ sessionVersion: 5 }));
      assert.equal(t.state, "ended", `sv ${String(sv)}`);
    }
  });

  it("ended when sv is out of date (password change, reset, disable)", () => {
    const t = nextTokenState({ ...base, sv: 3 }, found({ sessionVersion: 4 }));
    assert.equal(t.state, "ended");
    assert.equal(t.role, undefined);
  });

  it("ended when the row is gone", () => {
    const t = nextTokenState({ ...base, role: "admin", state: "ok" }, { kind: "missing" });
    assert.equal(t.state, "ended");
    assert.equal(t.role, undefined);
  });

  it("disabled when disabled_at is set, even if sv also moved", () => {
    const disabledAt = new Date();
    assert.equal(nextTokenState(base, found({ disabledAt })).state, "disabled");
    assert.equal(nextTokenState(base, found({ disabledAt, sessionVersion: 9 })).state, "disabled");
    assert.equal(nextTokenState(base, found({ disabledAt })).role, undefined);
  });

  it("db_unavailable when the read failed, and it grants no role", () => {
    const t = nextTokenState({ ...base, role: "admin", state: "ok" }, { kind: "failed" });
    assert.equal(t.state, "db_unavailable");
    assert.equal(t.role, undefined, "an outage must never leave admin in the token");
  });

  it("a token with no appUserId is ended, whatever the read says", () => {
    assert.equal(nextTokenState({ sv: 0 }, found()).state, "ended");
    assert.equal(nextTokenState({ appUserId: "", sv: 0 }, found()).state, "ended");
    assert.equal(nextTokenState({ appUserId: 42, sv: 0 }, found()).state, "ended");
  });

  it("never trusts a state or role carried in by the token", () => {
    const t = nextTokenState(
      { ...base, state: "ok", role: "admin" },
      found({ role: "user" }),
    );
    assert.equal(t.role, "user");
    const ended = nextTokenState(
      { ...base, sv: 0, state: "ok", role: "admin" },
      found({ sessionVersion: 1 }),
    );
    assert.equal(ended.state, "ended");
  });

  it("never writes appUserId or sv", () => {
    for (const read of [found(), found({ sessionVersion: 7 }), { kind: "missing" } as const, { kind: "failed" } as const]) {
      const t = nextTokenState({ appUserId: "user-1", sv: 2 }, read);
      assert.equal(t.appUserId, "user-1");
      assert.equal(t.sv, 2, "sv is compared with the database, never copied from it");
    }
    assert.equal(nextTokenState({ appUserId: "u" }, found({ sessionVersion: 0 })).sv, undefined);
  });

  it("passes unrelated token fields through", () => {
    const t = nextTokenState({ ...base, sub: "abc", picture: "p" }, found());
    assert.equal(t.sub, "abc");
    assert.equal(t.picture, "p");
  });
});

describe("nextTokenState: Auth.js's public update trigger", () => {
  const HOSTILE_DATA = [
    { sv: 99, state: "ok", role: "admin", appUserId: "someone-else" },
    { user: { role: "admin" } },
    "ok",
    null,
    undefined,
    { state: "ok" },
  ];

  it("an ended token stays ended after an update, whatever data is sent", () => {
    for (const data of HOSTILE_DATA) {
      const ended = nextTokenState(
        { appUserId: "user-1", sv: 0, state: "ended", role: "admin" },
        found({ sessionVersion: 5 }),
        "update",
        data,
      );
      assert.equal(ended.state, "ended");
      assert.equal(ended.role, undefined);
      assert.equal(ended.sv, 0, "an update never adopts the current sv");
      assert.equal(ended.appUserId, "user-1");
    }
  });

  it("a disabled token stays disabled after an update, whatever data is sent", () => {
    for (const data of HOSTILE_DATA) {
      const t = nextTokenState(
        { appUserId: "user-1", sv: 0, state: "disabled" },
        found({ disabledAt: new Date(), sessionVersion: 0 }),
        "update",
        data,
      );
      assert.equal(t.state, "disabled");
    }
  });

  it("an update behaves exactly like any other call", () => {
    const token: TokenLike = { appUserId: "user-1", sv: 0 };
    for (const read of [found(), found({ sessionVersion: 2 }), { kind: "missing" } as const, { kind: "failed" } as const]) {
      assert.deepEqual(
        nextTokenState(token, read, "update", { sv: 2 }),
        nextTokenState(token, read),
      );
    }
  });

  it("an update during an outage grants nothing", () => {
    const t = nextTokenState(
      { appUserId: "user-1", sv: 0, state: "ok", role: "admin" },
      { kind: "failed" },
      "update",
      { role: "admin", state: "ok" },
    );
    assert.equal(t.state, "db_unavailable");
    assert.equal(t.role, undefined);
  });
});

describe("signInTokenState: the only place appUserId and sv are written", () => {
  it("stamps the id and the CURRENT session version, and is ok", () => {
    const t = signInTokenState({ sub: "provider-id", email: "from-provider@example.test" }, "user-9", found({ sessionVersion: 4, role: "admin" }));
    assert.equal(t.appUserId, "user-9");
    assert.equal(t.sv, 4);
    assert.equal(t.state, "ok");
    assert.equal(t.role, "admin");
    assert.equal(t.email, "someone@example.test", "the provider's email is replaced by the stored one");
  });

  it("a later call with a newer session version ends that token", () => {
    const issued = signInTokenState({}, "user-9", found({ sessionVersion: 4 }));
    assert.equal(nextTokenState(issued, found({ sessionVersion: 5 })).state, "ended");
    assert.equal(nextTokenState(issued, found({ sessionVersion: 4 })).state, "ok");
  });

  it("stamps nothing when the account could not be resolved", () => {
    for (const read of [{ kind: "missing" } as const, { kind: "failed" } as const]) {
      const t = signInTokenState({ appUserId: "stale", sv: 3, role: "admin" }, "user-9", read);
      assert.equal(t.appUserId, undefined);
      assert.equal(t.sv, undefined);
      assert.equal(t.role, undefined);
      assert.notEqual(t.state, "ok");
    }
  });

  it("a disabled account does not get an ok token", () => {
    const t = signInTokenState({}, "user-9", found({ disabledAt: new Date() }));
    assert.equal(t.state, "disabled");
    assert.equal(t.role, undefined);
  });
});
