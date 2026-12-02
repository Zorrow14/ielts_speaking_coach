/**
 * The responsive sweep's safety helpers (scripts/sweep/safety.ts), tested with
 * no browser, no server and no network. Every assertion here is one that a
 * plausible careless edit to the helper would break:
 *
 *   - drop the VERCEL_ENV refusal            -> "refuses when VERCEL_ENV is set"
 *   - stop deleting DATABASE_URL              -> "removes DATABASE_URL"
 *   - forget to blank GEMINI_API_KEY          -> "blanks every secret"
 *   - compare origins by prefix               -> the userinfo and look-alike tests
 *   - allow POST                              -> "aborts every non-GET request"
 *   - stop blocking /api/ paths               -> "aborts the write and spend routes"
 *   - skip the Host check                     -> "Host must be 127.0.0.1:<port>..."
 *   - skip realpath containment               -> the symlink-escape tests
 *   - decode twice or not at all              -> the %2e%2e and %252e tests
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  BLANKED_SECRETS,
  allowedOrigins,
  buildChildEnv,
  checkHost,
  classifyRedirectHop,
  decideRequest,
  forbiddenBundleInputs,
  isAllowedOrigin,
  isInside,
  leakedNames,
  resolveFixtureRequest,
  rewriteResponseHeaders,
  stripUpgradeInsecureRequests,
  safeSegments,
  sanitizeLabel,
  type FixtureDeps,
} from "../../scripts/sweep/safety";

// ---------------------------------------------------------------------------
// Child environment
// ---------------------------------------------------------------------------

describe("buildChildEnv", () => {
  const base = { PATH: "/bin", HOME: "/home/x", DATABASE_URL: "postgres://secret", FOO: "bar" };

  it("refuses when VERCEL_ENV is set, even to an empty string", () => {
    for (const value of ["production", "preview", ""]) {
      const result = buildChildEnv({ ...base, VERCEL_ENV: value }, { blankSecrets: true });
      assert.equal(result.ok, false, `VERCEL_ENV=${JSON.stringify(value)} must refuse`);
    }
  });

  it("refuses a differently-cased VERCEL_ENV (Windows names are case-insensitive)", () => {
    const result = buildChildEnv({ ...base, vercel_env: "production" }, { blankSecrets: false });
    assert.equal(result.ok, false);
  });

  it("does not leak the refused value into its message", () => {
    const result = buildChildEnv({ VERCEL_ENV: "super-secret-value" }, { blankSecrets: true });
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(!result.error.includes("super-secret-value"));
  });

  it("removes DATABASE_URL, in any case, when not blanking", () => {
    for (const key of ["DATABASE_URL", "database_url", "Database_Url"]) {
      const result = buildChildEnv({ ...base, DATABASE_URL: undefined, [key]: "postgres://x" }, { blankSecrets: false });
      assert.ok(result.ok);
      if (result.ok) {
        assert.equal(
          Object.keys(result.env).some((k) => k.toLowerCase() === "database_url"),
          false,
        );
      }
    }
  });

  it("blanks every secret to the empty string, replacing any real value", () => {
    const inherited: Record<string, string> = { ...base };
    for (const name of BLANKED_SECRETS) inherited[name] = `real-${name}`;
    const result = buildChildEnv(inherited, { blankSecrets: true });
    assert.ok(result.ok);
    if (result.ok) {
      for (const name of BLANKED_SECRETS) {
        assert.equal(result.env[name], "", `${name} must be the empty string`);
      }
      assert.ok(!Object.values(result.env).some((v) => v.startsWith("real-")));
    }
  });

  it("blanks a lower-cased twin rather than leaving it beside the blank one", () => {
    const result = buildChildEnv({ gemini_api_key: "real" }, { blankSecrets: true });
    assert.ok(result.ok);
    if (result.ok) {
      const twins = Object.keys(result.env).filter((k) => k.toLowerCase() === "gemini_api_key");
      assert.deepEqual(twins, ["GEMINI_API_KEY"]);
      assert.equal(result.env.GEMINI_API_KEY, "");
    }
  });

  it("keeps unrelated variables and does not modify its input", () => {
    const input = { ...base };
    const copy = { ...input };
    const result = buildChildEnv(input, { blankSecrets: true });
    assert.deepEqual(input, copy);
    assert.ok(result.ok);
    if (result.ok) {
      assert.equal(result.env.FOO, "bar");
      assert.equal(result.env.PATH, "/bin");
    }
  });

  it("turns telemetry off and forces a production NODE_ENV", () => {
    const result = buildChildEnv({ NODE_ENV: "development" }, { blankSecrets: true });
    assert.ok(result.ok);
    if (result.ok) {
      assert.equal(result.env.NEXT_TELEMETRY_DISABLED, "1");
      assert.equal(result.env.NODE_ENV, "production");
    }
  });

  it("skips undefined values (a Node env can hold them in a spread copy)", () => {
    const result = buildChildEnv({ A: undefined, B: "b" }, { blankSecrets: false });
    assert.ok(result.ok);
    if (result.ok) assert.equal("A" in result.env, false);
  });
});

describe("leakedNames", () => {
  it("is empty only when every secret reports false (empty)", () => {
    const clean = Object.fromEntries(BLANKED_SECRETS.map((n) => [n, false]));
    assert.deepEqual(leakedNames(clean), []);
  });

  it("names a secret that reports true", () => {
    const report = Object.fromEntries(BLANKED_SECRETS.map((n) => [n, false]));
    report.DATABASE_URL = true;
    assert.deepEqual(leakedNames(report), ["DATABASE_URL"]);
  });

  it("fails closed on a missing or malformed entry", () => {
    assert.equal(leakedNames({}).length, BLANKED_SECRETS.length);
    assert.ok(leakedNames({ DATABASE_URL: "false" }).includes("DATABASE_URL"));
  });
});

// ---------------------------------------------------------------------------
// Origins and requests
// ---------------------------------------------------------------------------

describe("origin allowlist", () => {
  const origins = allowedOrigins([4312]);

  it("holds exactly the 127.0.0.1 origin for each started port", () => {
    assert.deepEqual([...origins], ["http://127.0.0.1:4312"]);
    assert.equal(allowedOrigins([1, 2]).size, 2);
  });

  it("ignores impossible ports", () => {
    assert.equal(allowedOrigins([0, -1, 70000, 1.5, Number.NaN]).size, 0);
  });

  it("accepts the allowed origins with any path", () => {
    assert.ok(isAllowedOrigin("http://127.0.0.1:4312/login?x=1", origins));
    assert.ok(isAllowedOrigin("http://127.0.0.1:4312/_next/static/a.css", origins));
  });

  it("rejects another port, another scheme, other hosts and look-alikes", () => {
    for (const url of [
      "http://127.0.0.1:4313/",
      "https://127.0.0.1:4312/",
      "http://localhost:4312/",
      "http://localhost.evil.test:4312/",
      "http://127.0.0.1.evil.test:4312/",
      "http://[::1]:4312/",
      "http://0.0.0.0:4312/",
      "https://ieltsspeakingcoach.vercel.app/",
      "https://fonts.googleapis.com/css",
    ]) {
      assert.equal(isAllowedOrigin(url, origins), false, url);
    }
  });

  it("is not fooled by a userinfo trick or a malformed url", () => {
    assert.equal(isAllowedOrigin("http://127.0.0.1:4312@evil.test/", origins), false);
    assert.equal(isAllowedOrigin("not a url", origins), false);
    assert.equal(isAllowedOrigin("", origins), false);
  });
});

describe("decideRequest", () => {
  const origins = allowedOrigins([4312]);
  const base = "http://127.0.0.1:4312";

  it("allows a plain GET and HEAD of a page or an asset on the allowed origin", () => {
    assert.deepEqual(decideRequest({ url: `${base}/login`, method: "GET" }, origins), { allow: true });
    assert.deepEqual(decideRequest({ url: `${base}/_next/static/chunks/a.css`, method: "HEAD" }, origins), { allow: true });
  });

  it("aborts every non-GET request, whatever the path", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "post"]) {
      const decision = decideRequest({ url: `${base}/login`, method }, origins);
      assert.equal(decision.allow, false, method);
    }
  });

  // Redirect hops do NOT reach this function through Playwright's route handler (it
  // sees only the first URL of a chain); sweep.mts re-routes each hop with
  // maxRedirects: 0 and also checks the request event and the final URL.
  it("aborts a request to any other origin", () => {
    const decision = decideRequest({ url: "https://example.test/x", method: "GET" }, origins);
    assert.deepEqual(decision, { allow: false, reason: "origin" });
    assert.equal(decideRequest({ url: "http://127.0.0.1:9/x", method: "GET" }, origins).allow, false);
  });

  it("aborts the write and spend routes even for GET", () => {
    for (const path of [
      "/api/question",
      "/api/evaluate",
      "/api/model-answer",
      "/api/account/export",
      "/api/health",
      "/api/auth/session",
      "/auth/end",
      "/AUTH/END",
      "/api%2Fquestion",
      "/api/",
      "/api",
      "/api/question/",
      "/api//question",
      "//api/question",
      "/auth/end/",
      "//auth//end",
      "/auth/end/extra",
      "/Auth/End//",
    ]) {
      assert.equal(decideRequest({ url: `${base}${path}`, method: "GET" }, origins).allow, false, path);
    }
  });

  it("still allows a path that merely contains the words", () => {
    assert.ok(decideRequest({ url: `${base}/privacy#api`, method: "GET" }, origins).allow);
    assert.ok(decideRequest({ url: `${base}/apiary.css`, method: "GET" }, origins).allow);
  });

  it("allows network-free data and blob urls for GET only", () => {
    assert.ok(decideRequest({ url: "data:image/png;base64,AAAA", method: "GET" }, origins).allow);
    assert.equal(decideRequest({ url: "data:text/plain,hi", method: "POST" }, origins).allow, false);
  });

  it("aborts what it cannot parse", () => {
    assert.equal(decideRequest({ url: "::::", method: "GET" }, origins).allow, false);
  });
});

// ---------------------------------------------------------------------------
// Fixture server: Host and path containment
// ---------------------------------------------------------------------------

describe("checkHost", () => {
  it("Host must be exactly 127.0.0.1:<port>", () => {
    assert.ok(checkHost("127.0.0.1:4312", 4312));
  });

  it("rejects a rebinding name, a wrong port, no port and a missing header", () => {
    for (const host of [
      "localhost:4312",
      "LOCALHOST:4312",
      "evil.test:4312",
      "evil.test",
      "127.0.0.1",
      "127.0.0.1:4313",
      "127.0.0.1:4312.evil.test",
      "localhost.evil.test:4312",
      "[::1]:4312",
      "",
    ]) {
      assert.equal(checkHost(host, 4312), false, host);
    }
    assert.equal(checkHost(undefined, 4312), false);
  });
});

describe("safeSegments", () => {
  const bad = [
    "login",
    "/..",
    "/../etc/passwd",
    "/a/../../b",
    "/%2e%2e/secret.json",
    "/%2E%2E/secret.json",
    "/a/%2e%2e/%2e%2e/x.css",
    "/a\\b.css",
    "/a%5cb.css",
    "/..%5csecret.css",
    "/C:/Windows/win.ini",
    "/c%3A/x.css",
    "/a.css::$DATA",
    "/a%00.css",
    "/%252e%252e/x.css",
    "/bad%zz.css",
    "/a/./b.css",
  ];
  for (const url of bad) {
    it(`rejects ${JSON.stringify(url)}`, () => {
      assert.equal(safeSegments(url).ok, false);
    });
  }

  it("accepts ordinary paths and drops the query and fragment", () => {
    assert.deepEqual(safeSegments("/result-pron.html?x=1#y"), { ok: true, segments: ["result-pron.html"] });
    assert.deepEqual(safeSegments("/_next/static/chunks/a.css"), {
      ok: true,
      segments: ["_next", "static", "chunks", "a.css"],
    });
    assert.deepEqual(safeSegments("//a//b.css"), { ok: true, segments: ["a", "b.css"] });
  });

  it("does not let a query string hide a traversal", () => {
    // The traversal is in the path part, before the ?.
    assert.equal(safeSegments("/../x.css?ok=1").ok, false);
    // A traversal after the ? is just query text and is dropped.
    assert.equal(safeSegments("/x.css?../../etc").ok, true);
  });
});

describe("isInside", () => {
  it("accepts the root and its descendants on posix and win32", () => {
    assert.ok(isInside("/srv/a", "/srv/a", path.posix));
    assert.ok(isInside("/srv/a", "/srv/a/b/c.css", path.posix));
    assert.ok(isInside("C:\\srv\\a", "C:\\srv\\a\\b\\c.css", path.win32));
  });

  it("rejects siblings, parents and a shared prefix", () => {
    assert.equal(isInside("/srv/a", "/srv/ab/c.css", path.posix), false);
    assert.equal(isInside("/srv/a", "/srv/b.css", path.posix), false);
    assert.equal(isInside("/srv/a", "/srv", path.posix), false);
    assert.equal(isInside("C:\\srv\\a", "C:\\srv\\ab\\c.css", path.win32), false);
  });

  it("rejects another drive on win32", () => {
    assert.equal(isInside("C:\\srv\\a", "D:\\srv\\a\\x.css", path.win32), false);
  });

  it("is case-insensitive on win32 only", () => {
    assert.ok(isInside("C:\\Srv\\A", "c:\\srv\\a\\x.css", path.win32));
    assert.equal(isInside("/Srv/A", "/srv/a/x.css", path.posix), false);
  });
});

describe("resolveFixtureRequest", () => {
  const config = { port: 4312, fixturesRoot: "/work/.sweep/fixtures", staticRoot: "/work/.next/static" };
  const host = "127.0.0.1:4312";

  /** A fake file system: a map of path to the real path it resolves to. */
  function fakeDeps(files: Record<string, string>, dirs: string[] = []): FixtureDeps {
    const roots = new Map<string, string>([
      [config.fixturesRoot, config.fixturesRoot],
      [config.staticRoot, config.staticRoot],
    ]);
    return {
      pathApi: path.posix,
      realpath: async (p) => {
        const found = roots.get(p) ?? files[p] ?? (dirs.includes(p) ? p : undefined);
        if (found === undefined) throw new Error("ENOENT");
        return found;
      },
      isFile: async (p) => !dirs.includes(p),
    };
  }
  const files = {
    "/work/.sweep/fixtures/a.html": "/work/.sweep/fixtures/a.html",
    "/work/.next/static/chunks/x.css": "/work/.next/static/chunks/x.css",
    // A symlink inside the fixtures folder that points at a secret outside it.
    "/work/.sweep/fixtures/link.html": "/home/me/.env.local",
    // A symlink that stays inside its own root.
    "/work/.sweep/fixtures/alias.html": "/work/.sweep/fixtures/a.html",
  };

  const run = (req: { method?: string; url: string; host?: string }, deps = fakeDeps(files)) =>
    resolveFixtureRequest({ method: req.method ?? "GET", url: req.url, host: req.host ?? host }, config, deps);

  it("serves a fixture page and a built asset from their own roots", async () => {
    const page = await run({ url: "/a.html" });
    assert.equal(page.status, 200);
    if (page.status === 200) assert.equal(page.filePath, "/work/.sweep/fixtures/a.html");
    const css = await run({ url: "/_next/static/chunks/x.css" });
    assert.equal(css.status, 200);
    if (css.status === 200) {
      assert.equal(css.filePath, "/work/.next/static/chunks/x.css");
      assert.match(css.contentType, /^text\/css/);
    }
  });

  it("serves HEAD, and answers 405 to every other method", async () => {
    assert.equal((await run({ method: "HEAD", url: "/a.html" })).status, 200);
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS", "TRACE"]) {
      assert.equal((await run({ method, url: "/a.html" })).status, 405, method);
    }
  });

  it("answers 421 to a wrong or missing Host before touching the disk", async () => {
    let touched = false;
    const deps: FixtureDeps = {
      pathApi: path.posix,
      realpath: async (p) => {
        touched = true;
        return p;
      },
      isFile: async () => true,
    };
    assert.equal((await run({ url: "/a.html", host: "evil.test:4312" }, deps)).status, 421);
    assert.equal((await run({ url: "/a.html", host: "127.0.0.1:1" }, deps)).status, 421);
    assert.equal((await resolveFixtureRequest({ method: "GET", url: "/a.html", host: undefined }, config, deps)).status, 421);
    assert.equal(touched, false);
  });

  it("answers 400 to traversal in every encoding, and never reads the disk for it", async () => {
    let touched = false;
    const deps: FixtureDeps = {
      pathApi: path.posix,
      realpath: async (p) => {
        touched = true;
        return p;
      },
      isFile: async () => true,
    };
    for (const url of [
      "/../a.html",
      "/%2e%2e/a.html",
      "/%2E%2e/a.html",
      "/..%5ca.html",
      "/a\\..\\a.html",
      "/_next/static/../../../a.css",
      "/_next/static/%2e%2e/%2e%2e/a.css",
      "/C:/x.css",
      "/%252e%252e/a.html",
    ]) {
      assert.equal((await run({ url }, deps)).status, 400, url);
    }
    assert.equal(touched, false);
  });

  it("refuses a symlink that resolves outside its root (403)", async () => {
    const decision = await run({ url: "/link.html" });
    assert.equal(decision.status, 403);
  });

  it("allows a symlink that stays inside its root", async () => {
    const decision = await run({ url: "/alias.html" });
    assert.equal(decision.status, 200);
  });

  it("refuses an absolute-looking path rather than reading it", async () => {
    // "/etc/passwd.html" is joined under the root, never treated as absolute.
    const decision = await run({ url: "/etc/passwd.html" });
    assert.equal(decision.status, 404);
  });

  it("does not list directories", async () => {
    const deps = fakeDeps(files, ["/work/.sweep/fixtures/sub.html"]);
    assert.equal((await run({ url: "/sub.html" }, deps)).status, 404);
    assert.equal((await run({ url: "/" })).status, 404);
    assert.equal((await run({ url: "/_next/static/" })).status, 404);
  });

  it("serves only an allow-list of file types", async () => {
    assert.equal((await run({ url: "/a.env" })).status, 415);
    assert.equal((await run({ url: "/a" })).status, 415);
    assert.equal((await run({ url: "/a.ts" })).status, 415);
  });

  it("answers 404 for a missing file and a missing root", async () => {
    assert.equal((await run({ url: "/nope.html" })).status, 404);
    const noRoot: FixtureDeps = { pathApi: path.posix, realpath: async () => { throw new Error("ENOENT"); }, isFile: async () => true };
    assert.equal((await run({ url: "/a.html" }, noRoot)).status, 404);
  });

  it("maps /_next/static to the static root and nothing else to it", async () => {
    // The same file name under the fixtures root must not be reachable through /_next/static.
    const decision = await run({ url: "/_next/static/a.html" });
    assert.equal(decision.status, 404);
  });
});

describe("resolveFixtureRequest on the real file system", () => {
  it("serves a real file and refuses a real symlink that points outside", async (t) => {
    const base = mkdtempSync(path.join(tmpdir(), "sweep-safety-"));
    try {
      const fixtures = path.join(base, "fixtures");
      const statics = path.join(base, "static");
      const outside = path.join(base, "outside");
      mkdirSync(fixtures);
      mkdirSync(statics);
      mkdirSync(outside);
      writeFileSync(path.join(fixtures, "ok.html"), "<p>ok</p>");
      writeFileSync(path.join(outside, "secret.html"), "<p>secret</p>");
      let linked = true;
      try {
        symlinkSync(outside, path.join(fixtures, "escape"), "junction");
      } catch {
        linked = false;
      }
      const deps: FixtureDeps = {
        realpath: (p) => realpath(p),
        isFile: async (p) => (await stat(p)).isFile(),
      };
      const config = { port: 4312, fixturesRoot: fixtures, staticRoot: statics };
      const ok = await resolveFixtureRequest({ method: "GET", url: "/ok.html", host: "127.0.0.1:4312" }, config, deps);
      assert.equal(ok.status, 200);
      if (!linked) {
        t.skip("this account cannot create a symlink or junction here");
        return;
      }
      const escaped = await resolveFixtureRequest(
        { method: "GET", url: "/escape/secret.html", host: "127.0.0.1:4312" },
        config,
        deps,
      );
      assert.equal(escaped.status, 403);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Bundles and labels
// ---------------------------------------------------------------------------

describe("forbiddenBundleInputs", () => {
  it("flags database, auth and Gemini code, with either path separator", () => {
    const found = forbiddenBundleInputs([
      "components/ResultCard.tsx",
      "lib/db/progress.ts",
      "lib\\db\\vocab.ts",
      "lib/auth/session.ts",
      "auth.ts",
      "node_modules/@neondatabase/serverless/index.js",
      "node_modules/drizzle-orm/index.js",
      "lib/gemini/index.ts",
      "node_modules/server-only/index.js",
      "node_modules/next/dist/compiled/server-only/index.js",
    ]);
    assert.deepEqual(found, [
      "lib/db/progress.ts",
      "lib\\db\\vocab.ts",
      "lib/auth/session.ts",
      "auth.ts",
      "node_modules/@neondatabase/serverless/index.js",
      "node_modules/drizzle-orm/index.js",
      "lib/gemini/index.ts",
      "node_modules/server-only/index.js",
      "node_modules/next/dist/compiled/server-only/index.js",
    ]);
  });

  it("passes the pure helpers the components use, and the fixture stubs", () => {
    assert.deepEqual(
      forbiddenBundleInputs([
        "components/Nav.tsx",
        "lib/audio.ts",
        "lib/time.ts",
        "lib/error-reference.ts",
        "node_modules/chart.js/dist/chart.js",
        "scripts/sweep-fixtures/stubs/app-actions.ts",
        "scripts/sweep-fixtures/stubs/next-link.tsx",
      ]),
      [],
    );
  });
});

describe("sanitizeLabel", () => {
  it("accepts short plain labels", () => {
    for (const label of ["before", "after-g1", "g2.run_3", "A"]) assert.equal(sanitizeLabel(label), label);
  });

  it("rejects anything that could leave .sweep/ or be odd on disk", () => {
    for (const label of ["", "../x", "..", "a/b", "a\\b", ".hidden", "a b", "x".repeat(41), "a..b", "C:", "a\0b"]) {
      assert.equal(sanitizeLabel(label), null, JSON.stringify(label));
    }
    assert.equal(sanitizeLabel(undefined), null);
  });
});

describe("classifyRedirectHop", () => {
  const origins = allowedOrigins([4312]);
  const http = "http://127.0.0.1:4312/login";
  const hop = (url: string, redirectedFrom: string | null) =>
    classifyRedirectHop({ url, method: "GET", redirectedFrom }, origins);

  it("a hop that stays on the allowed origin is allowed", () => {
    assert.equal(hop("http://127.0.0.1:4312/login", "http://127.0.0.1:4312/"), "allowed");
  });

  it("the same host and port upgraded to https is the benign, blocked case", () => {
    assert.equal(hop("https://127.0.0.1:4312/login", http), "https-upgrade-blocked");
  });

  it("an upgrade on a different port is a violation", () => {
    assert.equal(hop("https://127.0.0.1:4313/login", http), "violation");
  });

  it("an upgrade to a different host is a violation", () => {
    assert.equal(hop("https://example.test:4312/login", http), "violation");
    assert.equal(hop("https://localhost:4312/login", http), "violation");
  });

  it("http to http on another origin is a violation", () => {
    assert.equal(hop("http://127.0.0.1:4313/login", http), "violation");
    assert.equal(hop("http://example.test/login", http), "violation");
  });

  it("a downgrade from https is a violation", () => {
    assert.equal(hop("http://example.test/x", "https://127.0.0.1:4312/login"), "violation");
  });

  it("an upgrade whose origin was not on the allowlist is a violation", () => {
    assert.equal(hop("https://127.0.0.1:4312/login", "http://127.0.0.1:9/login"), "violation");
    assert.equal(hop("https://127.0.0.1:4312/login", null), "violation");
  });

  it("a userinfo trick does not make an upgrade benign", () => {
    assert.equal(hop("https://127.0.0.1:4312@evil.test/login", http), "violation");
  });

  it("a refused path stays a violation even on the allowed origin", () => {
    assert.equal(hop("http://127.0.0.1:4312/api/question", http), "violation");
  });
});

describe("stripUpgradeInsecureRequests", () => {
  const strip = stripUpgradeInsecureRequests;

  it("removes the directive when it is first, last, in the middle or alone", () => {
    assert.equal(strip("upgrade-insecure-requests; default-src 'self'; img-src 'self' data:"), "default-src 'self'; img-src 'self' data:");
    assert.equal(strip("default-src 'self'; img-src 'self' data:; upgrade-insecure-requests"), "default-src 'self'; img-src 'self' data:");
    assert.equal(strip("default-src 'self'; upgrade-insecure-requests; img-src 'self'"), "default-src 'self'; img-src 'self'");
    assert.equal(strip("upgrade-insecure-requests"), "");
    assert.equal(strip("upgrade-insecure-requests;"), "");
  });

  it("leaves a policy without it exactly as it was", () => {
    const csp = "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
    assert.equal(strip(csp), csp);
    assert.equal(strip(""), "");
  });

  it("is case-insensitive about the directive name", () => {
    assert.equal(strip("Upgrade-Insecure-Requests; default-src 'self'"), "default-src 'self'");
    assert.equal(strip("default-src 'self'; UPGRADE-INSECURE-REQUESTS"), "default-src 'self'");
  });

  it("keeps the other directives in order", () => {
    assert.equal(strip("a 1; b 2; upgrade-insecure-requests; c 3; d 4"), "a 1; b 2; c 3; d 4");
  });

  it("does not touch a directive that merely contains the words", () => {
    const csp = "default-src 'self'; report-uri /upgrade-insecure-requests";
    assert.equal(strip(csp), csp);
    assert.equal(strip("x-upgrade-insecure-requests foo; default-src 'self'"), "x-upgrade-insecure-requests foo; default-src 'self'");
  });

  it("handles each policy of a comma list and drops one that becomes empty", () => {
    assert.equal(strip("default-src 'self'; upgrade-insecure-requests, upgrade-insecure-requests"), "default-src 'self'");
  });
});

describe("rewriteResponseHeaders", () => {
  it("changes only the Content-Security-Policy header, whatever its case, and reports the change", () => {
    const input = {
      "Content-Type": "text/html",
      "content-security-policy": "default-src 'self'; upgrade-insecure-requests",
      "content-security-policy-report-only": "upgrade-insecure-requests",
      "x-frame-options": "DENY",
    };
    const { headers, changed } = rewriteResponseHeaders(input);
    assert.equal(changed, true);
    assert.deepEqual(headers, {
      "Content-Type": "text/html",
      "content-security-policy": "default-src 'self'",
      "content-security-policy-report-only": "upgrade-insecure-requests",
      "x-frame-options": "DENY",
    });
    assert.equal(input["content-security-policy"], "default-src 'self'; upgrade-insecure-requests", "the input is not modified");
  });

  it("drops the header when the directive was all it held, and reports no change when absent", () => {
    assert.deepEqual(rewriteResponseHeaders({ "Content-Security-Policy": "upgrade-insecure-requests" }), { headers: {}, changed: true });
    const plain = { "content-type": "text/css", "content-security-policy": "default-src 'self'" };
    assert.deepEqual(rewriteResponseHeaders(plain), { headers: plain, changed: false });
    assert.deepEqual(rewriteResponseHeaders({ "content-type": "text/css" }), { headers: { "content-type": "text/css" }, changed: false });
  });
});
