/**
 * `npm run sweep` - the responsive measurement sweep (RESPONSIVE_PLAN.md
 * sections A, D-i, D-ii and D-v). Not part of `npm run test` and not part of the
 * gate: it needs browsers, which are installed once with
 * `npx playwright install chromium webkit firefox` and never committed.
 *
 *   npm run sweep -- --label before
 *   npm run sweep -- --label after-g1 --cells 320x800,390x800,844x390 --targets /login,home
 *   npm run sweep -- --only fixtures --browsers chromium,webkit,firefox
 *   npm run sweep -- --label big-font --large-font 20,24 --browsers chromium,firefox
 *
 * Options
 *   --label <name>          run name; results go to .sweep/results/<name>.json
 *   --only public|fixtures  measure only the 7 public routes, or only the fixtures
 *   --browsers a,b          chromium (default), webkit, firefox
 *   --cells spec            groups matrix|heights|landscape|dock|zoom|all, cell ids,
 *                           or literal WIDTHxHEIGHT. Default: everything. WebKit and
 *                           Firefox default to the plan's subset (320, 390, 768, 1280
 *                           and 844x390) unless --cells is given.
 *   --themes light,dark     default both
 *   --targets a,b           restrict to routes (/login or login) or fixture names (home).
 *                           In Git Bash a leading / becomes C:/Program Files/Git/...; that
 *                           is refused with a message. Write `login` or set MSYS_NO_PATHCONV=1.
 *   --criteria A1,A2        restrict the criteria measured
 *   --large-font 20,24      A7 only: run just the large default font variants, on a
 *                           fixed subset of cells (see LARGE_FONT_CELLS). Firefox uses
 *                           firefoxUserPrefs; Chromium uses a temporary profile that is
 *                           deleted afterwards. A browser that cannot set it is
 *                           recorded as "unsupported", never as a pass.
 *   --screenshots           PNG per page into .sweep/screenshots/<label>/ (public
 *                           routes and fixtures only)
 *   --allow-stale-build     measure even if sources are newer than .next
 *
 * Exit codes: 0 every check passed, 1 a check failed or a page errored, 2 refused or
 * bad usage (unsafe environment, no build, no fixtures, bad option).
 *
 * ---------------------------------------------------------------------------
 * SAFETY (RESPONSIVE_PLAN.md D-v). The implementation of every rule is in
 * scripts/sweep/safety.ts and is unit tested (tests/unit/sweep-safety.test.ts).
 *
 *  1. Database and environment. The public sweep starts its OWN `next start` and
 *     never reuses a server. The child environment is a copy of this one with
 *     DATABASE_URL and VERCEL_ENV removed, and DATABASE_URL, GEMINI_API_KEY,
 *     GMAIL_USER and GMAIL_APP_PASSWORD set to the EMPTY STRING. The run refuses
 *     (exit 2) if VERCEL_ENV is set here.
 *
 *     Does an empty string beat .env.local? Checked against @next/env 16.4.6, the
 *     package `next start` uses (node_modules/@next/env/dist/index.js): processEnv()
 *     only takes a value from a .env file when the name is `undefined` in the
 *     initial environment, and `replaceProcessEnv` removes empty variables but then
 *     re-adds every initial entry, so "" survives. Run against a throwaway
 *     .env.local with fake values on Node 24 / Windows: an empty variable stayed "",
 *     a non-empty one stayed as set, an unset one was filled from the file. So
 *     empty strings DO override .env.local. This is also verified on every run:
 *     before the server starts, a throwaway child process loads the env through
 *     Next's own loader and reports only whether each name is non-empty (never a
 *     value); anything non-empty aborts the run (exit 2).
 *
 *     The origin allowlist controls URLs, NOT the database. The database is kept
 *     safe by the environment handling above, nothing else.
 *  2. No writes. Every browser context routes requests through decideRequest():
 *     anything off the 127.0.0.1 origin of the ports THIS run started is aborted, as
 *     is every non-GET/HEAD request, everything under /api (which covers /api/question,
 *     /api/evaluate, /api/model-answer and /api/account/export) and /auth/end.
 *     REDIRECTS: Playwright calls a route handler only for the first URL of a redirect
 *     chain, so the handler alone does not filter hops. Allowed requests are therefore
 *     fetched with maxRedirects: 0 and fulfilled, so the browser itself follows each
 *     Location and every hop comes back through the handler. As a second and third
 *     line, a context "request" listener counts any disallowed redirect hop (and any
 *     disallowed request that actually finished), and every navigation's final URL is
 *     checked against the allowlist. Any such violation fails the run (exit 1). That
 *     the browser really re-requests a fulfilled 3xx Location is expected, not yet
 *     observed: if it does not, pages fail loudly rather than escape.
 *     WebSockets are closed on connect.
 *     TEST-ONLY RESPONSE CHANGE: the app's CSP has `upgrade-insecure-requests`. Chromium
 *     exempts 127.0.0.1 but Playwright's WebKit does not, and it would rewrite CSS, JS
 *     and fonts to https://127.0.0.1:<port>, which the allowlist aborts (an unstyled page,
 *     every number invalid). So on responses from our own loopback servers ONLY that one
 *     directive is removed from the Content-Security-Policy header; every other directive
 *     and header is unchanged (rewriteResponseHeaders in scripts/sweep/safety.ts). Anything
 *     that still upgrades is classified https-upgrade-blocked and listed as info. Routes come from a fixed list; links are
 *     never followed. Real routes get no clicks and no form submits; clicks
 *     (trial clicks at zoom cells, and the one "show the table" click) happen on
 *     fixture pages only.
 *  3. Network binding. `next start -H 127.0.0.1`; the fixture static server listens
 *     on 127.0.0.1 only, answers GET/HEAD only, checks Host, resolves with realpath
 *     and refuses anything outside .sweep/fixtures and .next/static.
 *  4. Output. Numbers and selectors only (tag + class names, never text). Child
 *     server output goes to .sweep/logs/, not the terminal. No tracing, video, HAR
 *     or console forwarding. Screenshots only with --screenshots.
 *  5. Browsers. A fresh browser.newContext() per cell. Never channel "chrome", never
 *     a real profile; the only persistent profile is the mkdtemp one for --large-font
 *     in Chromium, deleted afterwards. Service workers are blocked and downloads
 *     refused.
 *
 * Signed-in pages are NOT swept: the storage-state mode (D-iii) is not built.
 * ---------------------------------------------------------------------------
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer as createHttpServer, type Server } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, BrowserType, Page } from "playwright";
import { measureCharts, measurePage, type Check, type MeasureOptions, type PageReport } from "./sweep/measure.mts";
import {
  DOCK_SIZES,
  LARGE_FONT_CELLS,
  PUBLIC_ROUTES,
  THEMES,
  allCells,
  parseBrowsers,
  parseCells,
  normaliseTarget,
  parseLargeFonts,
  subsetCells,
  type BrowserName,
  type Cell,
  type Theme,
} from "./sweep/matrix.ts";
import {
  allowedOrigins,
  buildChildEnv,
  decideRequest,
  isAllowedOrigin,
  classifyRedirectHop,
  leakedNames,
  resolveFixtureRequest,
  rewriteResponseHeaders,
  sanitizeLabel,
} from "./sweep/safety.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sweepDir = path.join(root, ".sweep");
const fixturesDir = path.join(sweepDir, "fixtures");
const nextStaticDir = path.join(root, ".next", "static");

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function die(message: string, code = 2): never {
  console.error(`\n  sweep: ${message}\n`);
  process.exit(code);
}

/** Every file this script writes goes through here: nothing lands outside .sweep/. */
function insideSweep(target: string): string {
  const relative = path.relative(sweepDir, path.resolve(target));
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    die(`refusing to write outside .sweep/: ${relative}`);
  }
  return target;
}

const cleanups: Array<() => void> = [];
let cleaned = false;
function runCleanups(): void {
  if (cleaned) return;
  cleaned = true;
  for (const fn of cleanups.reverse()) {
    try {
      fn();
    } catch {
      // Best effort: we are exiting.
    }
  }
}
process.on("exit", runCleanups);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    runCleanups();
    process.exit(130);
  });
}
process.on("uncaughtException", (error) => {
  runCleanups();
  console.error(`\n  sweep: unexpected ${error.name}\n`);
  process.exit(1);
});

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    child.kill("SIGTERM");
  }
}

function newestMtime(dir: string, extensions: string[], skip: string[]): number {
  let newest = 0;
  if (!existsSync(dir)) return newest;
  for (const entry of readdirSync(dir)) {
    if (skip.includes(entry)) continue;
    const full = path.join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) newest = Math.max(newest, newestMtime(full, extensions, skip));
    else if (extensions.some((ext) => entry.endsWith(ext))) newest = Math.max(newest, info.mtimeMs);
  }
  return newest;
}

/** Removes the throwaway Chromium profile; on failure names only the folder. */
function removeProfile(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    console.error(`  sweep: could not delete the temporary profile folder ${path.basename(dir)}; delete it by hand.`);
  }
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function waitForPort(port: number, child: ChildProcess, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      if (child.exitCode !== null) return resolve(false);
      const socket = net.connect({ port, host: "127.0.0.1" });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) resolve(false);
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

type Options = {
  label: string;
  only: "public" | "fixtures" | "both";
  browsers: BrowserName[];
  cells: Cell[];
  cellsExplicit: boolean;
  themes: Theme[];
  targets: string[] | null;
  criteria: Set<string> | null;
  largeFonts: number[];
  screenshots: boolean;
  allowStale: boolean;
};

function parseArgs(argv: string[]): Options {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const valued = new Set(["label", "only", "browsers", "cells", "themes", "targets", "criteria", "large-font"]);
  const boolean = new Set(["screenshots", "allow-stale-build", "help"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) die(`unexpected argument ${arg} (see the header of scripts/sweep.mts)`);
    const name = arg.slice(2);
    if (boolean.has(name)) {
      flags.add(name);
    } else if (valued.has(name)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) die(`--${name} needs a value`);
      values.set(name, value);
      i += 1;
    } else {
      die(`unknown option --${name}`);
    }
  }
  if (flags.has("help")) {
    console.log("usage: npm run sweep -- [--label x] [--only public|fixtures] [--browsers a,b] [--cells spec] [--themes light,dark] [--targets a,b (write login, not /login, in Git Bash; or MSYS_NO_PATHCONV=1)] [--criteria A1,A2] [--large-font 20,24] [--screenshots] [--allow-stale-build]");
    console.log("see the header of scripts/sweep.mts for what each does.");
    process.exit(0);
  }

  const label = sanitizeLabel(values.get("label") ?? "run");
  if (!label) die("--label must be 1 to 40 letters, digits, dots, dashes or underscores, and not start with a dot");

  const onlyRaw = values.get("only");
  if (onlyRaw !== undefined && onlyRaw !== "public" && onlyRaw !== "fixtures") die("--only must be public or fixtures");

  const browsers = parseBrowsers(values.get("browsers"));
  if (!browsers.ok) die(browsers.error);
  const largeFonts = parseLargeFonts(values.get("large-font"));
  if (!largeFonts.ok) die(largeFonts.error);

  const cellsSpec = values.get("cells");
  const parsedCells = parseCells(cellsSpec);
  if (!parsedCells.ok) die(parsedCells.error);

  let themes: Theme[] = [...THEMES];
  if (values.has("themes")) {
    themes = [];
    for (const raw of (values.get("themes") ?? "").split(",")) {
      const name = raw.trim();
      if (name !== "light" && name !== "dark") die(`unknown theme: ${name}`);
      if (!themes.includes(name)) themes.push(name);
    }
  }

  return {
    label,
    only: onlyRaw === undefined ? "both" : onlyRaw,
    browsers: browsers.browsers,
    cells: parsedCells.cells,
    cellsExplicit: cellsSpec !== undefined && cellsSpec.trim() !== "",
    themes,
    targets: values.has("targets")
      ? (values.get("targets") ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((raw) => {
            const result = normaliseTarget(raw);
            if (!result.ok) die(result.error);
            return result.name;
          })
      : null,
    criteria: values.has("criteria") ? new Set((values.get("criteria") ?? "").split(",").map((s) => s.trim()).filter(Boolean)) : null,
    largeFonts: largeFonts.sizes,
    screenshots: flags.has("screenshots"),
    allowStale: flags.has("allow-stale-build"),
  };
}

const options = parseArgs(process.argv.slice(2));

// ---------------------------------------------------------------------------
// Safety gate 1: environment
// ---------------------------------------------------------------------------

const childEnvResult = buildChildEnv(process.env, { blankSecrets: true });
if (!childEnvResult.ok) die(childEnvResult.error);
// Next's types make NODE_ENV required on ProcessEnv; buildChildEnv always sets it.
const childEnv = childEnvResult.env as unknown as NodeJS.ProcessEnv;

const wantPublic = options.only !== "fixtures";
const wantFixtures = options.only !== "public";

// ---------------------------------------------------------------------------
// Prerequisites: a current build, and fixtures built against it
// ---------------------------------------------------------------------------

const buildIdFile = path.join(root, ".next", "BUILD_ID");
if (!existsSync(buildIdFile)) die("no production build in .next. Run `npm run build` first.");
const buildId = readFileSync(buildIdFile, "utf8").trim();
const buildTime = statSync(buildIdFile).mtimeMs;
const sourceTime = Math.max(
  newestMtime(path.join(root, "app"), [".css", ".tsx", ".ts"], []),
  newestMtime(path.join(root, "components"), [".tsx", ".ts"], []),
  newestMtime(path.join(root, "lib"), [".ts"], []),
);
if (sourceTime > buildTime + 1000 && !options.allowStale) {
  die("sources are newer than the build in .next, so the CSS measured would be stale.\n  Run `npm run build` (and `npm run sweep:fixtures` for fixtures), or pass --allow-stale-build.");
}

type FixtureEntry = {
  name: string;
  title: string;
  file: string;
  hydrate: string | null;
  openSheet: boolean;
  dock: boolean;
  clicks: string[];
  waitFor: string | null;
  mainControl: string | null;
};
let fixtures: FixtureEntry[] = [];
let copyDrift: string[] = [];
if (wantFixtures) {
  const manifestPath = path.join(fixturesDir, "fixtures.json");
  if (!existsSync(manifestPath)) die("no fixtures. Run `npm run sweep:fixtures` first.");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    buildId: string | null;
    copyDrift: string[];
    fixtures: FixtureEntry[];
  };
  if (manifest.buildId !== buildId) die("the fixtures were built against a different `next build`. Run `npm run sweep:fixtures` again.");
  fixtures = manifest.fixtures;
  copyDrift = manifest.copyDrift;
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

type Target = { kind: "route" | "fixture"; name: string; path: string; fixture?: FixtureEntry };
const targets: Target[] = [];
if (wantPublic) for (const route of PUBLIC_ROUTES) targets.push({ kind: "route", name: route, path: route });
if (wantFixtures) {
  for (const fixture of fixtures) targets.push({ kind: "fixture", name: fixture.name, path: `/${fixture.file}`, fixture });
}
const selectedTargets = options.targets ? targets.filter((t) => options.targets?.includes(t.name)) : targets;
if (options.targets) {
  for (const name of options.targets) {
    if (!targets.some((t) => t.name === name)) die(`unknown target: ${name}`);
  }
}
if (selectedTargets.length === 0) die("no targets selected");

// ---------------------------------------------------------------------------
// Servers
// ---------------------------------------------------------------------------

const ports: number[] = [];
let nextPort = 0;
let fixturePort = 0;

async function startNext(): Promise<void> {
  // Does Next's own env loading leave any secret non-empty? Report booleans only.
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `const { loadEnvConfig } = require("@next/env");
       loadEnvConfig(process.cwd(), false);
       const names = ["DATABASE_URL","GEMINI_API_KEY","GMAIL_USER","GMAIL_APP_PASSWORD"];
       console.log(JSON.stringify(Object.fromEntries(names.map((n) => [n, (process.env[n] || "") !== ""]))));`,
    ],
    { cwd: root, env: childEnv, encoding: "utf8", windowsHide: true },
  );
  let report: Record<string, unknown> = {};
  try {
    report = JSON.parse(probe.stdout.trim().split("\n").pop() ?? "{}") as Record<string, unknown>;
  } catch {
    die("could not verify the child environment; refusing to start a server.");
  }
  const leaked = leakedNames(report);
  if (leaked.length > 0) die(`Next's env loading would give the server a value for: ${leaked.join(", ")}. Refusing to start.`);

  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  if (!existsSync(nextBin)) die("node_modules/next is missing. Run npm install.");
  nextPort = await findFreePort();
  mkdirSync(insideSweep(path.join(sweepDir, "logs")), { recursive: true });
  const logPath = insideSweep(path.join(sweepDir, "logs", `server-${options.label}.log`));
  const logFd = openSync(logPath, "w");
  const child = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(nextPort)], {
    cwd: root,
    env: childEnv,
    stdio: ["ignore", logFd, logFd],
    windowsHide: true,
  });
  cleanups.push(() => {
    killTree(child);
    try {
      closeSync(logFd);
    } catch {
      // Already closed.
    }
  });
  const logName = path.relative(root, logPath);
  const answered = await waitForPort(nextPort, child, 90_000);
  if (!answered) die(`the Next server did not start. See ${logName}.`);
  // The port answering is not enough: another process could own it while OUR child
  // died with EADDRINUSE. Our child must still be alive after a pause, and its own
  // ready line must be in the log.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const deadline = Date.now() + 60_000;
  for (;;) {
    const log = readFileSync(logPath, "utf8");
    if (child.exitCode !== null || /EADDRINUSE/.test(log)) {
      die(`our Next server did not take the port (it exited or reported it in use). See ${logName}.`);
    }
    if (/\bReady\b/.test(log)) break;
    if (Date.now() > deadline) die(`the Next server never reported ready. See ${logName}.`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (child.exitCode !== null) die(`our Next server exited. See ${logName}.`);
  ports.push(nextPort);
}

async function startFixtureServer(): Promise<void> {
  const server: Server = createHttpServer((req, res) => {
    void (async () => {
      try {
        const decision = await resolveFixtureRequest(
          { method: req.method, url: req.url, host: req.headers.host },
          { port: fixturePort, fixturesRoot: fixturesDir, staticRoot: nextStaticDir },
          { realpath: (p) => realpath(p), isFile: async (p) => (await stat(p)).isFile() },
        );
        if (decision.status !== 200) {
          res.writeHead(decision.status, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" });
          res.end(String(decision.status));
          return;
        }
        res.writeHead(200, {
          "content-type": decision.contentType,
          "x-content-type-options": "nosniff",
          "cache-control": "no-store",
        });
        if (req.method === "HEAD") res.end();
        else createReadStream(decision.filePath).on("error", () => res.destroy()).pipe(res);
      } catch {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("500");
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  fixturePort = typeof address === "object" && address ? address.port : 0;
  if (!fixturePort) die("could not start the fixture server");
  ports.push(fixturePort);
  cleanups.push(() => server.close());
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

type Row = {
  target: string;
  kind: string;
  cell: string;
  theme: string;
  browser: string;
  variant: string;
  criterion: string;
  status: "pass" | "fail" | "n/a" | "unsupported";
  failures: Check["failures"];
  note?: string;
};
type InfoRow = { target: string; cell: string; theme: string; browser: string; variant: string; info: PageReport["info"] };
type ErrorRow = { target: string; cell: string; theme: string; browser: string; variant: string; error: string };

const rows: Row[] = [];
const infos: InfoRow[] = [];
const errors: ErrorRow[] = [];
const blockedByReason: Record<string, number> = {};
const blockedHosts = new Set<string>();
const browserVersions: Record<string, string> = {};

function record(base: Omit<Row, "criterion" | "status" | "failures">, criterion: string, check: Check | "unsupported", note?: string): void {
  if (check === "unsupported") {
    rows.push({ ...base, criterion, status: "unsupported", failures: [], note });
    return;
  }
  rows.push({
    ...base,
    criterion,
    status: !check.applicable ? "n/a" : check.pass ? "pass" : "fail",
    failures: check.failures,
    note: check.note ?? note,
  });
}

function shortError(error: unknown): string {
  const name = error instanceof Error ? error.name : "Error";
  const first = error instanceof Error ? (error.message.split("\n")[0] ?? "") : "";
  return `${name}: ${first}`.slice(0, 160);
}

// ---------------------------------------------------------------------------
// Browser plumbing
// ---------------------------------------------------------------------------

type Variant = { name: string; fontPx: number | null };

async function loadBrowserTypes(): Promise<Record<BrowserName, BrowserType>> {
  const playwright = await import("playwright");
  return { chromium: playwright.chromium, webkit: playwright.webkit, firefox: playwright.firefox };
}

let cspRewrites = 0;
type Violation = { kind: string; where: string };
const violations: Violation[] = [];
/** Recorded and printed, never failing the run. */
const infoEvents: Violation[] = [];

/** Pathname only: never a query string, which can hold values. */
function pathOf(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return `${url.host}${url.pathname}`;
  } catch {
    return "(unparseable)";
  }
}

async function installRoutes(context: BrowserContext, origins: ReadonlySet<string>): Promise<void> {
  await context.route("**/*", async (route) => {
    const request = route.request();
    const decision = decideRequest({ url: request.url(), method: request.method() }, origins);
    if (!decision.allow) {
      blockedByReason[decision.reason] = (blockedByReason[decision.reason] ?? 0) + 1;
      try {
        blockedHosts.add(new URL(request.url()).hostname);
      } catch {
        // Unparseable: counted above.
      }
      await route.abort("blockedbyclient").catch(() => undefined);
      return;
    }
    try {
      // No redirect is followed here: the 3xx goes back to the browser, which
      // re-requests the Location, and that request comes through this handler too.
      const response = await route.fetch({ maxRedirects: 0 });
      // Test-only: drop upgrade-insecure-requests from the app's CSP on responses from
      // our own loopback servers (see stripUpgradeInsecureRequests). Nothing else changes.
      const rewritten = rewriteResponseHeaders(response.headers());
      if (rewritten.changed) {
        cspRewrites += 1;
        await route.fulfill({ response, headers: rewritten.headers });
      } else {
        await route.fulfill({ response });
      }
    } catch {
      await route.abort("failed").catch(() => undefined);
    }
  });
  // Playwright does not call the handler above for redirect hops it follows itself, so
  // watch every request too. A disallowed hop, or a disallowed request that finished,
  // is a violation and fails the run.
  context.on("request", (request) => {
    const from = request.redirectedFrom();
    if (from === null) return;
    const kind = classifyRedirectHop({ url: request.url(), method: request.method(), redirectedFrom: from.url() }, origins);
    if (kind === "violation") violations.push({ kind: "redirect-hop", where: pathOf(request.url()) });
    // The https upgrade is Chromium obeying the app's own CSP/HSTS. decideRequest
    // refuses that origin, so the route handler aborts it; it cannot reach a server.
    else if (kind === "https-upgrade-blocked") infoEvents.push({ kind: "https-upgrade-blocked", where: pathOf(request.url()) });
  });
  context.on("requestfinished", (request) => {
    if (!decideRequest({ url: request.url(), method: request.method() }, origins).allow) {
      violations.push({ kind: "finished-disallowed", where: pathOf(request.url()) });
    }
  });
  await context.routeWebSocket(/.*/, (ws) => {
    void ws.close().catch(() => undefined);
  });
}

/** goto, then require the page to have ended on an allowlisted origin. */
async function gotoChecked(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "load" });
  if (!isAllowedOrigin(page.url(), allowedOrigins(ports))) {
    violations.push({ kind: "final-url", where: pathOf(page.url()) });
  }
}

function contextOptions(cell: Cell, theme: Theme) {
  return {
    viewport: { width: cell.width, height: cell.height },
    deviceScaleFactor: cell.zoom ? cell.zoom / 100 : 1,
    colorScheme: theme,
    serviceWorkers: "block" as const,
    acceptDownloads: false,
    locale: "en-GB",
  };
}

function originFor(target: Target): string {
  return `http://127.0.0.1:${target.kind === "fixture" ? fixturePort : nextPort}`;
}

function wantedCriteria(cell: Cell, variant: Variant): string[] {
  let list: string[];
  if (variant.fontPx !== null) {
    list = ["A1", "A1b", "A2", "A3", "A4a", "A4b", "A4c", "A8", "A9", "A10", "X-skip-link"];
  } else if (cell.group === "zoom") {
    list = ["A1", "A1b", "A2", "A4a", "A4b", "A4c", "A8", "X-skip-link"];
  } else {
    list = ["A1", "A1b", "A2", "A3", "A4a", "A4b", "A4c", "A8", "A9", "A10", "X-button-height", "X-field-height", "X-sheet-fit", "X-skip-link"];
  }
  return options.criteria ? list.filter((c) => options.criteria?.has(c)) : list;
}

async function measureTarget(
  context: BrowserContext,
  target: Target,
  cell: Cell,
  theme: Theme,
  browserName: BrowserName,
  variant: Variant,
): Promise<void> {
  const base = { target: target.name, kind: target.kind, cell: cell.id, theme, browser: browserName, variant: variant.name };
  const page: Page = await context.newPage();
  page.setDefaultTimeout(15_000);
  try {
    await gotoChecked(page, originFor(target) + target.path);

    // A1 "after load": measured before the network settles.
    const early = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);

    const fixture = target.fixture;
    if (fixture?.waitFor) await page.waitForSelector(fixture.waitFor, { timeout: 8_000 });
    if (fixture?.hydrate === "progress") {
      await page.waitForFunction(
        () => {
          const canvases = document.querySelectorAll<HTMLCanvasElement>(".chart canvas");
          return canvases.length >= 3 && Array.from(canvases).every((c) => c.width > 0 && c.clientWidth > 0);
        },
        undefined,
        { timeout: 8_000 },
      );
    }
    for (const selector of fixture?.clicks ?? []) {
      await page.click(selector, { timeout: 5_000 });
    }
    // Two frames so the theme attribute and any chart redraw have settled.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

    const dockStrict = DOCK_SIZES.some(([w, h]) => w === cell.width && h === cell.height);
    const measureOptions: MeasureOptions = {
      want: wantedCriteria(cell, variant),
      dockStrict,
      hasDock: !!fixture?.dock,
    };
    const report: PageReport = await page.evaluate(measurePage, measureOptions);

    if (report.checks.A1 && early.scrollWidth > early.clientWidth) {
      report.checks.A1.pass = false;
      report.checks.A1.failures.unshift({
        selector: "html",
        index: 0,
        numbers: { phase: "load", scrollWidth: early.scrollWidth, clientWidth: early.clientWidth },
      });
    }
    for (const [criterion, check] of Object.entries(report.checks)) record(base, criterion, check);
    infos.push({ ...base, info: report.info });

    // Variant verification: did the browser really use the requested default size?
    if (variant.fontPx !== null && report.info.defaultFontPx !== variant.fontPx) {
      record(base, "A7", "unsupported", `default font measured ${String(report.info.defaultFontPx)}px, wanted ${variant.fontPx}px`);
    }

    // A6 "function": a trial click on the fixture's main control (nothing is clicked).
    if (cell.group === "zoom" && fixture?.mainControl && (!options.criteria || options.criteria.has("X-zoom-function"))) {
      const check: Check = { applicable: true, pass: true, failures: [] };
      try {
        await page.locator(fixture.mainControl).first().click({ trial: true, timeout: 3_000 });
      } catch (error) {
        check.pass = false;
        check.failures.push({ selector: fixture.mainControl, index: 0, numbers: { error: shortError(error).slice(0, 80) } });
      }
      record(base, "X-zoom-function", check);
    }

    if (options.screenshots) {
      const dir = insideSweep(path.join(sweepDir, "screenshots", options.label));
      mkdirSync(dir, { recursive: true });
      const file = `${target.name.replace(/[^A-Za-z0-9-]+/g, "_")}__${cell.id}__${theme}__${browserName}__${variant.name}.png`;
      await page.screenshot({ path: insideSweep(path.join(dir, file)) });
    }
  } catch (error) {
    errors.push({ ...base, error: shortError(error) });
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function sweepCells(
  browser: Browser | null,
  persistent: { dir: string; type: BrowserType } | null,
  browserName: BrowserName,
  variant: Variant,
  cells: Cell[],
  origins: ReadonlySet<string>,
): Promise<void> {
  for (const cell of cells) {
    for (const theme of options.themes) {
      let context: BrowserContext | null = null;
      try {
        // A fresh context per cell and theme. The persistent form exists only for
        // the Chromium large-font profile (an mkdtemp folder, deleted afterwards).
        context = persistent
          ? await persistent.type.launchPersistentContext(persistent.dir, { headless: true, ...contextOptions(cell, theme) })
          : await (browser as Browser).newContext(contextOptions(cell, theme));
        await installRoutes(context, origins);
        for (const target of selectedTargets) {
          await measureTarget(context, target, cell, theme, browserName, variant);
        }
      } catch (error) {
        errors.push({ target: "*", cell: cell.id, theme, browser: browserName, variant: variant.name, error: shortError(error) });
      } finally {
        await context?.close().catch(() => undefined);
      }
    }
  }
}

/** A5: the three charts follow the viewport when the phone rotates. */
async function chartRotation(browser: Browser, browserName: BrowserName, origins: ReadonlySet<string>): Promise<void> {
  const progress = selectedTargets.find((t) => t.name === "progress");
  if (!progress || (options.criteria && !options.criteria.has("A5"))) return;
  for (const theme of options.themes) {
    const base = { target: progress.name, kind: "fixture", cell: "rotate", theme, browser: browserName, variant: "normal" };
    const context = await browser.newContext(contextOptions({ id: "rotate", width: 390, height: 844, group: "custom" }, theme));
    const check: Check = { applicable: true, pass: true, failures: [] };
    try {
      await installRoutes(context, origins);
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      await gotoChecked(page, originFor(progress) + progress.path);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await page.waitForFunction(() => document.querySelectorAll(".chart canvas").length >= 3, undefined, { timeout: 8_000 });
      const steps: Array<[number, number]> = [[390, 844], [844, 390], [390, 844]];
      for (const [index, [width, height]] of steps.entries()) {
        if (index > 0) await page.setViewportSize({ width, height });
        let last = await page.evaluate(measureCharts);
        const deadline = Date.now() + 1_000;
        const ok = (m: typeof last) =>
          m.charts.length === 3 &&
          m.charts.every(
            (c) => Math.abs(c.clientWidth - c.containerWidth) <= 1 && Math.abs(c.canvasWidth - c.expectedCanvasWidth) <= 1 && c.canvasWidth > 0,
          );
        while (!ok(last) && Date.now() < deadline) {
          await page.waitForTimeout(50);
          last = await page.evaluate(measureCharts);
        }
        if (!ok(last)) {
          check.pass = false;
          if (last.charts.length !== 3) {
            check.failures.push({ selector: ".chart canvas", index: 0, numbers: { step: index, count: last.charts.length } });
          }
          last.charts.forEach((c, i) => {
            check.failures.push({
              selector: ".chart canvas",
              index: i,
              numbers: {
                step: index,
                viewport: `${width}x${height}`,
                clientWidth: c.clientWidth,
                containerWidth: c.containerWidth,
                canvasWidth: c.canvasWidth,
                expectedCanvasWidth: c.expectedCanvasWidth,
              },
            });
          });
        }
      }
    } catch (error) {
      errors.push({ target: progress.name, cell: "rotate", theme, browser: browserName, variant: "normal", error: shortError(error) });
      check.pass = false;
    } finally {
      await context.close().catch(() => undefined);
    }
    record(base, "A5", check);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

if (wantFixtures) await startFixtureServer();
if (wantPublic) await startNext();
const origins = allowedOrigins(ports);

const types = await loadBrowserTypes();
const startedAt = new Date().toISOString();
const largeMode = options.largeFonts.length > 0;
console.log(`\n  sweep "${options.label}": ${selectedTargets.length} targets, browsers ${options.browsers.join("+")}${largeMode ? `, large default font ${options.largeFonts.join("+")}px` : ""}\n`);

for (const browserName of options.browsers) {
  const type = types[browserName];
  const cellsForBrowser: Cell[] = largeMode
    ? options.cellsExplicit
      ? options.cells
      : LARGE_FONT_CELLS.map(([width, height]) => ({ id: `${width}x${height}`, width, height, group: "custom" as const }))
    : browserName === "chromium" || options.cellsExplicit
      ? options.cells
      : subsetCells(allCells());

  if (!largeMode) {
    const browser = await type.launch({ headless: true });
    cleanups.push(() => void browser.close());
    browserVersions[browserName] = browser.version();
    console.log(`  ${browserName} ${browser.version()}: ${cellsForBrowser.length} cells x ${options.themes.length} themes`);
    await sweepCells(browser, null, browserName, { name: "normal", fontPx: null }, cellsForBrowser, origins);
    await chartRotation(browser, browserName, origins);
    await browser.close();
    continue;
  }

  // A7: large default font.
  for (const fontPx of options.largeFonts) {
    const variant: Variant = { name: `font${fontPx}`, fontPx };
    const unsupported = (why: string) => {
      for (const target of selectedTargets) {
        record(
          { target: target.name, kind: target.kind, cell: "*", theme: "*", browser: browserName, variant: variant.name },
          "A7",
          "unsupported",
          why,
        );
      }
      console.log(`  ${browserName} ${variant.name}: unsupported (${why})`);
    };
    if (browserName === "webkit") {
      unsupported("Playwright WebKit has no default font size setting");
      continue;
    }
    if (browserName === "firefox") {
      const browser = await type.launch({ headless: true, firefoxUserPrefs: { "font.size.variable.x-western": fontPx } });
      cleanups.push(() => void browser.close());
      browserVersions[browserName] = browser.version();
      const probeContext = await browser.newContext();
      const probePage = await probeContext.newPage();
      await probePage.setContent("<span style='font-size:medium'>x</span>");
      const measured = await probePage.evaluate(() => parseFloat(getComputedStyle(document.querySelector("span") as Element).fontSize));
      await probeContext.close();
      if (measured !== fontPx) unsupported(`measured ${measured}px`);
      else await sweepCells(browser, null, browserName, variant, cellsForBrowser, origins);
      await browser.close();
      continue;
    }
    // Chromium: a throwaway profile with a Preferences file.
    const profile = mkdtempSync(path.join(tmpdir(), "sweep-profile-"));
    cleanups.push(() => removeProfile(profile));
    mkdirSync(path.join(profile, "Default"), { recursive: true });
    writeFileSync(
      path.join(profile, "Default", "Preferences"),
      JSON.stringify({ webkit: { webprefs: { default_font_size: fontPx, default_fixed_font_size: Math.round(fontPx * 13 / 16) } } }),
      "utf8",
    );
    try {
      const probeContext = await type.launchPersistentContext(profile, { headless: true });
      const probePage = await probeContext.newPage();
      await probePage.setContent("<span style='font-size:medium'>x</span>");
      const measured = await probePage.evaluate(() => parseFloat(getComputedStyle(document.querySelector("span") as Element).fontSize));
      await probeContext.close();
      if (measured !== fontPx) unsupported(`headless Chromium profile preference not honoured (measured ${measured}px)`);
      else await sweepCells(null, { dir: profile, type }, browserName, variant, cellsForBrowser, origins);
    } finally {
      removeProfile(profile);
    }
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const finishedAt = new Date().toISOString();
mkdirSync(insideSweep(path.join(sweepDir, "results")), { recursive: true });
const resultPath = insideSweep(path.join(sweepDir, "results", `${options.label}.json`));
writeFileSync(
  resultPath,
  JSON.stringify(
    {
      label: options.label,
      startedAt,
      finishedAt,
      buildId,
      browsers: browserVersions,
      themes: options.themes,
      only: options.only,
      fixtureCopyDrift: copyDrift,
      blockedRequests: { byReason: blockedByReason, hosts: [...blockedHosts].sort() },
      cspUpgradeDirectiveRemovedFromResponses: cspRewrites,
      violations,
      infoEvents,
      errors,
      rows,
      info: infos,
    },
    null,
    2,
  ),
  "utf8",
);

const criteria = [...new Set(rows.map((r) => r.criterion))].sort();
console.log("\n  Criterion summary (one unit = one target x cell x theme x browser):\n");
console.log("  " + "criterion".padEnd(18) + "pass".padStart(7) + "fail".padStart(7) + "n/a".padStart(7) + "unsupported".padStart(13));
for (const criterion of criteria) {
  const mine = rows.filter((r) => r.criterion === criterion);
  const count = (s: Row["status"]) => mine.filter((r) => r.status === s).length;
  console.log("  " + criterion.padEnd(18) + String(count("pass")).padStart(7) + String(count("fail")).padStart(7) + String(count("n/a")).padStart(7) + String(count("unsupported")).padStart(13));
}

function numbersText(numbers: Record<string, number | string | boolean>): string {
  return Object.entries(numbers)
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
}

const failing = rows.filter((r) => r.status === "fail");
const MAX_LINES = 250;
if (failing.length > 0) {
  console.log("\n  Failures (target  cell  theme  browser  criterion  selector[index]  numbers):\n");
  let printed = 0;
  outer: for (const row of failing) {
    for (const failure of row.failures.length > 0 ? row.failures : [{ selector: "-", index: 0, numbers: {} }]) {
      if (printed >= MAX_LINES) break outer;
      const where = row.variant === "normal" ? row.browser : `${row.browser}/${row.variant}`;
      console.log(`  ${row.target}  ${row.cell}  ${row.theme}  ${where}  ${row.criterion}  ${failure.selector}[${failure.index}]  ${numbersText(failure.numbers)}`);
      printed += 1;
    }
  }
  const total = failing.reduce((n, r) => n + Math.max(1, r.failures.length), 0);
  if (total > printed) console.log(`  ... ${total - printed} more in ${path.relative(root, resultPath)}`);
}

const unsupportedRows = rows.filter((r) => r.status === "unsupported");
if (unsupportedRows.length > 0) {
  console.log("\n  Unsupported (recorded honestly, not counted as a pass):");
  const seen = new Set<string>();
  for (const row of unsupportedRows) {
    const line = `  ${row.criterion}  ${row.browser}/${row.variant}  ${row.note ?? ""}`;
    if (!seen.has(line)) {
      seen.add(line);
      console.log(line);
    }
  }
}
if (errors.length > 0) {
  console.log(`\n  Pages that errored (${errors.length}):`);
  for (const item of errors.slice(0, 40)) console.log(`  ${item.target}  ${item.cell}  ${item.theme}  ${item.browser}  ${item.error}`);
  if (errors.length > 40) console.log(`  ... ${errors.length - 40} more in ${path.relative(root, resultPath)}`);
}
if (copyDrift.length > 0) {
  console.log("\n  Note: these app files are copied into fixtures and changed since the fixture baseline (review scripts/sweep-fixtures/pages.tsx):");
  for (const file of copyDrift) console.log(`    ${file}`);
}
if (violations.length > 0) {
  console.log(`
  ALLOWLIST VIOLATIONS (${violations.length}): a request or navigation reached somewhere it must not.`);
  const seen = new Set<string>();
  for (const v of violations) {
    const line = `  ${v.kind}  ${v.where}`;
    if (!seen.has(line)) {
      seen.add(line);
      console.log(line);
    }
  }
}
if (infoEvents.length > 0) {
  const counts = new Map<string, number>();
  for (const e of infoEvents) counts.set(`${e.kind}  ${e.where}`, (counts.get(`${e.kind}  ${e.where}`) ?? 0) + 1);
  console.log(`
  Info (not failures): ${infoEvents.length} request(s) the browser upgraded to https on the same host and port, aborted by the allowlist:`);
  for (const [line, n] of counts) console.log(`  ${line}  x${n}`);
}
const blockedTotal = Object.values(blockedByReason).reduce((a, b) => a + b, 0);
console.log(`\n  Requests aborted by the allowlist: ${blockedTotal}${blockedTotal ? ` (${Object.entries(blockedByReason).map(([k, v]) => `${k}: ${v}`).join(", ")})` : ""}`);
console.log(`  Results: ${path.relative(root, resultPath)}\n`);

process.exit(failing.length > 0 || errors.length > 0 || violations.length > 0 ? 1 : 0);
