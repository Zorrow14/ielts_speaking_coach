/**
 * The small pure pieces of the auth layer: messages, sign-up mode, public
 * paths, login error classification, forms, invite codes and email tokens.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { RequestLog } from "../../lib/log";
import { classifyLoginError } from "../../lib/auth/login-errors";
import {
  ERROR_MESSAGES,
  NOTICE_MESSAGES,
  isErrorCode,
  messageFor,
} from "../../lib/auth/messages";
import { isPublicPath, PUBLIC_PATHS } from "../../lib/auth/public-paths";
import { signupMode } from "../../lib/auth/signup-mode";
import { formString, normaliseEmail, oneOf, outcome } from "../../lib/auth/forms";
import {
  canonicaliseInviteCode,
  generateInviteCode,
  hashEnteredInviteCode,
} from "../../lib/auth/invite-code";
import {
  appBaseUrl,
  hashToken,
  looksLikeToken,
  newToken,
} from "../../lib/auth/secret-token";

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

describe("messageFor", () => {
  it("every contract code from MULTI_USER.md 11 and 11a has text", () => {
    const errors = [
      "credentials", "disabled", "ended", "password_changed", "rate_limited",
      "invite_required", "invite_invalid", "signup_closed", "email_in_use",
      "no_email", "maintenance", "token_invalid", "password_rules", "password_mismatch",
    ];
    for (const code of errors) assert.ok(messageFor("error", code), code);
    for (const code of ["signup_sent", "reset_sent", "reset_done"]) {
      assert.ok(messageFor("notice", code), code);
    }
  });

  it("an unknown error code shows the credentials text, never the raw value", () => {
    const text = messageFor("error", "<script>alert(1)</script>");
    assert.equal(text, ERROR_MESSAGES.credentials);
    assert.equal(messageFor("error", "AccessDenied"), ERROR_MESSAGES.credentials);
    assert.equal(messageFor("error", "CredentialsSignin"), ERROR_MESSAGES.credentials);
  });

  it("prototype keys are not codes", () => {
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      assert.equal(isErrorCode(key), false, key);
      assert.equal(messageFor("error", key), ERROR_MESSAGES.credentials);
      assert.equal(messageFor("notice", key), null);
    }
  });

  it("an absent or empty code shows nothing; an unknown notice shows nothing", () => {
    assert.equal(messageFor("error", undefined), null);
    assert.equal(messageFor("error", ""), null);
    assert.equal(messageFor("notice", undefined), null);
    assert.equal(messageFor("notice", "nope"), null);
    assert.equal(messageFor("notice", "credentials"), null, "an error code is not a notice");
  });

  it("takes the first value when the query string repeats the parameter", () => {
    assert.equal(messageFor("error", ["disabled", "ended"]), ERROR_MESSAGES.disabled);
    assert.equal(messageFor("error", []), null);
  });

  it("no message mentions an email address, an invite code, or says which check failed", () => {
    for (const text of [...Object.values(ERROR_MESSAGES), ...Object.values(NOTICE_MESSAGES)]) {
      assert.doesNotMatch(text, /@|[A-Z0-9]{4}-[A-Z0-9]{4}/);
    }
    assert.doesNotMatch(ERROR_MESSAGES.credentials, /\b(unknown|no such|not found|wrong password|wrong email)\b/i);
    assert.doesNotMatch(ERROR_MESSAGES.invite_invalid, /expired|revoked|used/i);
  });

  it("the sign-up and reset notices do not say whether an account exists", () => {
    assert.doesNotMatch(NOTICE_MESSAGES.signup_sent, /already|exists|no account/i);
    assert.doesNotMatch(NOTICE_MESSAGES.reset_sent, /no account|not found|does not exist/i);
  });
});

describe("signupMode", () => {
  it('only the exact value "invite" opens sign-up', () => {
    assert.equal(signupMode("invite"), "invite");
  });

  it("everything else is closed", () => {
    for (const v of [undefined, "", "closed", "open", "Invite", "INVITE", " invite", "invite ", "yes", "1", "true"]) {
      assert.equal(signupMode(v), "closed", JSON.stringify(v));
    }
  });
});

describe("public paths", () => {
  it("is exactly the list in MULTI_USER.md 11a", () => {
    assert.deepEqual([...PUBLIC_PATHS].sort(), [
      "/api/health", "/auth/end", "/login", "/privacy", "/reset",
      "/reset/confirm", "/signup", "/terms", "/verify",
    ]);
  });

  it("allows those, and /api/auth/*", () => {
    for (const p of PUBLIC_PATHS) assert.equal(isPublicPath(p), true, p);
    for (const p of ["/api/auth", "/api/auth/signin", "/api/auth/callback/github", "/login/"]) {
      assert.equal(isPublicPath(p), true, p);
    }
  });

  it("refuses everything else, including look-alikes", () => {
    for (const p of [
      "/", "/settings", "/admin", "/practice", "/history", "/api/question", "/api/evaluate",
      "/api/account/export", "/api/authx", "/api/auth-evil", "/loginx", "/login/extra",
      "/reset/other", "/verify/x", "/auth", "/auth/end/x", "/privacy/x", "/api/health/x", "//login",
    ]) {
      assert.equal(isPublicPath(p), false, p);
    }
  });
});

describe("classifyLoginError", () => {
  const authError = (type: string, code?: string) => Object.assign(new Error("x"), { type, code });

  it("a plain credentials failure, any other Auth.js refusal, and a refused limit are all 'credentials'", () => {
    assert.equal(classifyLoginError(authError("CredentialsSignin", "credentials")), "credentials");
    assert.equal(classifyLoginError(authError("AccessDenied")), "credentials");
    assert.equal(classifyLoginError(authError("CallbackRouteError")), "credentials");
    assert.equal(classifyLoginError(authError("CredentialsSignin", "something-else")), "credentials");
  });

  it("disabled and unavailable pass through, only for CredentialsSignin", () => {
    assert.equal(classifyLoginError(authError("CredentialsSignin", "disabled")), "disabled");
    assert.equal(classifyLoginError(authError("CredentialsSignin", "unavailable")), "unavailable");
    assert.equal(classifyLoginError(authError("AccessDenied", "disabled")), "credentials");
  });

  it("anything that is not an Auth.js error is 'unavailable'", () => {
    for (const e of [new Error("boom"), null, undefined, "string", 42]) {
      assert.equal(classifyLoginError(e), "unavailable");
    }
  });

  it("only ever returns a code the page can render", () => {
    for (const e of [authError("CredentialsSignin", "<script>"), new Error("x"), authError("X")]) {
      assert.ok(isErrorCode(classifyLoginError(e)));
    }
  });
});

describe("forms", () => {
  it("normaliseEmail trims, lower-cases, and rejects non-addresses", () => {
    assert.equal(normaliseEmail("  Me@Example.TEST "), "me@example.test");
    for (const bad of ["", "   ", "nope", "a@b", "a b@c.d", "@x.y", "x@.", 5, null, undefined, "a@b.c".padEnd(300, "x")]) {
      assert.equal(normaliseEmail(bad), null, String(bad));
    }
  });

  it("formString caps length and ignores files and missing fields", () => {
    const data = new FormData();
    data.set("a", "x".repeat(100));
    data.set("f", new Blob(["hi"]), "hi.txt");
    assert.equal(formString(data, "a", 10), "x".repeat(10));
    assert.equal(formString(data, "missing"), "");
    assert.equal(formString(data, "f"), "");
  });

  it("oneOf only returns listed values", () => {
    assert.equal(oneOf("google", ["google", "github"] as const), "google");
    assert.equal(oneOf("constructor", ["google", "github"] as const), null);
  });

  it("outcome returns the path unchanged and logs only the error code", () => {
    const lines: string[] = [];
    const original = console.warn;
    console.warn = (line: string) => lines.push(String(line));
    try {
      const to = outcome(new RequestLog("/verify", "POST"), "/verify?error=password_rules#t=SECRETTOKEN");
      assert.equal(to, "/verify?error=password_rules#t=SECRETTOKEN");
    } finally {
      console.warn = original;
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0], /password_rules/);
    assert.doesNotMatch(lines[0], /SECRETTOKEN|#t=/);
  });
});

describe("invite codes", () => {
  it("generates XXXX-XXXX-XXXX-XXXX in the Crockford alphabet, with 80 bits", () => {
    const { display, codeHash } = generateInviteCode();
    assert.match(display, /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    assert.match(codeHash, /^[0-9a-f]{64}$/);
    assert.equal(hashEnteredInviteCode(display), codeHash, "what was shown hashes to what was stored");
    const seen = new Set(Array.from({ length: 200 }, () => generateInviteCode().display));
    assert.equal(seen.size, 200);
  });

  it("forgives case, spaces, hyphens and Crockford look-alikes, and nothing else", () => {
    const { display, codeHash } = generateInviteCode();
    const plain = display.replace(/-/g, "");
    assert.equal(hashEnteredInviteCode(plain.toLowerCase()), codeHash);
    assert.equal(hashEnteredInviteCode(` ${display.replace(/-/g, " ")} `), codeHash);
    assert.equal(canonicaliseInviteCode("OIL0-0000-0000-0000"), "0110000000000000");
  });

  it("rejects wrong lengths, forbidden letters, and non-strings without throwing", () => {
    for (const bad of ["", "ABCD", "ABCD-ABCD-ABCD-ABC", "ABCD-ABCD-ABCD-ABCDE", "UUUU-UUUU-UUUU-UUUU", "ABCD-ABCD-ABCD-AB!D", null, undefined, 12, {}, "A".repeat(100)]) {
      assert.equal(hashEnteredInviteCode(bad), null, String(bad));
    }
  });
});

describe("email tokens", () => {
  it("are 256 random bits, base64url, and unique", () => {
    const token = newToken();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(looksLikeToken(token), true);
    assert.equal(new Set(Array.from({ length: 100 }, newToken)).size, 100);
  });

  it("the stored value is a SHA-256 that does not reveal the token", () => {
    const token = newToken();
    const stored = hashToken(token);
    assert.match(stored, /^[0-9a-f]{64}$/);
    assert.ok(!stored.includes(token.slice(0, 8)));
    assert.equal(stored, hashToken(token));
    assert.notEqual(stored, hashToken(newToken()));
  });

  it("looksLikeToken rejects anything not shaped like ours", () => {
    for (const bad of ["", "short", "x".repeat(44), `${"a".repeat(42)}!`, null, undefined, 1]) {
      assert.equal(looksLikeToken(bad), false, String(bad));
    }
  });

  it("appBaseUrl comes from APP_BASE_URL only, and only http(s)", () => {
    assert.equal(appBaseUrl("https://app.example.test"), "https://app.example.test");
    assert.equal(appBaseUrl("https://app.example.test/some/path?x=1"), "https://app.example.test");
    assert.equal(appBaseUrl("http://localhost:3000"), "http://localhost:3000");
    for (const bad of [undefined, "", "app.example.test", "javascript:alert(1)", "ftp://x.test", "not a url"]) {
      assert.equal(appBaseUrl(bad as string | undefined), null, String(bad));
    }
  });
});
