/**
 * Structural audit, run as a test so it cannot quietly rot.
 *
 * These are not unit tests of behaviour: they read the source and assert
 * properties the whole codebase must hold. That catches the class of mistake
 * that behavioural tests miss - a NEW route added later without an auth check,
 * or a query written without a user_id filter.
 *
 * It is a coarse check by nature. A route could satisfy it and still be wrong.
 * It exists to make the obvious failure impossible to merge, not to prove
 * correctness.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();

/**
 * Source with comments removed. Handles CRLF files (a trailing \r would stop
 * `.` reaching the end of the line) and indented // and block comments.
 */
function stripCode(source: string): string {
  return source
    .replace(/\r\n?/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

describe("stripCode", () => {
  it("removes indented line and block comments in CRLF text, keeps code", () => {
    const sample =
      "  // signOut() in prose\r\n  /* signOut(\r\n   signOut() */\r\n  await signOut({ redirect: false }); // trailing signOut()\r\n";
    const out = stripCode(sample);
    assert.equal([...out.matchAll(/\bsignOut\(/g)].length, 1);
    assert.ok(out.includes("redirect: false"));
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (["node_modules", ".next", ".git", ".calibration", ".testbuild"].includes(entry)) {
        continue;
      }
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const ALL_FILES = walk(join(ROOT, "app"))
  .concat(walk(join(ROOT, "lib")))
  .concat(walk(join(ROOT, "components")));

const ROUTE_FILES = ALL_FILES.filter((file) => file.endsWith(`${sep}route.ts`));

/**
 * Auth.js owns its own route; it has no session of its own to check. Exactly
 * this one file is skipped (it used to be the whole app/api/auth/ prefix).
 */
const AUTH_HANDLER = join("app", "api", "auth", "[...nextauth]", "route.ts");
/** Deliberately public, and documented as returning nothing sensitive. */
const PUBLIC_ROUTES = [join("app", "api", "health", "route.ts")];
/**
 * Public, narrow: clears the caller's own cookie. It reads the session through
 * lib/auth/session's resolveSession (not requireUser, which would refuse the
 * very states it exists to handle) and must never touch a user id.
 */
const END_ROUTE = join("app", "auth", "end", "route.ts");

describe("every API route is authenticated", () => {
  it("found the routes to check", () => {
    assert.ok(ROUTE_FILES.length >= 7, `only found ${ROUTE_FILES.length} routes`);
  });

  for (const file of ROUTE_FILES) {
    const rel = relative(ROOT, file);
    if (rel === AUTH_HANDLER) continue;

    it(rel, () => {
      const source = readFileSync(file, "utf8");

      if (PUBLIC_ROUTES.includes(rel)) {
        // A public route must not read user data at all.
        assert.ok(
          !/\buserId\b/.test(source),
          `${rel} is public but mentions userId`,
        );
        return;
      }

      if (rel === END_ROUTE) {
        // Comments describe signOut() in prose; only code counts.
        const code = stripCode(source);
        assert.ok(
          !/\buserId\b/.test(source),
          `${rel} is public but mentions userId`,
        );
        const authImports = [
          ...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/auth"/g),
        ].flatMap(([, names]) => names.split(",").map((n) => n.trim()).filter(Boolean));
        assert.deepEqual(authImports, ["signOut"], `${rel} may import only signOut from @/auth`);
        assert.equal(
          [...code.matchAll(/\bsignOut\(/g)].length,
          1,
          `${rel} must call signOut exactly once`,
        );
        assert.ok(!/\bsignIn\(/.test(code), `${rel} must not sign anyone in`);
        return;
      }

      // The route must go through requireUser(log) / requireAdmin(log). A bare
      // `await auth()` is no longer accepted: only lib/auth may call it.
      const calls = [
        ...source.matchAll(/(\w+)\s*=\s*await\s+require(?:User|Admin)\(\s*log\s*(?:,\s*\{\s*allowMaintenance:\s*true\s*\}\s*)?\)/g),
      ];
      assert.ok(calls.length > 0, `${rel} never calls requireUser(log) or requireAdmin(log)`);
      assert.ok(!/\bawait auth\(\)/.test(source), `${rel} calls auth() itself`);

      // Every handler needs its own call.
      const handlers = [
        ...source.matchAll(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g),
      ].length;
      assert.ok(
        calls.length >= handlers,
        `${rel} has ${handlers} handlers but only ${calls.length} auth call(s)`,
      );

      // And it must RETURN the helper's refusal when not ok. The 401/403/503
      // bodies live in lib/auth/resolve-session.ts (pinned in auth-structure).
      for (const [, name] of calls) {
        assert.match(
          source,
          new RegExp(`if\\s*\\(\\s*!${name}\\.ok\\s*\\)\\s*return\\s+${name}\\.response\\b`),
          `${rel} does not return ${name}.response when the session is refused`,
        );
      }
    });
  }
});

describe("data access always filters by user", () => {
  const DATA_FILES = [
    join("lib", "db", "queries.ts"),
    join("lib", "db", "progress.ts"),
    join("lib", "db", "vocab.ts"),
    join("lib", "db", "account.ts"),
  ];

  for (const rel of DATA_FILES) {
    it(rel, () => {
      const source = readFileSync(join(ROOT, rel), "utf8");
      const userIdMentions = source.match(/userId/g)?.length ?? 0;
      assert.ok(
        userIdMentions > 5,
        `${rel} barely mentions userId (${userIdMentions} times)`,
      );
    });
  }

  it("every select in exportAccount filters by the caller's id", () => {
    // Fails if a statement is added to the export batch without a where on userId
    // (or users.id for the profile).
    const source = readFileSync(join(ROOT, "lib", "db", "account.ts"), "utf8");
    const body = source.slice(source.indexOf("export async function exportAccount"));
    const selects = body.split(/\bdb\s*\.\s*select\(/).slice(1);
    assert.ok(selects.length >= 8, `expected 8 selects, found ${selects.length}`);
    for (const sel of selects) {
      // Cut at the next statement so a where belonging to a later select cannot satisfy this one.
      const chunk = sel.slice(0, 400);
      const from = /\.from\(\s*(\w+)\s*\)/.exec(chunk);
      assert.ok(from, `a select in exportAccount has no .from(table): ${sel.slice(0, 60)}`);
      const table = from[1];
      const col = table === "users" ? "users\\.id" : `${table}\\.userId`;
      const after = chunk.slice(from.index + from[0].length);
      assert.match(
        after,
        new RegExp(`^[\\s\\S]*?\\.where\\(\\s*eq\\(\\s*${col}\\s*,\\s*userId\\s*\\)\\s*\\)`),
        `a select from ${table} in exportAccount does not filter on ${table === "users" ? "users.id" : `${table}.userId`}`,
      );
    }
  });

  it("every exported query takes a userId", () => {
    // Catches a query added later that reads a table without scoping it.
    for (const rel of DATA_FILES) {
      const source = readFileSync(join(ROOT, rel), "utf8");
      const exported = [...source.matchAll(/export async function (\w+)\(([^)]*)\)/g)];
      assert.ok(exported.length > 0, `${rel} exports no queries`);
      for (const [, name, params] of exported) {
        assert.ok(
          /userId/.test(params),
          `${rel}: ${name}() does not take a userId`,
        );
      }
    }
  });
});

describe("secrets stay on the server", () => {
  const CLIENT_FILES = ALL_FILES.filter(
    (file) =>
      (file.endsWith(".tsx") || file.endsWith(".ts")) &&
      /^\s*"use client"/m.test(readFileSync(file, "utf8")),
  );

  it("found the client components", () => {
    assert.ok(CLIENT_FILES.length >= 5);
  });

  for (const file of CLIENT_FILES) {
    const rel = relative(ROOT, file);
    it(`${rel} holds no server secret`, () => {
      const source = readFileSync(file, "utf8");
      for (const forbidden of [
        "GEMINI_API_KEY",
        "DATABASE_URL",
        "AUTH_SECRET",
        "AUTH_GITHUB_SECRET",
        "ALLOWED_EMAILS",
        "ALLOWED_GITHUB_IDS",
        "AUTH_GOOGLE_SECRET",
        "GMAIL_APP_PASSWORD",
        "GMAIL_USER",
      ]) {
        assert.ok(
          !source.includes(forbidden),
          `${rel} references ${forbidden}`,
        );
      }
      assert.ok(
        !/lib\/gemini/.test(source),
        `${rel} imports the Gemini module, which holds the API key`,
      );
    });
  }

  it("no NEXT_PUBLIC_ variable exists at all", () => {
    for (const file of ALL_FILES) {
      const source = readFileSync(file, "utf8");
      assert.ok(
        !source.includes("NEXT_PUBLIC_"),
        `${relative(ROOT, file)} uses a NEXT_PUBLIC_ variable`,
      );
    }
  });

  it(".env.example carries names only, never values", () => {
    const source = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const line of source.split(/\r?\n/)) {
      if (!line.trim() || line.trimStart().startsWith("#")) continue;
      const [name, ...rest] = line.split("=");
      const value = rest.join("=").trim();
      // Non-secret defaults are fine; anything that looks like a credential
      // is not.
      const isSecret = /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL/i.test(name);
      if (isSecret) {
        assert.equal(value, "", `${name} has a value in .env.example`);
      }
    }
  });
});

describe("audio and learner text never reach the logs", () => {
  it("no log call passes audio, a transcript or a prompt", () => {
    for (const file of ALL_FILES) {
      const rel = relative(ROOT, file);
      if (rel.startsWith(join("lib", "log.ts"))) continue;
      const source = readFileSync(file, "utf8");
      const logCalls = [...source.matchAll(/console\.\w+\(([^;]*)\)/g)];
      for (const [call] of logCalls) {
        for (const forbidden of [
          "audio",
          "transcript",
          "blob",
          "prompt",
          "systemInstruction",
          "apiKey",
        ]) {
          assert.ok(
            !new RegExp(`\\b${forbidden}\\b`, "i").test(call),
            `${rel} logs something named "${forbidden}"`,
          );
        }
      }
    }
  });

  it("audio is never written to the database", () => {
    const schema = readFileSync(join(ROOT, "lib", "db", "schema.ts"), "utf8");
    // Column NAMES only. The prose in that file says "audio is never stored",
    // so matching comments would fail on its own documentation.
    const columnNames = [
      ...schema.matchAll(
        /\b(?:text|uuid|integer|smallint|numeric|jsonb|timestamp|boolean)\(\s*"([^"]+)"/g,
      ),
    ].map(([, name]) => name);

    assert.ok(columnNames.length > 20, "found too few columns to be checking");
    for (const forbidden of ["audio", "bytes", "blob", "recording", "sound"]) {
      const offender = columnNames.find((name) =>
        name.toLowerCase().includes(forbidden),
      );
      assert.equal(
        offender,
        undefined,
        `a column is named "${offender}", which suggests audio is being stored`,
      );
    }
  });

  it("no route writes to the filesystem", () => {
    for (const file of ROUTE_FILES) {
      const source = readFileSync(file, "utf8");
      assert.ok(
        !/node:fs|require\("fs"\)|writeFile|createWriteStream/.test(source),
        `${relative(ROOT, file)} touches the filesystem`,
      );
    }
  });
});

describe("security configuration", () => {
  const config = readFileSync(join(ROOT, "next.config.ts"), "utf8");

  it("sets the headers that matter", () => {
    for (const header of [
      "Content-Security-Policy",
      "X-Content-Type-Options",
      "X-Frame-Options",
      "Referrer-Policy",
      "Permissions-Policy",
      "Strict-Transport-Security",
    ]) {
      assert.ok(config.includes(header), `${header} is not set`);
    }
  });

  it("hides the framework version", () => {
    assert.match(config, /poweredByHeader:\s*false/);
  });

  it("keeps the browser away from Gemini and the database", () => {
    assert.match(config, /connect-src 'self'/);
  });

  describe("'unsafe-eval' exists for React's dev overlay and never in production", () => {
    // Comments describe the gate in prose; only code counts here.
    const code = config.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

    it("is gated on NODE_ENV being exactly development", () => {
      // `=== "development"` fails closed: a test run or an unset NODE_ENV
      // gets the strict policy. `!== "production"` would fail open.
      assert.match(code, /const isDev = process\.env\.NODE_ENV === "development";/);
      assert.doesNotMatch(code, /NODE_ENV\s*!==?\s*"production"/);
    });

    it("appears exactly once, inside the isDev ternary", () => {
      const uses = [...code.matchAll(/unsafe-eval/g)].length;
      assert.equal(uses, 1, `'unsafe-eval' appears ${uses} times in next.config.ts code`);
      assert.match(code, /\$\{isDev \? " 'unsafe-eval'" : ""\}/);
    });

    it("is only ever added to script-src", () => {
      const line = code.split("\n").find((l) => l.includes("unsafe-eval")) ?? "";
      assert.match(line, /script-src/, "unsafe-eval must not reach any other directive");
    });
  });

  it("auth.ts routes the sign-in decision through lib/auth/decide-sign-in and returns its verdict", () => {
    // The fail-closed rules themselves are behaviour, pinned in
    // tests/unit/decide-sign-in.test.ts. Here: auth.ts must use that function
    // and return its verdict, not grow a second check of its own.
    const authSource = readFileSync(join(ROOT, "auth.ts"), "utf8");
    assert.match(authSource, /import\s*\{[^}]*\bdecideSignIn\b[^}]*\}\s*from "@\/lib\/auth\/decide-sign-in"/);
    assert.ok(!/lib\/allowlist/.test(authSource), "auth.ts still references lib/allowlist");
    // Every decision is made by decideSignIn, and a refusal is returned from it.
    assert.match(authSource, /const decision = decideSignIn\(/);
    assert.match(authSource, /if \(!decision\.allow\) return refusalUrl\(decision\.reason\)/);
    assert.match(authSource, /if \(decision\.allow\) return true/);
    // The signIn callback's return value is the verdict function's, not a
    // second check: `return await signInVerdict(...)` and nothing allowing
    // outside it.
    assert.match(authSource, /async function signInVerdict\(/);
    assert.match(authSource, /return await signInVerdict\(/);
    const callback = authSource.slice(authSource.indexOf("async signIn("));
    const body = callback.slice(0, callback.indexOf("async jwt("));
    assert.equal(
      [...body.matchAll(/return true\b/g)].length,
      0,
      "the signIn callback returns true itself instead of through signInVerdict",
    );
  });

  it("never logs the profile or an email during sign-in", () => {
    const authSource = readFileSync(join(ROOT, "auth.ts"), "utf8");
    for (const line of authSource.split("\n")) {
      if (/console\.(log|warn|error|info)/.test(line)) {
        assert.doesNotMatch(line, /profile|email|user\b/i, line.trim());
      }
    }
  });
});
