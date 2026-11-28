/**
 * The sign-in allowlist. Pure decisions over a fake GitHub profile.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decideSignIn,
  EMAIL_ALLOWLIST_DEPRECATION,
  parseEmails,
  parseGithubIds,
  type AllowlistEnv,
} from "../../lib/allowlist";

const ME = { id: 105901717, email: "me@example.test" };
const SOMEONE_ELSE = { id: 42, email: "other@example.test" };

const IDS_ONLY: AllowlistEnv = { allowedGithubIds: "105901717", allowedEmails: undefined };
const EMAILS_ONLY: AllowlistEnv = { allowedGithubIds: undefined, allowedEmails: "me@example.test" };
const BOTH: AllowlistEnv = { allowedGithubIds: "105901717", allowedEmails: "me@example.test" };

describe("allowlist: GitHub ids", () => {
  it("allows a listed id", () => {
    const decision = decideSignIn(ME, IDS_ONLY);
    assert.equal(decision.allowed, true);
    assert.equal(decision.mode, "github_id");
    assert.equal(decision.deprecationWarning, undefined, "no warning in id mode");
  });

  it("denies an unlisted id", () => {
    const decision = decideSignIn(SOMEONE_ELSE, IDS_ONLY);
    assert.equal(decision.allowed, false);
    assert.equal(decision.mode, "github_id");
  });

  it("denies a matching email with a different id when ids are configured", () => {
    // The attack the change exists to stop: an account that reports my email.
    const impostor = { id: 999, email: "me@example.test" };
    const decision = decideSignIn(impostor, BOTH);
    assert.equal(decision.allowed, false);
    assert.equal(decision.mode, "github_id", "email is ignored once ids are set");
  });

  it("allows my id even when my email is no longer in ALLOWED_EMAILS", () => {
    const decision = decideSignIn({ id: 105901717, email: "changed@example.test" }, BOTH);
    assert.equal(decision.allowed, true);
  });

  it("accepts the id as a numeric string, as some providers send it", () => {
    assert.equal(decideSignIn({ id: "105901717" }, IDS_ONLY).allowed, true);
  });

  it("denies a profile with no id, or a non-numeric one", () => {
    assert.equal(decideSignIn({ email: "me@example.test" }, IDS_ONLY).allowed, false);
    assert.equal(decideSignIn({ id: "Zorrow14" }, IDS_ONLY).allowed, false);
    assert.equal(decideSignIn({ id: -105901717 }, IDS_ONLY).allowed, false);
    assert.equal(decideSignIn({ id: 1.5 }, { allowedGithubIds: "1", allowedEmails: undefined }).allowed, false);
    assert.equal(decideSignIn(undefined, IDS_ONLY).allowed, false);
    assert.equal(decideSignIn(null, IDS_ONLY).allowed, false);
  });

  it("handles whitespace, empty entries and leading zeros in the list", () => {
    const env = { allowedGithubIds: "  7 , ,105901717 ,  0042", allowedEmails: undefined };
    assert.equal(decideSignIn(ME, env).allowed, true);
    assert.equal(decideSignIn({ id: 42 }, env).allowed, true);
    assert.equal(decideSignIn({ id: 8 }, env).allowed, false);
    assert.deepEqual(parseGithubIds(env.allowedGithubIds), { ids: ["7", "105901717", "42"], invalid: 0 });
  });

  it("does not match a login pasted in by mistake, and does not fall back to email", () => {
    const env = { allowedGithubIds: "Zorrow14", allowedEmails: "me@example.test" };
    const decision = decideSignIn(ME, env);
    assert.equal(decision.allowed, false, "a typo in the stronger setting must not downgrade the lock");
    assert.equal(decision.mode, "github_id");
    assert.match(decision.logLine, /no valid numeric id/);
    assert.match(decision.logLine, /1 non-numeric entry/);
  });

  it("does not partially match one id inside another", () => {
    assert.equal(decideSignIn({ id: 10590171 }, IDS_ONLY).allowed, false);
    assert.equal(decideSignIn({ id: 1059017170 }, IDS_ONLY).allowed, false);
  });
});

describe("allowlist: deprecated email fallback", () => {
  it("works when ids are unset, and warns", () => {
    const decision = decideSignIn(ME, EMAILS_ONLY);
    assert.equal(decision.allowed, true);
    assert.equal(decision.mode, "email");
    assert.equal(decision.deprecationWarning, EMAIL_ALLOWLIST_DEPRECATION);
  });

  it("treats a blank ALLOWED_GITHUB_IDS as unset", () => {
    const decision = decideSignIn(ME, { allowedGithubIds: "  ,  ", allowedEmails: "me@example.test" });
    assert.equal(decision.mode, "github_id", "a value of only commas is still 'set'");
    const blank = decideSignIn(ME, { allowedGithubIds: "   ", allowedEmails: "me@example.test" });
    assert.equal(blank.mode, "email");
    assert.equal(blank.allowed, true);
  });

  it("denies an unlisted email", () => {
    assert.equal(decideSignIn(SOMEONE_ELSE, EMAILS_ONLY).allowed, false);
  });

  it("compares case-insensitively and ignores surrounding whitespace", () => {
    const env = { allowedGithubIds: undefined, allowedEmails: "  Me@Example.TEST , x@y.test" };
    assert.equal(decideSignIn({ id: 1, email: " ME@example.test " }, env).allowed, true);
    assert.deepEqual(parseEmails(env.allowedEmails), ["me@example.test", "x@y.test"]);
  });

  it("denies a profile with no email", () => {
    assert.equal(decideSignIn({ id: 1 }, EMAILS_ONLY).allowed, false);
    assert.equal(decideSignIn({ id: 1, email: "" }, EMAILS_ONLY).allowed, false);
  });
});

describe("allowlist: fail closed", () => {
  it("denies everyone when both lists are empty", () => {
    for (const env of [
      { allowedGithubIds: undefined, allowedEmails: undefined },
      { allowedGithubIds: "", allowedEmails: "" },
      { allowedGithubIds: " ", allowedEmails: " , " },
    ]) {
      const decision = decideSignIn(ME, env);
      assert.equal(decision.allowed, false);
      assert.equal(decision.mode, "none");
    }
  });
});

describe("allowlist: nothing identifying in the log line", () => {
  it("never contains the id or the email", () => {
    const cases: Array<[unknown, AllowlistEnv]> = [
      [ME, IDS_ONLY],
      [SOMEONE_ELSE, IDS_ONLY],
      [ME, EMAILS_ONLY],
      [SOMEONE_ELSE, EMAILS_ONLY],
      [ME, { allowedGithubIds: undefined, allowedEmails: undefined }],
    ];
    for (const [profile, env] of cases) {
      const decision = decideSignIn(profile as typeof ME, env);
      const out = `${decision.logLine} ${decision.deprecationWarning ?? ""}`;
      assert.doesNotMatch(out, /105901717|\b42\b|@example\.test/);
    }
  });
});
