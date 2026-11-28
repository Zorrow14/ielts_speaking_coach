/**
 * The smoke script's check logic, fed fake responses. Nothing here touches
 * the network.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkHealth,
  checkHomeRedirect,
  checkLogin,
  checkQuestionUnauthenticated,
  checkSecurityHeaders,
  formatTable,
  normaliseBaseUrl,
  runSmokeChecks,
  type SmokeResponse,
} from "../../lib/smoke";

const BASE = new URL("https://app.example.test/");

const GOOD_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "content-type": "text/html; charset=utf-8",
};

function response(
  status: number,
  body = "",
  headers: Record<string, string> = {},
): SmokeResponse {
  return { status, body, headers };
}

const healthy = response(
  200,
  JSON.stringify({
    status: "ok",
    database: "reachable",
    schema: { expected: 8, applied: 8, ahead: 0 },
  }),
);

const goodInputs = {
  health: healthy,
  login: response(200, "<html></html>", GOOD_HEADERS),
  home: response(307, "", { location: "/login?callbackUrl=%2F" }),
  question: response(401, JSON.stringify({ error: "Not signed in." }), {
    "content-type": "application/json",
  }),
};

describe("smoke: base URL", () => {
  it("adds https to a bare host and drops any path", () => {
    assert.equal(normaliseBaseUrl("app.example.test/foo?x=1")?.href, "https://app.example.test/");
  });
  it("keeps an explicit http scheme for local runs", () => {
    assert.equal(normaliseBaseUrl("http://localhost:3000")?.origin, "http://localhost:3000");
  });
  it("rejects a missing or non-http URL", () => {
    assert.equal(normaliseBaseUrl(undefined), null);
    assert.equal(normaliseBaseUrl("ftp://example.test"), null);
  });
});

describe("smoke: health", () => {
  it("passes on 200 ok and reports the schema counts", () => {
    const result = checkHealth(healthy);
    assert.equal(result.pass, true);
    assert.match(result.detail, /schema 8\/8 applied/);
  });

  it("fails on schema_behind and names the missing migrations", () => {
    const result = checkHealth(
      response(
        503,
        JSON.stringify({
          status: "schema_behind",
          schema: { expected: 8, applied: 7, missing: ["0007_overall_core"] },
        }),
      ),
    );
    assert.equal(result.pass, false);
    assert.match(result.detail, /503/);
    assert.match(result.detail, /7\/8/);
    assert.match(result.detail, /0007_overall_core/);
  });

  it("fails on a 200 whose status is not ok", () => {
    assert.equal(checkHealth(response(200, JSON.stringify({ status: "degraded" }))).pass, false);
  });

  it("fails on a non-JSON body without echoing it", () => {
    const result = checkHealth(response(500, "<html>secret stack</html>"));
    assert.equal(result.pass, false);
    assert.doesNotMatch(result.detail, /secret/);
  });

  it("fails when there was no response at all", () => {
    const result = checkHealth({ error: "TypeError" });
    assert.equal(result.pass, false);
    assert.match(result.detail, /no response/);
  });
});

describe("smoke: login and redirect", () => {
  it("passes a 200 login page", () => {
    assert.equal(checkLogin(goodInputs.login).pass, true);
  });

  it("explains a Vercel Deployment Protection redirect", () => {
    const result = checkLogin(
      response(302, "", { location: "https://vercel.com/sso-api?url=..." }),
    );
    assert.equal(result.pass, false);
    assert.match(result.detail, /Deployment Protection/);
  });

  it("passes a relative redirect to /login", () => {
    assert.equal(checkHomeRedirect(goodInputs.home, BASE).pass, true);
  });

  it("passes an absolute same-origin redirect to /login", () => {
    const home = response(302, "", { location: "https://app.example.test/login" });
    assert.equal(checkHomeRedirect(home, BASE).pass, true);
  });

  it("fails when / is served to a signed-out visitor", () => {
    const result = checkHomeRedirect(response(200, "<html>home</html>"), BASE);
    assert.equal(result.pass, false);
    assert.match(result.detail, /HTTP 200/);
  });

  it("fails a redirect somewhere other than /login", () => {
    const result = checkHomeRedirect(response(307, "", { location: "/practice" }), BASE);
    assert.equal(result.pass, false);
    assert.match(result.detail, /\/practice/);
  });

  it("fails a redirect to another origin", () => {
    const home = response(307, "", { location: "https://evil.example/login" });
    assert.equal(checkHomeRedirect(home, BASE).pass, false);
  });
});

describe("smoke: unauthenticated API", () => {
  it("passes a 401 JSON error", () => {
    assert.equal(checkQuestionUnauthenticated(goodInputs.question).pass, true);
  });

  it("fails a 401 that is an HTML page", () => {
    const result = checkQuestionUnauthenticated(
      response(401, "<html>login</html>", { "content-type": "text/html" }),
    );
    assert.equal(result.pass, false);
  });

  it("fails loudly when the route answers without a session", () => {
    const result = checkQuestionUnauthenticated(
      response(200, JSON.stringify({ question: "x" }), { "content-type": "application/json" }),
    );
    assert.equal(result.pass, false);
    assert.match(result.detail, /NOT protected/);
  });
});

describe("smoke: security headers", () => {
  it("passes when every header is right", () => {
    assert.ok(checkSecurityHeaders(goodInputs.login).every((r) => r.pass));
  });

  it("fails each missing header on its own row", () => {
    const results = checkSecurityHeaders(response(200, "", {}));
    assert.equal(results.length, 5);
    assert.equal(results.filter((r) => !r.pass).length, 4, "only 'no x-powered-by' passes");
  });

  it("fails when x-powered-by is present", () => {
    const results = checkSecurityHeaders(
      response(200, "", { ...GOOD_HEADERS, "x-powered-by": "Next.js" }),
    );
    const powered = results.find((r) => r.name.includes("X-Powered-By"));
    assert.equal(powered?.pass, false);
  });

  it("fails a frame option other than DENY, and HSTS with max-age=0", () => {
    const results = checkSecurityHeaders(
      response(200, "", {
        ...GOOD_HEADERS,
        "x-frame-options": "SAMEORIGIN",
        "strict-transport-security": "max-age=0",
      }),
    );
    assert.equal(results.find((r) => r.name.includes("Frame"))?.pass, false);
    assert.equal(results.find((r) => r.name.includes("Strict"))?.pass, false);
  });

  it("does not print the CSP value", () => {
    const [csp] = checkSecurityHeaders(goodInputs.login);
    assert.doesNotMatch(csp.detail, /default-src/);
  });
});

describe("smoke: whole run", () => {
  it("passes a healthy deployment", () => {
    const results = runSmokeChecks(goodInputs, BASE);
    assert.equal(results.length, 9);
    assert.ok(results.every((r) => r.pass));
    assert.match(formatTable(results), /All 9 checks passed/);
  });

  it("counts failures in the summary", () => {
    const results = runSmokeChecks({ ...goodInputs, health: { error: "TimeoutError" } }, BASE);
    assert.match(formatTable(results), /1 of 9 checks FAILED/);
  });
});
