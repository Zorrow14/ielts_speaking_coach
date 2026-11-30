/**
 * What happens after the "Check your inbox" response, with fake dependencies
 * (no database, no provider), plus the email sender seam and the auth logger.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { authLogger, summariseAuthError } from "../../lib/auth/auth-log";
import {
  EmailUnavailableError,
  FakeEmailSender,
  UnavailableEmailSender,
  getEmailSender,
} from "../../lib/auth/email";
import {
  resetEmailFlow,
  signupEmailFlow,
  type ResetFlowDeps,
  type SignupFlowDeps,
} from "../../lib/auth/email-flows";
import { hashToken } from "../../lib/auth/secret-token";
import { DatabaseError } from "../../lib/db-guard";

const BASE = "https://app.example.test";
const NOW = 1_800_000_000_000;

function signupDeps(over: Partial<SignupFlowDeps> = {}) {
  const sender = new FakeEmailSender();
  const created: Array<{ tokenHash: string; email: string; inviteId: string; expiresAt: Date }> = [];
  const limits: string[] = [];
  const deps: SignupFlowDeps = {
    baseUrl: BASE,
    sender,
    now: () => NOW,
    consumeEmailSendLimit: async (email) => {
      limits.push(email);
      return true;
    },
    findVerifiedEmailOwner: async () => null,
    listProviders: async () => [],
    createSignupToken: async (t) => {
      created.push(t);
    },
    ...over,
  };
  return { deps, sender, created, limits };
}

function resetDeps(over: Partial<ResetFlowDeps> = {}) {
  const sender = new FakeEmailSender();
  const created: Array<{ userId: string; tokenHash: string; expiresAt: Date }> = [];
  const deps: ResetFlowDeps = {
    baseUrl: BASE,
    sender,
    now: () => NOW,
    consumeEmailSendLimit: async () => true,
    findCredentialsUser: async () => ({ userId: "user-1", disabledAt: null }),
    createResetToken: async (userId, tokenHash, expiresAt) => {
      created.push({ userId, tokenHash, expiresAt });
    },
    ...over,
  };
  return { deps, sender, created };
}

const input = { email: "new@example.test", inviteId: "invite-1" };

describe("signup email flow", () => {
  it("a new address gets a token row and a /verify#t= link, 24 hours out", async () => {
    const { deps, sender, created } = signupDeps();
    assert.equal(await signupEmailFlow(deps, input), "sent");
    assert.equal(created.length, 1);
    assert.equal(created[0].inviteId, "invite-1");
    assert.equal(created[0].expiresAt.getTime(), NOW + 24 * 3600 * 1000);
    assert.equal(sender.sent.length, 1);
    const link = /(https:\/\/\S+)/.exec(sender.sent[0].text)?.[1] ?? "";
    assert.match(link, /^https:\/\/app\.example\.test\/verify#t=[A-Za-z0-9_-]{43}$/);
    // The row stores the SHA-256 of the token in the link, never the token.
    const token = link.split("#t=")[1];
    assert.equal(created[0].tokenHash, hashToken(token));
    assert.ok(!JSON.stringify(created).includes(token));
  });

  it("the link has the token in the fragment, never in the query string", async () => {
    const { deps, sender } = signupDeps();
    await signupEmailFlow(deps, input);
    assert.doesNotMatch(sender.sent[0].text, /\?[^\s]*t=/);
  });

  it("an address that already has a verified account gets an 'already have one' email and NO token", async () => {
    for (const [providers, expected] of [
      [["google"], /Google/],
      [["github"], /GitHub/],
      [["credentials"], /password[\s\S]*\/reset/],
    ] as const) {
      const { deps, sender, created } = signupDeps({
        findVerifiedEmailOwner: async () => "owner-1",
        listProviders: async () => [...providers],
      });
      assert.equal(await signupEmailFlow(deps, input), "sent_existing");
      assert.equal(created.length, 0, "no token for an existing account");
      assert.equal(sender.sent.length, 1);
      assert.match(sender.sent[0].text, expected);
      assert.doesNotMatch(sender.sent[0].text, /#t=/);
    }
  });

  it("sends nothing when APP_BASE_URL is not set, and never falls back to a request host", async () => {
    const { deps, sender, created, limits } = signupDeps({ baseUrl: null });
    assert.equal(await signupEmailFlow(deps, input), "no_base_url");
    assert.deepEqual([sender.sent.length, created.length, limits.length], [0, 0, 0]);
  });

  it("consumes the per-address send limit first and stops when it refuses", async () => {
    const calls: string[] = [];
    const { deps, sender, created } = signupDeps({
      consumeEmailSendLimit: async () => {
        calls.push("limit");
        return false;
      },
      findVerifiedEmailOwner: async () => {
        calls.push("lookup");
        return null;
      },
    });
    assert.equal(await signupEmailFlow(deps, input), "limited");
    assert.deepEqual(calls, ["limit"], "no lookup, so a refusal reveals nothing either");
    assert.deepEqual([sender.sent.length, created.length], [0, 0]);
  });

  it("with the production sender (no provider chosen) it reports email_unavailable and throws nothing", async () => {
    const { deps } = signupDeps({ sender: getEmailSender() });
    assert.equal(await signupEmailFlow(deps, input), "email_unavailable");
  });

  it("any other failure is thrown to the caller, whose after() body logs it", async () => {
    const { deps } = signupDeps({
      createSignupToken: async () => {
        throw new Error("boom");
      },
    });
    await assert.rejects(() => signupEmailFlow(deps, input), /boom/);
  });
});

describe("reset email flow", () => {
  it("sends a /reset/confirm#t= link, one hour out, for a credentials account", async () => {
    const { deps, sender, created } = resetDeps();
    assert.equal(await resetEmailFlow(deps, { email: "a@example.test" }), "sent");
    assert.equal(created[0].userId, "user-1");
    assert.equal(created[0].expiresAt.getTime(), NOW + 3600 * 1000);
    const link = /(https:\/\/\S+)/.exec(sender.sent[0].text)?.[1] ?? "";
    assert.match(link, /^https:\/\/app\.example\.test\/reset\/confirm#t=[A-Za-z0-9_-]{43}$/);
    assert.equal(created[0].tokenHash, hashToken(link.split("#t=")[1]));
  });

  it("sends nothing and creates nothing when there is no such account", async () => {
    const { deps, sender, created } = resetDeps({ findCredentialsUser: async () => null });
    assert.equal(await resetEmailFlow(deps, { email: "a@example.test" }), "no_account");
    assert.deepEqual([sender.sent.length, created.length], [0, 0]);
  });

  it("sends nothing for a disabled account", async () => {
    const { deps, sender } = resetDeps({
      findCredentialsUser: async () => ({ userId: "u", disabledAt: new Date() }),
    });
    assert.equal(await resetEmailFlow(deps, { email: "a@example.test" }), "no_account");
    assert.equal(sender.sent.length, 0);
  });

  it("honours the base URL and send-limit rules too", async () => {
    assert.equal(await resetEmailFlow(resetDeps({ baseUrl: null }).deps, { email: "a@example.test" }), "no_base_url");
    assert.equal(
      await resetEmailFlow(resetDeps({ consumeEmailSendLimit: async () => false }).deps, { email: "a@example.test" }),
      "limited",
    );
  });
});

describe("email sender seam", () => {
  it("the real sender refuses with a fixed error that names nothing", async () => {
    const sender = getEmailSender();
    assert.ok(sender instanceof UnavailableEmailSender);
    await assert.rejects(
      () => sender.send({ to: "a@example.test", subject: "s", text: "t" }),
      (error: unknown) => {
        assert.ok(error instanceof EmailUnavailableError);
        assert.doesNotMatch((error as Error).message, /@|token|http/);
        return true;
      },
    );
  });

  it("the fake keeps messages in memory", async () => {
    const fake = new FakeEmailSender();
    await fake.send({ to: "a@example.test", subject: "s", text: "t" });
    assert.deepEqual(fake.sent, [{ to: "a@example.test", subject: "s", text: "t" }]);
  });
});

describe("auth logger", () => {
  const original = { error: console.error, warn: console.warn };
  afterEach(() => {
    console.error = original.error;
    console.warn = original.warn;
  });

  function drizzleLikeError() {
    const inner = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
    const outer = new Error(
      "Failed query: insert into users (email) values ($1) params: secret@example.test,$2hash",
    );
    outer.cause = inner;
    return new DatabaseError("createUserWithAccount", outer);
  }

  it("reduces an error to class, step and SQLSTATE, with none of its text", () => {
    const summary = summariseAuthError(drizzleLikeError());
    assert.deepEqual(summary, { kind: "DatabaseError", step: "createUserWithAccount", sqlstate: "23505" });
  });

  it("finds a DatabaseError inside Auth.js's cause.err wrapper", () => {
    const wrapper = Object.assign(new Error("callback failed: secret@example.test"), {
      type: "CallbackRouteError",
      cause: { err: drizzleLikeError(), provider: "github" },
    });
    assert.deepEqual(summariseAuthError(wrapper), {
      kind: "CallbackRouteError",
      step: "createUserWithAccount",
      sqlstate: "23505",
    });
  });

  it("the Auth.js logger prints no message, no stack, no params, no email", () => {
    const lines: string[] = [];
    console.error = (line: string) => lines.push(String(line));
    console.warn = (line: string) => lines.push(String(line));
    const wrapper = Object.assign(new Error("callback failed for secret@example.test"), {
      type: "CallbackRouteError",
      cause: { err: drizzleLikeError() },
    });
    authLogger.error(wrapper);
    authLogger.warn("debug-enabled");
    authLogger.debug();
    assert.equal(lines.length, 2);
    for (const line of lines) {
      assert.doesNotMatch(line, /secret|example\.test|params|insert into|\bat \w+ \(|stack/i);
      JSON.parse(line);
    }
    assert.match(lines[0], /CallbackRouteError/);
    assert.match(lines[0], /createUserWithAccount/);
    assert.match(lines[0], /23505/);
  });

  it("a hostile error name cannot flood or inject into a line", () => {
    const hostile = Object.assign(new Error("x"), { name: "Evil\nname with spaces and \"quotes\"" });
    assert.equal(summariseAuthError(hostile).kind, "Error");
    assert.deepEqual(summariseAuthError("a string"), { kind: "NonError" });
    assert.deepEqual(summariseAuthError(null), { kind: "NonError" });
  });
});
