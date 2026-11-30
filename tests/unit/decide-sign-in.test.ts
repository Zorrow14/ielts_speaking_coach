/**
 * The sign-in decision (MULTI_USER.md sections 2 and 10). Pure: no database,
 * no Auth.js. This replaces tests/unit/allowlist.test.ts, keeping every
 * fail-closed case: a missing or malformed setting only ever shuts the door.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { decideSignIn, type SignInInput } from "../../lib/auth/decide-sign-in";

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

const INVITE = { inviteId: "11111111-1111-4111-8111-111111111111" };
const ACCOUNT = { userId: "22222222-2222-4222-8222-222222222222", disabledAt: null };

function input(overrides: Partial<SignInInput> = {}): SignInInput {
  return {
    provider: "github",
    account: null,
    mode: "invite",
    invite: null,
    email: "new@example.test",
    emailVouched: false,
    emailOwnerUserId: null,
    ...overrides,
  };
}

describe("decideSignIn: existing accounts", () => {
  it("lets an existing account in with no invite, in any mode", () => {
    for (const mode of ["invite", "closed", "open", undefined, ""]) {
      const d = decideSignIn(input({ account: ACCOUNT, mode }));
      assert.deepEqual(d, { allow: true, action: "existing", userId: ACCOUNT.userId }, `mode ${mode}`);
    }
  });

  it("refuses a disabled user, whatever else is true", () => {
    const d = decideSignIn(
      input({ account: { ...ACCOUNT, disabledAt: new Date() }, invite: INVITE }),
    );
    assert.deepEqual(d, { allow: false, reason: "disabled" });
  });

  it("refuses a credentials account whose email is unverified", () => {
    const base = input({ provider: "credentials", account: ACCOUNT });
    assert.deepEqual(decideSignIn(base), { allow: false, reason: "credentials" });
    assert.deepEqual(decideSignIn({ ...base, credentialsEmailVerified: false }), {
      allow: false,
      reason: "credentials",
    });
    assert.equal(decideSignIn({ ...base, credentialsEmailVerified: true }).allow, true);
  });

  it("refuses a disabled credentials user even when verified", () => {
    const d = decideSignIn(
      input({
        provider: "credentials",
        account: { ...ACCOUNT, disabledAt: new Date() },
        credentialsEmailVerified: true,
      }),
    );
    assert.deepEqual(d, { allow: false, reason: "disabled" });
  });
});

describe("decideSignIn: new accounts", () => {
  it("creates an account for a new identity with a valid invite", () => {
    const d = decideSignIn(input({ invite: INVITE }));
    assert.deepEqual(d, {
      allow: true,
      action: "create",
      inviteId: INVITE.inviteId,
      email: "new@example.test",
      emailVerified: false,
    });
  });

  it("refuses a new identity without an invite", () => {
    assert.deepEqual(decideSignIn(input()), { allow: false, reason: "invite_required" });
  });

  it("refuses everything in closed mode, even with an invite", () => {
    assert.deepEqual(decideSignIn(input({ mode: "closed", invite: INVITE })), {
      allow: false,
      reason: "signup_closed",
    });
  });

  it('treats "open" as closed (reserved, not implemented)', () => {
    assert.deepEqual(decideSignIn(input({ mode: "open", invite: INVITE })), {
      allow: false,
      reason: "signup_closed",
    });
  });

  it("treats a missing, empty, odd-cased or padded mode as closed", () => {
    for (const mode of [undefined, "", "INVITE", "Invite", " invite", "invite ", "true", "1"]) {
      assert.deepEqual(
        decideSignIn(input({ mode, invite: INVITE })),
        { allow: false, reason: "signup_closed" },
        `mode ${JSON.stringify(mode)}`,
      );
    }
  });

  it("refuses a new identity with no email, blank or null", () => {
    for (const email of [null, undefined, "", "   "]) {
      assert.deepEqual(decideSignIn(input({ invite: INVITE, email })), {
        allow: false,
        reason: "no_email",
      });
    }
  });

  it("never creates a credentials account from a sign-in", () => {
    assert.deepEqual(
      decideSignIn(input({ provider: "credentials", invite: INVITE })),
      { allow: false, reason: "credentials" },
    );
  });

  it("refuses an unknown provider", () => {
    for (const provider of ["", "twitter", "GitHub", "constructor"]) {
      assert.equal(decideSignIn(input({ provider, invite: INVITE })).allow, false);
      assert.equal(decideSignIn(input({ provider, account: ACCOUNT })).allow, false);
    }
  });
});

describe("decideSignIn: email conflicts", () => {
  const OWNER = "33333333-3333-4333-8333-333333333333";

  it("refuses a Google email the provider vouches for when another verified account has it", () => {
    const d = decideSignIn(
      input({
        provider: "google",
        invite: INVITE,
        emailVouched: true,
        emailOwnerUserId: OWNER,
      }),
    );
    assert.deepEqual(d, { allow: false, reason: "email_in_use" });
  });

  it("creates a Google account with a verified email when nobody else has it", () => {
    const d = decideSignIn(
      input({ provider: "google", invite: INVITE, emailVouched: true }),
    );
    assert.equal(d.allow, true);
    assert.equal(d.allow && d.action === "create" && d.emailVerified, true);
  });

  it("does not compare a Google email the provider does not vouch for", () => {
    const d = decideSignIn(
      input({
        provider: "google",
        invite: INVITE,
        emailVouched: false,
        emailOwnerUserId: OWNER,
      }),
    );
    assert.equal(d.allow, true);
    assert.equal(d.allow && d.action === "create" && d.emailVerified, false);
  });

  it("never compares a GitHub email, even if the caller passes an owner and 'vouched'", () => {
    const d = decideSignIn(
      input({
        provider: "github",
        invite: INVITE,
        emailVouched: true,
        emailOwnerUserId: OWNER,
      }),
    );
    assert.equal(d.allow, true, "no email oracle on the GitHub path");
    assert.equal(d.allow && d.action === "create" && d.emailVerified, false, "GitHub never verifies");
  });

  it("an existing account is not blocked by an email owner", () => {
    const d = decideSignIn(
      input({ provider: "google", account: ACCOUNT, emailVouched: true, emailOwnerUserId: OWNER }),
    );
    assert.equal(d.allow, true);
  });
});

describe("decideSignIn: fails closed", () => {
  it("every refusal carries a fixed reason and nothing identifying", () => {
    const refusals = [
      decideSignIn(input()),
      decideSignIn(input({ mode: "open", invite: INVITE })),
      decideSignIn(input({ invite: INVITE, email: null })),
      decideSignIn(input({ account: { ...ACCOUNT, disabledAt: new Date() } })),
      decideSignIn(input({ provider: "nope" })),
    ];
    for (const d of refusals) {
      assert.equal(d.allow, false);
      assert.deepEqual(Object.keys(d).sort(), ["allow", "reason"]);
      assert.doesNotMatch(JSON.stringify(d), /@|example\.test|1111|2222/);
    }
  });
});
