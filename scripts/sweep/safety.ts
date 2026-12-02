/**
 * The safety decisions behind `npm run sweep` (RESPONSIVE_PLAN.md D-v), as pure
 * functions so each can be unit tested without a browser, a server or a disk.
 *
 *   buildChildEnv        what environment a spawned `next start` may see
 *   leakedNames          did a (value-free) env report show a secret still set
 *   allowedOrigins       the only origins a browser context may talk to
 *   decideRequest        allow or abort one browser request
 *   checkHost            the fixture server's Host header rule
 *   resolveFixtureRequest  GET/HEAD only, Host check, path containment
 *   forbiddenBundleInputs  server-only modules that must not be in a fixture
 *   sanitizeLabel        a run label that cannot escape .sweep/
 *
 * Plain TypeScript with only `node:path` as a value import, so it runs on Node's
 * native type stripping (scripts/sweep.mts imports it with a `.ts` extension)
 * and is also compiled by tsconfig.tests.json for the unit tests.
 *
 * What these do NOT do: the origin allowlist controls URLs, not the database.
 * The database stays safe because of buildChildEnv (no DATABASE_URL reaches a
 * child) and because the sweep never starts a server with real credentials.
 */
import nodePath from "node:path";

// ---------------------------------------------------------------------------
// Environment for the child `next start`
// ---------------------------------------------------------------------------

/** Names that must never reach a child with a usable value. */
export const BLANKED_SECRETS = [
  "DATABASE_URL",
  "GEMINI_API_KEY",
  "GMAIL_USER",
  "GMAIL_APP_PASSWORD",
] as const;

export type ChildEnvResult =
  | { ok: true; env: Record<string, string> }
  | { ok: false; error: string };

function hasKeyCaseInsensitive(env: Record<string, string | undefined>, name: string): boolean {
  const wanted = name.toLowerCase();
  return Object.keys(env).some((key) => key.toLowerCase() === wanted);
}

/**
 * Builds the environment for a child server.
 *
 * - Refuses (ok: false) when VERCEL_ENV is present at all, even empty: a
 *   sweep started from a Vercel-flavoured shell is not something to guess about.
 * - Removes DATABASE_URL and VERCEL_ENV from the copy, case-insensitively
 *   (Windows environment names are case-insensitive).
 * - With `blankSecrets`, sets DATABASE_URL, GEMINI_API_KEY, GMAIL_USER and
 *   GMAIL_APP_PASSWORD to the empty string. @next/env treats a variable that
 *   is already present in the environment, empty included, as set and does not
 *   overwrite it from .env.local (verified, see the header of sweep.mts), so
 *   the empty value is what the server sees.
 * - Never returns or logs a value. The input is not modified.
 */
export function buildChildEnv(
  inherited: Record<string, string | undefined>,
  options: { blankSecrets: boolean },
): ChildEnvResult {
  if (hasKeyCaseInsensitive(inherited, "VERCEL_ENV")) {
    return {
      ok: false,
      error:
        "VERCEL_ENV is set in this shell. The sweep refuses to run: unset it and try again.",
    };
  }
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(inherited)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === "database_url" || lower === "vercel_env") continue;
    env[key] = value;
  }
  if (options.blankSecrets) {
    for (const name of BLANKED_SECRETS) {
      // Remove any differently-cased twin first so the blank one is the only one.
      for (const key of Object.keys(env)) {
        if (key.toLowerCase() === name.toLowerCase()) delete env[key];
      }
      env[name] = "";
    }
  }
  // Not a secret: keeps Next from phoning home, and from running as `development`.
  env.NEXT_TELEMETRY_DISABLED = "1";
  env.NODE_ENV = "production";
  return { ok: true, env };
}

/**
 * Given a report of which names were NON-EMPTY inside a process that went
 * through Next's own env loading (booleans only, never values), returns the
 * names that still carry a value.
 */
export function leakedNames(report: Record<string, unknown>): string[] {
  return BLANKED_SECRETS.filter((name) => report[name] !== false);
}

// ---------------------------------------------------------------------------
// Origins and requests
// ---------------------------------------------------------------------------

/** `http://127.0.0.1:<port>` for each port this run started. `localhost` is deliberately not allowed: it can resolve to ::1 or elsewhere. */
export function allowedOrigins(ports: readonly number[]): Set<string> {
  const origins = new Set<string>();
  for (const port of ports) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    origins.add(`http://127.0.0.1:${port}`);
  }
  return origins;
}

export function isAllowedOrigin(rawUrl: string, origins: ReadonlySet<string>): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  // `new URL("http://127.0.0.1:3000@evil.test/")` has origin http://evil.test,
  // so a userinfo trick cannot pass. An opaque origin is the string "null".
  return origins.has(url.origin);
}

/** Paths that must never be requested, whatever the method. */
const FORBIDDEN_PATHS = ["/auth/end", "/api"];
/** Prefixes that must never be requested: a stricter superset of the plan's list. */
const FORBIDDEN_PREFIXES = ["/api/", "/auth/end/"];
/** Network-free schemes a page may use for inline assets. */
const LOCAL_SCHEMES = ["data:", "blob:", "about:"];

export type RequestDecision = { allow: true } | { allow: false; reason: string };

/**
 * Allow or abort one request a browser context wants to make.
 *
 * Aborts: a non-allowlisted origin, any method other than GET or HEAD, and the
 * routes that write or spend: everything under /api (this covers /api/question,
 * /api/evaluate, /api/model-answer and /api/account/export) plus /auth/end.
 */
export function decideRequest(
  request: { url: string; method: string },
  origins: ReadonlySet<string>,
): RequestDecision {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return { allow: false, reason: "unparseable url" };
  }
  if (LOCAL_SCHEMES.includes(url.protocol)) {
    return request.method === "GET" || request.method === "HEAD"
      ? { allow: true }
      : { allow: false, reason: "method" };
  }
  if (!origins.has(url.origin)) return { allow: false, reason: "origin" };
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return { allow: false, reason: "method" };
  // Decode once so /api%2Fquestion cannot slip past the prefix test.
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    return { allow: false, reason: "path" };
  }
  // Collapse repeated slashes, so //auth//end/ is /auth/end/. A trailing slash needs no
  // stripping: the "/auth/end/" and "/api/" prefixes already match it.
  const normal = path.toLowerCase().replace(/\/{2,}/g, "/");
  if (FORBIDDEN_PATHS.includes(normal) || FORBIDDEN_PREFIXES.some((p) => normal.startsWith(p))) {
    return { allow: false, reason: "forbidden path" };
  }
  return { allow: true };
}

/**
 * Removes ONLY the `upgrade-insecure-requests` directive from a
 * Content-Security-Policy value, keeping every other directive, in order, untouched.
 * Handles it first, last, alone (the result is "") or absent (the value comes back
 * unchanged), in any letter case, and each policy of a comma-separated list.
 *
 * Why it exists: the app sends that directive. Chromium exempts 127.0.0.1, but
 * Playwright's WebKit does not, and rewrites every http://127.0.0.1:<port> sub-resource
 * to https, which the allowlist aborts: the page loads unstyled. The sweep applies this
 * to responses from its own loopback servers only, so the measured page is the styled one.
 */
export function stripUpgradeInsecureRequests(csp: string): string {
  return csp
    .split(",")
    .map((policy) =>
      policy
        .split(";")
        .filter((directive) => directive.trim().split(/\s+/, 1)[0]?.toLowerCase() !== "upgrade-insecure-requests")
        .join(";")
        .trim(),
    )
    .filter((policy) => policy !== "")
    .join(", ");
}

/**
 * The response headers to hand the browser: the same, except the CSP header loses
 * the upgrade directive (and is dropped if nothing else was in it). Every other header,
 * including a Content-Security-Policy-Report-Only, is unchanged. Keys keep their case.
 */
export function rewriteResponseHeaders(headers: Record<string, string>): { headers: Record<string, string>; changed: boolean } {
  const out: Record<string, string> = {};
  let changed = false;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "content-security-policy") {
      const stripped = stripUpgradeInsecureRequests(value);
      if (stripped !== value) changed = true;
      if (stripped !== "") out[key] = stripped;
      continue;
    }
    out[key] = value;
  }
  return { headers: out, changed };
}

export type HopClass = "allowed" | "https-upgrade-blocked" | "violation";

/**
 * Classifies a redirect hop seen by the browser. The one benign case is Chromium
 * applying the app's own upgrade-insecure-requests CSP / HSTS: a hop from an
 * allowlisted http origin to the SAME host and port over https. No TLS listener is
 * there, and decideRequest refuses that origin, so the route handler aborts it (and if
 * it never reached the handler, it cannot connect). Everything else that
 * decideRequest refuses stays a violation: another port, another host, http to http on
 * another origin, a downgrade, or a hop whose origin was not allowlisted.
 */
export function classifyRedirectHop(
  hop: { url: string; method: string; redirectedFrom: string | null },
  origins: ReadonlySet<string>,
): HopClass {
  if (decideRequest({ url: hop.url, method: hop.method }, origins).allow) return "allowed";
  if (hop.redirectedFrom === null) return "violation";
  let to: URL;
  let from: URL;
  try {
    to = new URL(hop.url);
    from = new URL(hop.redirectedFrom);
  } catch {
    return "violation";
  }
  if (to.protocol === "https:" && origins.has(from.origin) && from.host === to.host) {
    return "https-upgrade-blocked";
  }
  return "violation";
}

// ---------------------------------------------------------------------------
// The fixture static server
// ---------------------------------------------------------------------------

/** Host must be exactly 127.0.0.1:<port>. */
export function checkHost(hostHeader: string | undefined, port: number): boolean {
  if (typeof hostHeader !== "string") return false;
  const host = hostHeader.toLowerCase();
  return host === `127.0.0.1:${port}`;
}

type PathApi = Pick<typeof nodePath, "sep" | "resolve" | "relative" | "isAbsolute" | "join" | "extname">;

/** True when `candidate` is `root` itself or somewhere beneath it. */
export function isInside(root: string, candidate: string, pathApi: PathApi = nodePath): boolean {
  const relative = pathApi.relative(root, candidate);
  if (relative === "") return true;
  if (pathApi.isAbsolute(relative)) return false; // another drive on Windows
  return relative !== ".." && !relative.startsWith(`..${pathApi.sep}`) && !relative.startsWith("../");
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

export type FixtureDecision =
  | { status: 200; filePath: string; contentType: string }
  | { status: 400 | 403 | 404 | 405 | 415 | 421; reason: string };

export type FixtureDeps = {
  /** fs.promises.realpath; rejects when the path does not exist. */
  realpath: (p: string) => Promise<string>;
  /** True for a regular file (never a directory). */
  isFile: (p: string) => Promise<boolean>;
  /** Injected so tests can exercise win32 and posix rules on any host. */
  pathApi?: PathApi;
};

/**
 * Splits a raw request target into safe path segments, or says why not.
 * The query string and fragment are dropped. The path is decoded exactly once.
 */
export function safeSegments(rawUrl: string): { ok: true; segments: string[] } | { ok: false } {
  if (typeof rawUrl !== "string" || !rawUrl.startsWith("/")) return { ok: false };
  const pathOnly = rawUrl.split(/[?#]/, 1)[0];
  // A literal backslash or NUL in the raw target is never legitimate.
  if (pathOnly.includes("\\") || pathOnly.includes("\0")) return { ok: false };
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    return { ok: false };
  }
  // After decoding: no backslash (%5c), NUL, or a stray percent (double encoding).
  if (decoded.includes("\\") || decoded.includes("\0") || decoded.includes("%")) return { ok: false };
  const segments = decoded.split("/").filter((segment) => segment !== "");
  for (const segment of segments) {
    if (segment === "." || segment === "..") return { ok: false };
    // Drive letters ("C:") and NTFS alternate streams ("a.css::$DATA").
    if (segment.includes(":")) return { ok: false };
    // Control characters.
    if (/[\u0000-\u001f\u007f]/.test(segment)) return { ok: false };
  }
  return { ok: true, segments };
}

/**
 * The whole decision for one fixture-server request.
 *
 *   method        GET or HEAD only, else 405
 *   Host          127.0.0.1:<port>, else 421
 *   path          decoded once, no "..", no backslash, no drive letter, else 400
 *   mapping       /_next/static/* -> staticRoot, everything else -> fixturesRoot
 *   containment   realpath of the file must be inside the realpath of its root
 *                 (a symlink or junction pointing out is refused, 403)
 *   no listing    a directory is 404
 *   type          only a short allow-list of extensions is served, else 415
 */
export async function resolveFixtureRequest(
  request: { method: string | undefined; url: string | undefined; host: string | undefined },
  config: { port: number; fixturesRoot: string; staticRoot: string },
  deps: FixtureDeps,
): Promise<FixtureDecision> {
  const pathApi = deps.pathApi ?? nodePath;
  const method = (request.method ?? "").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return { status: 405, reason: "method" };
  if (!checkHost(request.host, config.port)) return { status: 421, reason: "host" };

  const parsed = safeSegments(request.url ?? "");
  if (!parsed.ok) return { status: 400, reason: "path" };

  let root = config.fixturesRoot;
  let segments = parsed.segments;
  if (segments[0] === "_next" && segments[1] === "static") {
    root = config.staticRoot;
    segments = segments.slice(2);
  }
  if (segments.length === 0) return { status: 404, reason: "no listing" };

  const contentType = CONTENT_TYPES[pathApi.extname(segments[segments.length - 1]).toLowerCase()];
  if (!contentType) return { status: 415, reason: "type" };

  let realRoot: string;
  let realFile: string;
  try {
    realRoot = await deps.realpath(root);
  } catch {
    return { status: 404, reason: "root missing" };
  }
  try {
    realFile = await deps.realpath(pathApi.join(realRoot, ...segments));
  } catch {
    return { status: 404, reason: "missing" };
  }
  if (!isInside(realRoot, realFile, pathApi)) return { status: 403, reason: "outside root" };
  if (!(await deps.isFile(realFile))) return { status: 404, reason: "not a file" };
  return { status: 200, filePath: realFile, contentType };
}

// ---------------------------------------------------------------------------
// Fixture bundles and labels
// ---------------------------------------------------------------------------

/** Substrings of a bundled input path that mean server code got into a fixture. */
const FORBIDDEN_INPUT_FRAGMENTS = [
  "lib/db/",
  "lib/auth/",
  "lib/gemini/",
  "node_modules/@neondatabase/",
  "node_modules/drizzle-orm/",
  "node_modules/next-auth/",
  "node_modules/@auth/",
  "node_modules/@google/genai/",
  // Never stubbed: a fixture that needs `server-only` is importing server code.
  "node_modules/server-only/",
  "next/dist/compiled/server-only/",
] as const;

/**
 * Given the input paths esbuild reports in its metafile, returns the ones that
 * pull in database, auth or Gemini code. Windows separators are normalised.
 * Anything under scripts/sweep-fixtures/stubs/ is the stand-in for such code
 * and is allowed.
 */
export function forbiddenBundleInputs(inputPaths: readonly string[]): string[] {
  return inputPaths.filter((raw) => {
    const normal = raw.replace(/\\/g, "/");
    if (normal.includes("scripts/sweep-fixtures/stubs/")) return false;
    if (/(^|\/)auth\.ts$/.test(normal) || /(^|\/)auth\.config\.ts$/.test(normal)) return true;
    return FORBIDDEN_INPUT_FRAGMENTS.some((fragment) => normal.includes(fragment));
  });
}

/** A run label usable as a file name: letters, digits, dot, dash, underscore; no leading dot. */
export function sanitizeLabel(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(raw) && !raw.includes("..") ? raw : null;
}
