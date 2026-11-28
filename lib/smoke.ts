/**
 * The check logic behind `npm run smoke -- <url>`.
 *
 * Pure: it takes responses that have already been fetched and returns
 * pass/fail rows, so the tests can feed it fake responses and the script is
 * left with nothing but fetching and printing.
 *
 * Nothing here needs credentials. Every check is something an anonymous
 * visitor can observe, which is the point: it can be run against production
 * by anyone, from anywhere, without a secret in the shell.
 *
 * What the rows may contain: status codes, header NAMES, and the schema
 * counts the health route already publishes. Never a response body, and
 * never a header value other than the ones being asserted on.
 */

/** A fetched response reduced to what the checks read. Header names lower-case. */
export type SmokeResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** A fetch that did not produce a response at all. */
export type SmokeFailure = { error: string };

export type Fetched = SmokeResponse | SmokeFailure;

export type SmokeInputs = {
  /** GET /api/health */
  health: Fetched;
  /** GET /login */
  login: Fetched;
  /** GET / with redirects NOT followed */
  home: Fetched;
  /** POST /api/question with no session */
  question: Fetched;
};

export type CheckResult = {
  name: string;
  pass: boolean;
  detail: string;
};

function isFailure(value: Fetched): value is SmokeFailure {
  return "error" in value;
}

function unreachable(name: string, value: SmokeFailure): CheckResult {
  return { name, pass: false, detail: `no response (${value.error})` };
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Accepts `https://host` or `host`, rejects anything that is not http(s). */
export function normaliseBaseUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    // Checks are made against the origin; a path would be silently ignored.
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function checkHealth(health: Fetched): CheckResult {
  const name = "GET /api/health is 200 and ok";
  if (isFailure(health)) return unreachable(name, health);

  const json = parseJson(health.body);
  const schema = isRecord(json) && isRecord(json.schema) ? json.schema : null;
  const counts =
    schema && typeof schema.expected === "number" && typeof schema.applied === "number"
      ? `schema ${schema.applied}/${schema.expected} applied`
      : "no schema counts";

  if (health.status !== 200) {
    const status = isRecord(json) && typeof json.status === "string" ? json.status : "?";
    const missing =
      schema && Array.isArray(schema.missing) && schema.missing.length > 0
        ? `, missing ${schema.missing.filter((m) => typeof m === "string").join(", ")}`
        : "";
    return {
      name,
      pass: false,
      detail: `HTTP ${health.status}, status "${status}", ${counts}${missing}`,
    };
  }
  if (!isRecord(json) || json.status !== "ok") {
    return { name, pass: false, detail: `HTTP 200 but status is not "ok"` };
  }
  return { name, pass: true, detail: `HTTP 200, status "ok", ${counts}` };
}

export function checkLogin(login: Fetched): CheckResult {
  const name = "GET /login is 200";
  if (isFailure(login)) return unreachable(name, login);
  if (login.status === 200) return { name, pass: true, detail: "HTTP 200" };
  return { name, pass: false, detail: deploymentProtectionHint(login) };
}

/** A redirect to Vercel's SSO wall means Deployment Protection, not the app. */
function deploymentProtectionHint(response: SmokeResponse): string {
  const location = response.headers.location ?? "";
  if (/vercel\.com\/(sso-api|login)/i.test(location)) {
    return `HTTP ${response.status} to Vercel's login: Deployment Protection is on for this URL`;
  }
  return `HTTP ${response.status}`;
}

export function checkHomeRedirect(home: Fetched, base: URL): CheckResult {
  const name = "GET / signed out redirects to /login";
  if (isFailure(home)) return unreachable(name, home);

  const isRedirect = home.status >= 300 && home.status < 400;
  const location = home.headers.location;
  if (!isRedirect || !location) {
    return {
      name,
      pass: false,
      detail: `HTTP ${home.status}${location ? "" : ", no Location header"}`,
    };
  }

  let target: URL;
  try {
    target = new URL(location, base);
  } catch {
    return { name, pass: false, detail: `HTTP ${home.status}, unparseable Location` };
  }
  const sameOrigin = target.origin === base.origin;
  if (sameOrigin && target.pathname === "/login") {
    return { name, pass: true, detail: `HTTP ${home.status} to /login` };
  }
  return {
    name,
    pass: false,
    detail: sameOrigin
      ? `HTTP ${home.status} to ${target.pathname}, expected /login`
      : deploymentProtectionHint(home),
  };
}

export function checkQuestionUnauthenticated(question: Fetched): CheckResult {
  const name = "POST /api/question signed out is 401 JSON";
  if (isFailure(question)) return unreachable(name, question);

  const type = question.headers["content-type"] ?? "";
  const json = parseJson(question.body);
  const isJson = type.includes("application/json") && isRecord(json);

  if (question.status === 401 && isJson && typeof json.error === "string") {
    return { name, pass: true, detail: "HTTP 401, JSON error body" };
  }
  if (question.status === 401) {
    return { name, pass: false, detail: "HTTP 401 but the body is not a JSON error" };
  }
  // A 200 here would mean an anonymous request reached Gemini.
  return {
    name,
    pass: false,
    detail: `HTTP ${question.status}${question.status < 300 ? " - route is NOT protected" : ""}`,
  };
}

/**
 * The headers next.config.ts sets. Checked on /login, an HTML page, because
 * that is where clickjacking and script injection matter.
 */
export function checkSecurityHeaders(response: Fetched): CheckResult[] {
  const names = [
    "Content-Security-Policy present",
    "X-Content-Type-Options: nosniff",
    "X-Frame-Options: DENY",
    "Strict-Transport-Security present",
    "No X-Powered-By header",
  ];
  if (isFailure(response)) return names.map((name) => unreachable(name, response));

  const h = response.headers;
  const csp = h["content-security-policy"] ?? "";
  const hsts = h["strict-transport-security"] ?? "";

  return [
    {
      name: names[0],
      pass: csp.includes("default-src"),
      detail: csp ? "present" : "missing",
    },
    {
      name: names[1],
      pass: (h["x-content-type-options"] ?? "").toLowerCase() === "nosniff",
      detail: h["x-content-type-options"] ? "present" : "missing",
    },
    {
      name: names[2],
      pass: (h["x-frame-options"] ?? "").toUpperCase() === "DENY",
      detail: h["x-frame-options"] ? `"${h["x-frame-options"]}"` : "missing",
    },
    {
      name: names[3],
      pass: /max-age=[1-9]\d*/.test(hsts),
      detail: hsts ? "present" : "missing",
    },
    {
      name: names[4],
      pass: !("x-powered-by" in h),
      detail: "x-powered-by" in h ? "present - poweredByHeader is not off" : "absent",
    },
  ];
}

export function runSmokeChecks(inputs: SmokeInputs, base: URL): CheckResult[] {
  return [
    checkHealth(inputs.health),
    checkLogin(inputs.login),
    checkHomeRedirect(inputs.home, base),
    checkQuestionUnauthenticated(inputs.question),
    ...checkSecurityHeaders(inputs.login),
  ];
}

/** A fixed-width pass/fail table. */
export function formatTable(results: readonly CheckResult[]): string {
  const width = Math.max(...results.map((r) => r.name.length));
  const lines = results.map(
    (r) => `  ${r.pass ? "PASS" : "FAIL"}  ${r.name.padEnd(width)}  ${r.detail}`,
  );
  const failed = results.filter((r) => !r.pass).length;
  lines.push(
    "",
    failed === 0
      ? `  All ${results.length} checks passed.`
      : `  ${failed} of ${results.length} checks FAILED.`,
  );
  return lines.join("\n");
}
