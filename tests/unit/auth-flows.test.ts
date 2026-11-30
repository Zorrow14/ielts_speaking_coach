/**
 * Behavioural tests for the ORDER of operations in the credentials login,
 * /auth/end, /verify and /reset/confirm, using injected fakes (no database, no
 * Auth.js). Each fake records its calls, so the tests assert what ran, in what
 * order, and what did not run at all.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { runAuthorize, type AuthorizeDeps } from "../../lib/auth/authorize";
import { endSession, type EndDeps } from "../../lib/auth/end-session";
import type { ResolvedSession } from "../../lib/auth/resolve-session";
import { appBaseUrl, hashToken, newToken } from "../../lib/auth/secret-token";
import { parseHash } from "../../lib/auth/password";
import {
  completeResetFlow,
  completeSignupFlow,
  type ResetDeps,
  type VerifyDeps,
} from "../../lib/auth/token-flows";

// ---------------------------------------------------------------------------
// authorize()
// ---------------------------------------------------------------------------

const DUMMY = "dummy-hash";
const STORED = "stored-hash";

function authDeps(over: Partial<AuthorizeDeps> & { user?: Awaited<ReturnType<AuthorizeDeps["findCredentialsUser"]>>; correct?: boolean; allow?: boolean } = {}) {
  const calls: string[] = [];
  const verified: string[] = [];
  const user = "user" in over ? over.user : { userId: "u-1", passwordHash: STORED, disabledAt: null };
  const deps: AuthorizeDeps = {
    consumeLoginLimits: async () => {
      calls.push("limits");
      return over.allow ?? true;
    },
    findCredentialsUser: async () => {
      calls.push("lookup");
      return user ?? null;
    },
    verifyPassword: async (_pw, stored) => {
      calls.push("verify");
      verified.push(stored);
      return (over.correct ?? true) && stored === STORED;
    },
    dummyHash: DUMMY,
  };
  return { deps, calls, verified };
}

const input = { email: "a@example.test", password: "correct horse", ip: "203.0.113.5" };

describe("runAuthorize: order", () => {
  it("consumes the limits before any lookup or hash", async () => {
    const { deps, calls } = authDeps();
    await runAuthorize(deps, input);
    assert.deepEqual(calls, ["limits", "lookup", "verify"]);
  });

  it("a refused limit stops everything: no lookup, no hash, and the plain credentials outcome", async () => {
    const { deps, calls } = authDeps({ allow: false });
    assert.deepEqual(await runAuthorize(deps, input), { ok: false, code: "credentials" });
    assert.deepEqual(calls, ["limits"]);
  });

  it("passes the email and IP to the limits exactly once", async () => {
    let seen: unknown[] = [];
    const { deps } = authDeps();
    deps.consumeLoginLimits = async (...args) => {
      seen = args;
      return true;
    };
    await runAuthorize(deps, { ...input, email: "  a@example.test " });
    assert.deepEqual(seen, ["a@example.test", "203.0.113.5"]);
  });
});

describe("runAuthorize: one outcome for every failure", () => {
  it("refused limit, unknown email and wrong password are identical", async () => {
    const refused = await runAuthorize(authDeps({ allow: false }).deps, input);
    const unknown = await runAuthorize(authDeps({ user: null }).deps, input);
    const wrong = await runAuthorize(authDeps({ correct: false }).deps, input);
    assert.deepEqual(refused, { ok: false, code: "credentials" });
    assert.deepEqual(unknown, refused);
    assert.deepEqual(wrong, refused);
  });

  it("an unknown email still runs verifyPassword, against the dummy hash", async () => {
    const { deps, calls, verified } = authDeps({ user: null });
    await runAuthorize(deps, input);
    assert.deepEqual(calls, ["limits", "lookup", "verify"]);
    assert.deepEqual(verified, [DUMMY]);
  });

  it("a known email verifies against the stored hash", async () => {
    const { deps, verified } = authDeps();
    await runAuthorize(deps, input);
    assert.deepEqual(verified, [STORED]);
  });

  it("an implausible input still pays for one verification and never looks anyone up", async () => {
    for (const bad of [{ email: "", password: "x" }, { email: "a@example.test", password: "" }, { email: 5, password: {} }, { email: "a@example.test", password: "x".repeat(2000) }]) {
      const { deps, calls } = authDeps();
      assert.deepEqual(await runAuthorize(deps, { ...bad, ip: null }), { ok: false, code: "credentials" });
      assert.deepEqual(calls, ["limits", "verify"]);
    }
  });
});

describe("runAuthorize: disabled and success", () => {
  it("disabled only after the CORRECT password", async () => {
    const disabled = { userId: "u-1", passwordHash: STORED, disabledAt: new Date() };
    assert.deepEqual(await runAuthorize(authDeps({ user: disabled, correct: true }).deps, input), { ok: false, code: "disabled" });
    assert.deepEqual(await runAuthorize(authDeps({ user: disabled, correct: false }).deps, input), { ok: false, code: "credentials" });
  });

  it("success returns only the user id", async () => {
    assert.deepEqual(await runAuthorize(authDeps().deps, input), { ok: true, userId: "u-1" });
  });

  it("a thrown error is 'unavailable', carries the error for logging, and never grants", async () => {
    const boom = new Error("db down");
    const { deps } = authDeps();
    deps.findCredentialsUser = async () => {
      throw boom;
    };
    const outcome = await runAuthorize(deps, input);
    assert.equal(outcome.ok, false);
    assert.equal(!outcome.ok && outcome.code, "unavailable");
    assert.equal(!outcome.ok && outcome.error, boom);
  });
});

// ---------------------------------------------------------------------------
// /auth/end
// ---------------------------------------------------------------------------

function endDeps(session: ResolvedSession) {
  let signOuts = 0;
  const deps: EndDeps = {
    resolve: async () => session,
    signOut: async () => {
      signOuts += 1;
    },
  };
  return { deps, signOuts: () => signOuts };
}

describe("endSession (/auth/end)", () => {
  it("does nothing for an ok session", async () => {
    const { deps, signOuts } = endDeps({ kind: "ok", user: { id: "u", role: "user", email: "a@example.test" } });
    assert.deepEqual(await endSession(deps), { to: "/" });
    assert.equal(signOuts(), 0);
  });

  it("does nothing for db_unavailable, so an outage link cannot sign anyone out", async () => {
    const { deps, signOuts } = endDeps({ kind: "state", state: "db_unavailable" });
    const result = await endSession(deps);
    assert.equal(result.to, "/");
    assert.equal(signOuts(), 0);
  });

  it("does nothing when there is no session", async () => {
    const { deps, signOuts } = endDeps({ kind: "none" });
    assert.equal((await endSession(deps)).to, "/login");
    assert.equal(signOuts(), 0);
  });

  it("signs out for disabled and for ended, and the reason is the session's own state", async () => {
    for (const state of ["disabled", "ended"] as const) {
      const { deps, signOuts } = endDeps({ kind: "state", state });
      assert.equal((await endSession(deps)).to, `/login?error=${state}`);
      assert.equal(signOuts(), 1, state);
    }
  });
});

// ---------------------------------------------------------------------------
// /verify and /reset/confirm
// ---------------------------------------------------------------------------

const TOKEN = newToken();
const PASSWORD = "a long enough password";

function verifyDeps(over: Partial<VerifyDeps> = {}) {
  const calls: string[] = [];
  const rec = <T>(name: string, value: T) => async () => {
    calls.push(name);
    return value;
  };
  const deps: VerifyDeps = {
    ipAllowed: rec("ip", true),
    signupMode: () => "invite",
    peekSignupToken: rec("peek", true),
    hashPassword: rec("hash", "hashed"),
    consumeSignupToken: rec("consume", { email: "new@example.test", inviteId: "inv-1" }),
    createUser: rec("create", { userId: "u-9" }) as VerifyDeps["createUser"],
    deleteSignupTokensForEmail: rec("deleteTokens", undefined),
    ...over,
  };
  return { deps, calls };
}

const form = { token: TOKEN, password: PASSWORD, confirm: PASSWORD };

describe("completeSignupFlow", () => {
  it("refuses with signup_closed when SIGNUP_MODE is not 'invite', and consumes nothing", async () => {
    for (const mode of ["closed"] as const) {
      const { deps, calls } = verifyDeps({ signupMode: () => mode });
      assert.deepEqual(await completeSignupFlow(deps, form), { to: "/verify?error=signup_closed" });
      assert.deepEqual(calls, ["ip"], "only the per-IP limit ran: no peek, no hash, no consume, no create");
    }
  });

  it("the real signupMode() maps everything but 'invite' to closed (so the flow refuses)", async () => {
    const { signupMode } = await import("../../lib/auth/signup-mode");
    for (const raw of [undefined, "", "open", "Invite", "closed"]) {
      const { deps, calls } = verifyDeps({ signupMode: () => signupMode(raw) });
      assert.equal((await completeSignupFlow(deps, form)).to, "/verify?error=signup_closed");
      assert.deepEqual(calls, ["ip"]);
    }
  });

  it("the per-IP limit comes first and stops everything", async () => {
    const { deps, calls } = verifyDeps({ ipAllowed: async () => false });
    assert.equal((await completeSignupFlow(deps, form)).to, "/verify?error=rate_limited");
    assert.deepEqual(calls, []);
  });

  it("happy path order: limit, peek, hash, consume, create, delete other tokens", async () => {
    const { deps, calls } = verifyDeps();
    const result = await completeSignupFlow(deps, form);
    assert.deepEqual(calls, ["ip", "peek", "hash", "consume", "create", "deleteTokens"]);
    assert.deepEqual(result, { to: "/", signIn: { email: "new@example.test", password: PASSWORD } });
  });

  it("an absent token is token_invalid WITHOUT hashing or consuming", async () => {
    const { deps, calls } = verifyDeps({ peekSignupToken: async () => false });
    assert.equal((await completeSignupFlow(deps, form)).to, "/verify?error=token_invalid");
    assert.ok(!calls.includes("hash") && !calls.includes("consume"));
  });

  it("peeks with the SHA-256 of the token, never the token", async () => {
    let peeked = "";
    const { deps } = verifyDeps({ peekSignupToken: async (h) => ((peeked = h), true) });
    await completeSignupFlow(deps, form);
    assert.equal(peeked, hashToken(TOKEN));
  });

  it("password rules and mismatch redirect with NO fragment and spend nothing", async () => {
    for (const [password, confirm, code] of [
      ["short", "short", "password_rules"],
      [PASSWORD, PASSWORD + "x", "password_mismatch"],
    ] as const) {
      const { deps, calls } = verifyDeps();
      const result = await completeSignupFlow(deps, { token: TOKEN, password, confirm });
      assert.equal(result.to, `/verify?error=${code}`);
      assert.doesNotMatch(result.to, /#|t=|[A-Za-z0-9_-]{43}/, "the token is never sent back");
      assert.deepEqual(calls, ["ip"]);
    }
  });

  it("a malformed token is token_invalid with no database call", async () => {
    const { deps, calls } = verifyDeps();
    assert.equal((await completeSignupFlow(deps, { ...form, token: "nope" })).to, "/verify?error=token_invalid");
    assert.deepEqual(calls, ["ip"]);
  });

  it("a token consumed by someone else in between is token_invalid", async () => {
    const { deps } = verifyDeps({ consumeSignupToken: async () => null });
    assert.equal((await completeSignupFlow(deps, form)).to, "/verify?error=token_invalid");
  });

  it("maps creation errors to codes the page can render", async () => {
    for (const [error, code] of [["invite_unavailable", "invite_invalid"], ["email_in_use", "email_in_use"], ["account_exists", "email_in_use"]] as const) {
      const { deps, calls } = verifyDeps({ createUser: async () => ({ error }) });
      assert.equal((await completeSignupFlow(deps, form)).to, `/verify?error=${code}`);
      assert.ok(!calls.includes("deleteTokens"));
    }
  });
});

function resetDeps(over: Partial<ResetDeps> = {}) {
  const calls: string[] = [];
  const rec = <T>(name: string, value: T) => async () => {
    calls.push(name);
    return value;
  };
  const deps: ResetDeps = {
    ipAllowed: rec("ip", true),
    peekResetToken: rec("peek", true),
    hashPassword: rec("hash", "hashed"),
    consumeResetToken: rec("consume", { userId: "u-1" }),
    setPassword: rec("setPassword", undefined) as ResetDeps["setPassword"],
    ...over,
  };
  return { deps, calls };
}

describe("completeResetFlow", () => {
  it("happy path order: limit, peek, hash, consume, set password", async () => {
    const { deps, calls } = resetDeps();
    assert.equal(await completeResetFlow(deps, form), "/login?notice=reset_done");
    assert.deepEqual(calls, ["ip", "peek", "hash", "consume", "setPassword"]);
  });

  it("an absent token is token_invalid without hashing", async () => {
    const { deps, calls } = resetDeps({ peekResetToken: async () => false });
    assert.equal(await completeResetFlow(deps, form), "/reset/confirm?error=token_invalid");
    assert.deepEqual(calls, ["ip"]);
  });

  it("password errors carry no fragment and spend nothing", async () => {
    const { deps, calls } = resetDeps();
    const to = await completeResetFlow(deps, { token: TOKEN, password: "short", confirm: "short" });
    assert.equal(to, "/reset/confirm?error=password_rules");
    assert.deepEqual(calls, ["ip"]);
    assert.equal(await completeResetFlow(resetDeps().deps, { token: TOKEN, password: PASSWORD, confirm: "different one" }), "/reset/confirm?error=password_mismatch");
  });

  it("the per-IP limit comes first", async () => {
    const { deps, calls } = resetDeps({ ipAllowed: async () => false });
    assert.equal(await completeResetFlow(deps, form), "/reset/confirm?error=rate_limited");
    assert.deepEqual(calls, []);
  });

  it("a token spent in between sets no password", async () => {
    const { deps, calls } = resetDeps({ consumeResetToken: async () => null });
    assert.equal(await completeResetFlow(deps, form), "/reset/confirm?error=token_invalid");
    assert.ok(!calls.includes("setPassword"));
  });
});

// ---------------------------------------------------------------------------
// Hardening: base URL and stored-hash bounds
// ---------------------------------------------------------------------------

describe("appBaseUrl on production", () => {
  it("requires https when VERCEL_ENV is production; otherwise http is allowed", () => {
    assert.equal(appBaseUrl("http://app.example.test", "production"), null);
    assert.equal(appBaseUrl("https://app.example.test", "production"), "https://app.example.test");
    assert.equal(appBaseUrl("http://localhost:3000", "development"), "http://localhost:3000");
    assert.equal(appBaseUrl("http://localhost:3000", undefined), "http://localhost:3000");
    assert.equal(appBaseUrl("http://localhost:3000", "preview"), "http://localhost:3000");
  });
});

describe("stored hash bounds", () => {
  const SALT = "AAAAAAAAAAAAAAAAAAAAAA==";
  const KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  it("accepts up to logN 17, r 8, p 4 and nothing above", () => {
    assert.ok(parseHash(`scrypt$17$8$4$${SALT}$${KEY}`));
    assert.ok(parseHash(`scrypt$16$8$2$${SALT}$${KEY}`));
    for (const params of ["18$8$2", "17$9$2", "17$8$5", "20$16$16", "0$8$2"]) {
      assert.equal(parseHash(`scrypt$${params}$${SALT}$${KEY}`), null, params);
    }
  });
});

// ---------------------------------------------------------------------------
// Email sign-up: the checks before the response
// ---------------------------------------------------------------------------

import { emailSignupStep, type SignupStepDeps } from "../../lib/auth/signup-step";

// The functions under test default to process.env when given undefined. A
// developer's .env.local (SIGNUP_MODE=invite, APP_BASE_URL=...) must not change
// what these tests see, so the variables are cleared here and restored after.
const ENV_KEYS = ["SIGNUP_MODE", "APP_BASE_URL"] as const;
const savedEnv: Record<string, string | undefined> = {};
before(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});
after(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

function stepDeps(over: Partial<SignupStepDeps> = {}) {
  const calls: string[] = [];
  const deps: SignupStepDeps = {
    gate: async () => {
      calls.push("gate");
      return null;
    },
    inviteFromCookie: async () => {
      calls.push("cookie");
      return "inv-1";
    },
    checkInviteById: async () => {
      calls.push("invite");
      return true;
    },
    ...over,
  };
  return { deps, calls };
}

describe("emailSignupStep", () => {
  it("passes with a live invite and a good address, in order", async () => {
    const { deps, calls } = stepDeps();
    const step = await emailSignupStep(deps, " New@Example.test ");
    assert.deepEqual(step, {
      to: "/signup?notice=signup_sent",
      pending: { email: "new@example.test", inviteId: "inv-1" },
    });
    assert.deepEqual(calls, ["gate", "cookie", "invite"]);
  });

  it("an invite revoked or used up after the cookie was issued is invite_invalid, with nothing pending", async () => {
    const { deps } = stepDeps({ checkInviteById: async () => false });
    assert.deepEqual(await emailSignupStep(deps, "new@example.test"), {
      to: "/signup?error=invite_invalid",
    });
  });

  it("the invite check happens before the address is looked at, so it adds no email oracle", async () => {
    const { deps } = stepDeps({ checkInviteById: async () => false });
    // A bad address and a good one get the same answer when the invite is dead.
    assert.deepEqual(await emailSignupStep(deps, "not an email"), await emailSignupStep(deps, "new@example.test"));
  });

  it("a refused gate stops before the cookie or the invite is read", async () => {
    const { deps, calls } = stepDeps({ gate: async () => "/signup?error=signup_closed" });
    assert.equal((await emailSignupStep(deps, "new@example.test")).to, "/signup?error=signup_closed");
    assert.deepEqual(calls, []);
  });

  it("no cookie is invite_required without a database check", async () => {
    const { deps, calls } = stepDeps({ inviteFromCookie: async () => null });
    assert.equal((await emailSignupStep(deps, "new@example.test")).to, "/signup?error=invite_required");
    assert.ok(!calls.includes("invite"));
  });

  it("a malformed address is email_invalid", async () => {
    assert.equal((await emailSignupStep(stepDeps().deps, "nope")).to, "/signup?error=email_invalid");
  });
});
