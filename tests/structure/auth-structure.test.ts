/**
 * Stage 3 structural rules for the auth layer (MULTI_USER.md sections 4, 6, 10
 * and 11a). Like security.test.ts these read source, so a file added later is
 * held to the same rule as the ones that exist today.
 *
 * Each describe block says what change would make it fail.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();
const SKIP = ["node_modules", ".next", ".git", ".calibration", ".testbuild"];

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (SKIP.includes(entry)) continue;
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const isSource = (f: string) => /\.(ts|tsx|mts)$/.test(f);
const APP = walk(join(ROOT, "app")).filter(isSource);
const LIB = walk(join(ROOT, "lib")).filter(isSource);
const SCRIPTS = walk(join(ROOT, "scripts")).filter(isSource);
const rel = (f: string) => relative(ROOT, f);
const read = (f: string) => readFileSync(f, "utf8");

/** Comments describe rules in prose; only code counts. */
function stripComments(source: string): string {
  return source
    .replace(/\r\n?/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

describe("stripComments", () => {
  it("handles CRLF and indented comments", () => {
    const out = stripComments("  // a(\r\n  /* b(\r\n c( */\r\n  real();\r\n");
    assert.ok(!/[abc]\(/.test(out));
    assert.ok(out.includes("real()"));
  });
});

/** The text between the parenthesis opened at `open` and its match. */
function balanced(source: string, open: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return source.slice(open + 1);
}

const inLibAuth = (f: string) => rel(f).startsWith(`lib${sep}auth${sep}`);

// ---------------------------------------------------------------------------

describe("only lib/auth calls auth()", () => {
  // Fails if any file outside lib/auth/ imports `auth` (or the whole module
  // dynamically) from the Auth.js instance, or if one of the three other
  // exports leaves the files that legitimately need it.
  const ROOT_FILES = ["proxy.ts", "auth.config.ts"].map((f) => join(ROOT, f));
  const COMPONENTS = walk(join(ROOT, "components")).filter(isSource);
  const CANDIDATES = [...APP, ...LIB, ...COMPONENTS, ...ROOT_FILES];

  /** Server actions and the two route files that need to write cookies. */
  const MAY_USE_WRITERS = (f: string) => {
    const r = rel(f);
    return (
      /(^|[\\/])actions\.ts$/.test(r) ||
      r === join("app", "auth", "end", "route.ts") ||
      r === join("app", "api", "auth", "[...nextauth]", "route.ts")
    );
  };

  it("found files to check", () => {
    assert.ok(CANDIDATES.length > 40);
    assert.ok(LIB.filter(inLibAuth).length >= 8, "lib/auth looks empty");
  });

  it("outside lib/auth, `auth` is never imported from the Auth.js instance", () => {
    for (const file of CANDIDATES) {
      if (inLibAuth(file)) continue;
      const code = stripComments(read(file));
      for (const m of code.matchAll(
        /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"((?:@\/|(?:\.\.?\/)+)auth)"/g,
      )) {
        const names = m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean);
        for (const name of names) {
          assert.ok(
            ["signIn", "signOut", "handlers"].includes(name),
            `${rel(file)} imports "${name}" from the Auth.js instance; only lib/auth may import auth`,
          );
          assert.ok(
            MAY_USE_WRITERS(file),
            `${rel(file)} imports ${name} but is not an actions.ts, /auth/end or the Auth.js handler route`,
          );
        }
      }
      assert.ok(
        !/import\(\s*"(?:@\/|(?:\.\.?\/)+)auth"\s*\)/.test(code),
        `${rel(file)} dynamically imports the Auth.js instance`,
      );
      assert.ok(!/\bawait auth\(/.test(code), `${rel(file)} calls auth()`);
      // Importing the whole module, or a default/namespace import, would dodge the checks above.
      assert.ok(
        !/import\s+(?:\*\s+as\s+\w+|\w+)\s*(?:,\s*\{[^}]*\})?\s*from\s*"(?:@\/|(?:\.\.?\/)+)auth"/.test(code),
        `${rel(file)} uses a default or namespace import of the Auth.js instance`,
      );
    }
  });

});

// ---------------------------------------------------------------------------

describe("only the identity CTE (and the legacy ensureUser) inserts into users", () => {
  // Fails if any other file in app/, lib/ or scripts/ gains an insert into
  // users, in raw SQL or in drizzle's builder.
  const ALLOWED = [join("lib", "db", "identity.ts"), join("lib", "db", "users.ts")];
  const INSERT_USERS = [
    /insert\s+into\s+(?:public\.)?"?users"?\b/i,
    /\.insert\(\s*users\s*\)/,
  ];

  it("no other file inserts into users", () => {
    const found: string[] = [];
    for (const file of [...APP, ...LIB, ...SCRIPTS]) {
      const code = stripComments(read(file));
      if (INSERT_USERS.some((re) => re.test(code))) found.push(rel(file));
    }
    for (const allowed of ALLOWED) {
      assert.ok(found.includes(allowed), `${allowed} no longer inserts into users; update this list`);
    }
    assert.deepEqual(
      found.filter((f) => !ALLOWED.includes(f)).sort(),
      [],
      "these files insert into users but are not on the allowlist",
    );
  });

  it("scripts/link-owner-account.mts links an account and never creates a user", () => {
    const file = join(ROOT, "scripts", "link-owner-account.mts");
    assert.ok(existsSync(file));
    const code = stripComments(read(file));
    assert.ok(!INSERT_USERS.some((re) => re.test(code)), "link-owner-account inserts into users");
    assert.match(code, /insert\s+into\s+accounts/i, "the script no longer inserts the account link");
  });
});

// ---------------------------------------------------------------------------

describe("auth.ts replaces Auth.js's logger", () => {
  // Fails if the `logger` option is removed from NextAuth({...}), or if the
  // replacement starts copying a message, stack or cause into the line.
  const code = stripComments(read(join(ROOT, "auth.ts")));

  it("passes a custom logger to NextAuth", () => {
    assert.match(code, /NextAuth\(\{[\s\S]*?\blogger:\s*authLogger\b/);
    assert.match(code, /import\s*\{[^}]*\bauthLogger\b[^}]*\}\s*from "@\/lib\/auth\/auth-log"/);
  });

  it("the logger defines error, warn and debug without copying message, stack or cause", () => {
    const log = stripComments(read(join(ROOT, "lib", "auth", "auth-log.ts")));
    const start = log.indexOf("export const authLogger");
    assert.ok(start >= 0, "authLogger is not exported");
    const block = log.slice(start);
    for (const method of ["error(", "warn(", "debug("]) {
      assert.ok(block.includes(method), `authLogger has no ${method.slice(0, -1)}`);
    }
    for (const forbidden of [/\.message\b/, /\.stack\b/, /JSON\.stringify\(\s*error/]) {
      assert.ok(!forbidden.test(log), `auth-log.ts matches ${forbidden}`);
    }
  });
});

// ---------------------------------------------------------------------------

describe("no detail: field takes an error's message", () => {
  // Fails on `detail: error.message`, `detail: \`x ${e.message}\``, a bare
  // `detail: error`, or `detail: String(err)` anywhere in app/ or lib/.
  it("found files", () => assert.ok(APP.length + LIB.length > 50));

  for (const file of [...APP, ...LIB]) {
    const code = stripComments(read(file));
    if (!/\bdetail\s*:/.test(code)) continue;
    it(rel(file), () => {
      for (const m of code.matchAll(/\bdetail\s*:\s*([^,;}]*)/g)) {
        const value = m[1];
        assert.ok(!/\.message\b/.test(value), `${rel(file)}: detail takes .message: ${value.trim()}`);
        assert.ok(
          !/^\s*(?:error|err|e|cause)\s*$/.test(value) && !/String\(\s*(?:error|err|e)\s*\)/.test(value),
          `${rel(file)}: detail takes a whole error: ${value.trim()}`,
        );
      }
    });
  }

  it("the rule can fail: the detector flags .message", () => {
    const sample = "errorResponse(log, 500, 'x', { detail: error.message })";
    const hit = [...sample.matchAll(/\bdetail\s*:\s*([^,;}]*)/g)].some((m) => /\.message\b/.test(m[1]));
    assert.ok(hit);
  });
});

// ---------------------------------------------------------------------------

describe("auth code never logs an email, password, token, code, ip or cookie", () => {
  // Fails if a console.* call, a logAuth*() call or a log.*() call in lib/auth
  // or a server-action file mentions one of those values as an identifier.
  // Quoted text is ignored, so an event NAME like "auth_reset_email_failed" is
  // fine; `${email}` inside a template is not.
  const FILES = [
    ...LIB.filter(inLibAuth),
    ...APP.filter((f) => /(^|[\\/])actions\.ts$/.test(rel(f))),
  ];

  /** Keep what code would evaluate: drop string text, keep ${...} contents. */
  function expressions(args: string): string {
    return args
      .replace(/`((?:[^`\\]|\\.)*)`/g, (_, body: string) =>
        [...body.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]).join(" "),
      )
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .replace(/'(?:[^'\\]|\\.)*'/g, "''");
  }
  // `errorCode` is the one deliberate exemption: the closed error-code vocabulary
  // of lib/auth/messages.ts, never a user-supplied code.
  const BANNED = /\b(?!errorCode\b)\w*(?:email|password|passwd|token|code|cookie)\w*|\bip\b|\bclientIp\w*/i;

  function violations(source: string): string[] {
    const out: string[] = [];
    for (const m of source.matchAll(/\b(?:console\.\w+|logAuth\w+|log\.\w+)\(/g)) {
      const args = expressions(balanced(source, m.index! + m[0].length - 1));
      const bad = args.match(BANNED);
      if (bad) out.push(`${m[0]}${bad[0]}`);
    }
    return out;
  }

  it("found files", () => assert.ok(FILES.length >= 10));

  it("no file does", () => {
    for (const file of FILES) {
      assert.deepEqual(violations(stripComments(read(file))), [], `${rel(file)} logs a banned value`);
    }
  });

  it("the detector can fail", () => {
    assert.ok(violations("console.log(email)").length === 1);
    assert.ok(violations("logAuthEvent(`x_${token}`)").length === 1);
    assert.ok(violations("log.finish(res, { ip })").length === 1);
    assert.equal(violations('logAuthFailure("auth_reset_email_failed", error)').length, 0);
    assert.equal(violations("log.finish(res, { errorKind: errorCode })").length, 0);
    assert.equal(violations("log.finish(res, { errorKind: code })").length, 1);
  });
});

// ---------------------------------------------------------------------------

describe("the public path list is exactly the approved one", () => {
  // Fails if /api/... or any other path is added to PUBLIC_PATHS, if
  // isPublicPath grows another rule, or if auth.config.ts decides publicness
  // with a list of its own instead of isPublicPath.
  const APPROVED = [
    "/login",
    "/signup",
    "/verify",
    "/reset",
    "/reset/confirm",
    "/auth/end",
    "/privacy",
    "/terms",
    "/api/health",
  ];
  const publicPaths = stripComments(read(join(ROOT, "lib", "auth", "public-paths.ts")));

  it("PUBLIC_PATHS lists exactly the approved paths", () => {
    const block = publicPaths.match(/PUBLIC_PATHS\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const listed = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual([...listed].sort(), [...APPROVED].sort());
  });

  it("isPublicPath adds only the /api/auth prefix", () => {
    const literals = [...publicPaths.matchAll(/"(\/[^"]*)"/g)].map((m) => m[1]);
    const extra = literals.filter((l) => !APPROVED.includes(l));
    // "/" is the trailing-slash trim in isPublicPath, not a public path.
    assert.deepEqual([...new Set(extra)].sort(), ["/", "/api/auth", "/api/auth/"]);
  });

  it("auth.config.ts uses isPublicPath and holds no path list of its own", () => {
    const config = stripComments(read(join(ROOT, "auth.config.ts")));
    assert.match(config, /import\s*\{\s*isPublicPath\s*\}\s*from "\.\/lib\/auth\/public-paths"/);
    assert.match(config, /if \(isPublicPath\(pathname\)\) return true;/);
    const authorized = config.slice(config.indexOf("authorized("));
    const paths = [...authorized.matchAll(/"(\/[^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(paths, ["/api/"], "authorized() mentions a path other than the /api/ prefix test");
    assert.ok(!/pathname\s*===/.test(authorized), "authorized() compares a pathname itself");
  });

  it("proxy.ts excludes only Auth.js, /auth/end and static files", () => {
    const proxy = stripComments(read(join(ROOT, "proxy.ts")));
    const EXPECTED =
      "/((?!api/auth(?:/|$)|auth/end$|_next/static|_next/image|favicon\\.ico$).*)";
    const literal = proxy.match(/matcher:\s*\[\s*("(?:[^"\\]|\\.)*")\s*,?\s*\]/)?.[1];
    assert.ok(literal, "could not find a single matcher string in proxy.ts");
    // JSON.parse reads the TS string literal the way the compiler would.
    const runtime = JSON.parse(literal) as string;
    assert.equal(runtime, EXPECTED);

    // Next anchors the matcher, so compile it the same way.
    const re = new RegExp(`^${runtime}$`);
    const skipsProxy = (p: string) => !re.test(p);
    for (const p of ["/api/auth", "/api/auth/session", "/auth/end", "/favicon.ico", "/_next/static/x"]) {
      assert.ok(skipsProxy(p), `${p} should skip the proxy`);
    }
    for (const p of [
      "/api/authx",
      "/api/auth-evil",
      "/auth/endx",
      "/auth/end/",
      "/auth/end/x",
      "/favicon.icox",
      "/",
      "/history",
      "/admin",
    ]) {
      assert.ok(!skipsProxy(p), `${p} should go through the proxy`);
    }
  });
});

// ---------------------------------------------------------------------------

describe("routeRefusal carries the status codes the route test relies on", () => {
  // Fails if the 401 (no session / ended), 403 (disabled) or 503 (database,
  // maintenance) is dropped from the one place that produces them.
  const code = stripComments(read(join(ROOT, "lib", "auth", "resolve-session.ts")));
  it("has 401, 403 and 503 paths", () => {
    for (const status of ["401", "403", "503"]) {
      assert.match(code, new RegExp(`errorResponse\\(\\s*log,\\s*${status}\\b`), `no ${status} refusal`);
    }
  });
});

// ---------------------------------------------------------------------------

describe("every non-public page checks the session", () => {
  // Fails if a page.tsx outside the public list does not call requirePageUser
  // (or requireAdminPage, which calls it). The public list is explicit, so a
  // new public page needs a deliberate edit here.
  const PUBLIC_PAGES = ["login", "signup", "verify", "reset", join("reset", "confirm"), "privacy", "terms"].map(
    (p) => join("app", p, "page.tsx"),
  );
  const pages = APP.filter((f) => f.endsWith(`${sep}page.tsx`));

  it("found the pages", () => assert.ok(pages.length >= 10));

  for (const file of pages) {
    const r = rel(file);
    if (PUBLIC_PAGES.includes(r)) continue;
    it(r, () => {
      assert.match(
        stripComments(read(file)),
        /\bawait\s+(?:requirePageUser|requireAdminPage)\(\)/,
        `${r} is not public but never calls requirePageUser()/requireAdminPage()`,
      );
    });
  }

  it("the public pages do not read a user id", () => {
    for (const r of PUBLIC_PAGES) {
      const file = join(ROOT, r);
      if (!existsSync(file)) continue; // /privacy and /terms arrive with ui-builder
      assert.ok(!/\buserId\b/.test(stripComments(read(file))), `${r} is public but mentions userId`);
    }
  });
});

// ---------------------------------------------------------------------------

describe("every exported server action is public by name or checks the session", () => {
  // Fails if an exported function in an actions.ts file is neither on the
  // explicit public list nor calls requireUser/requireAdmin/requirePageUser/
  // requireAdminPage in its body, or if a public-list entry no longer exists.
  const PUBLIC_ACTIONS: Record<string, string[]> = {
    [join("app", "login", "actions.ts")]: ["signInWithProvider", "signInWithPassword"],
    [join("app", "signup", "actions.ts")]: ["checkInviteCode", "signUpWithProvider", "requestEmailSignup"],
    [join("app", "verify", "actions.ts")]: ["completeSignup"],
    [join("app", "reset", "actions.ts")]: ["requestReset", "completeReset"],
    // Signs out the caller's own session and nothing else; works for any state.
    [join("app", "actions.ts")]: ["signOutAction"],
  };
  const files = APP.filter((f) => /(^|[\\/])actions\.ts$/.test(rel(f)));

  /** name -> body, for `export [async] function name` and `export const name =`. */
  function exported(code: string): Array<{ name: string; body: string }> {
    const marks = [
      ...code.matchAll(/export\s+(?:async\s+)?function\s+(\w+)|export\s+const\s+(\w+)\s*=/g),
    ];
    return marks.map((m, i) => ({
      name: (m[1] ?? m[2])!,
      body: code.slice(m.index!, marks[i + 1]?.index ?? code.length),
    }));
  }

  it("found the action files", () => assert.ok(files.length >= 5));

  for (const file of files) {
    const r = rel(file);
    it(r, () => {
      const code = stripComments(read(file));
      assert.match(code, /^\s*"use server";/, `${r} is not a "use server" file`);
      const list = exported(code);
      assert.ok(list.length > 0, `${r} exports nothing`);
      const allowed = PUBLIC_ACTIONS[r] ?? [];
      for (const name of allowed) {
        assert.ok(list.some((a) => a.name === name), `${r}: public action ${name} no longer exists`);
      }
      for (const { name, body } of list) {
        if (allowed.includes(name)) continue;
        assert.match(
          body,
          /\bawait\s+(?:requireUser|requireAdmin|requirePageUser|requireAdminPage)\(/,
          `${r}: ${name}() is not on the public list and never checks the session`,
        );
      }
    });
  }
});

// ---------------------------------------------------------------------------

describe("every after() body catches its own errors", () => {
  // Fails if an after(...) callback in app/ or lib/ is not a function whose
  // whole body is try { ... } catch { ... }: Next logs an uncaught error from
  // after() WITH its message, which can carry query parameters.
  const BODY = /^\s*(?:async\s*)?\(\s*\)\s*=>\s*\{\s*try\s*\{[\s\S]*\}\s*catch\s*(?:\([^)]*\))?\s*\{[\s\S]*\}\s*\}\s*$/;

  function afterBodies(source: string): string[] {
    return [...source.matchAll(/(?<![\w.])after\(/g)].map((m) =>
      balanced(source, m.index! + m[0].length - 1),
    );
  }

  it("finds the after() calls", () => {
    const total = [...APP, ...LIB].reduce((n, f) => n + afterBodies(stripComments(read(f))).length, 0);
    assert.ok(total >= 2, `expected at least 2 after() calls, found ${total}`);
  });

  for (const file of [...APP, ...LIB]) {
    const bodies = afterBodies(stripComments(read(file)));
    if (bodies.length === 0) continue;
    it(rel(file), () => {
      for (const body of bodies) {
        assert.match(body, BODY, `${rel(file)}: an after() body is not wrapped in try/catch`);
      }
    });
  }

  it("the matcher can fail", () => {
    assert.ok(!BODY.test("async () => { await send(); }"));
    assert.ok(BODY.test("async () => { try { await send(); } catch (e) { log(e); } }"));
  });
});

// ---------------------------------------------------------------------------

describe("TLS verification is never turned off", () => {
  // Fails on `rejectUnauthorized: false` or NODE_TLS_REJECT_UNAUTHORIZED in
  // lib/ or app/ (an SMTP or database connection that skips certificate checks).
  it("nothing disables it", () => {
    for (const file of [...APP, ...LIB]) {
      const code = stripComments(read(file));
      assert.ok(!/rejectUnauthorized\s*:\s*false/.test(code), `${rel(file)} sets rejectUnauthorized: false`);
      assert.ok(!/NODE_TLS_REJECT_UNAUTHORIZED/.test(code), `${rel(file)} touches NODE_TLS_REJECT_UNAUTHORIZED`);
    }
  });
});
