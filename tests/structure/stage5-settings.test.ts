/**
 * Stage 5 structure tests (MULTI_USER.md sections 6, 10 and 11d). They read
 * source, so a route, action, page or stylesheet added later is held to the
 * same rule.
 *
 * Covered elsewhere and deliberately not repeated here:
 *  - FK cascade and "every table has a cascading user_id or is listed":
 *    tests/structure/schema-ownership.test.ts (walks every PgTable export,
 *    allows only invites.created_by as SET NULL; the users.invite_id FK points
 *    from users to invites, not at users.id, so it is not in that rule).
 *  - Every table is exported or explained: tests/db/account-export.test.ts
 *    "table coverage" (needs no database, runs offline). The checks here add
 *    the reasons and the users-referencing rule.
 *  - Public pages read no userId: auth-structure.test.ts.
 *
 * Each describe block says what change would make it fail.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import { EXPORTED_TABLES, NOT_EXPORTED } from "../../lib/db/account";
import * as schema from "../../lib/db/schema";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, ...rel.split("/")), "utf8");

function noComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1: string) => p1 + " ".repeat(m.length - p1.length));
}

/** Comments and string contents blanked, so prose and messages cannot match. */
function codeOnly(source: string): string {
  return noComments(source)
    .replace(/`(?:[^`\\]|\\.)*`/g, (m) => `\`${" ".repeat(Math.max(0, m.length - 2))}\``)
    .replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => `"${" ".repeat(Math.max(0, m.length - 2))}"`)
    .replace(/'(?:[^'\\\n]|\\.)*'/g, (m) => `'${" ".repeat(Math.max(0, m.length - 2))}'`);
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (["node_modules", ".next", ".git", ".testbuild", ".calibration"].includes(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Text of each `export async function name(...) {...}` up to the next export. */
function exportedActions(code: string): Record<string, string> {
  const heads = [...code.matchAll(/export\s+async\s+function\s+(\w+)\s*\(/g)];
  const out: Record<string, string> = {};
  heads.forEach((m, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index! : code.length;
    out[m[1]] = code.slice(m.index!, end);
  });
  return out;
}

/** Full text (balanced parentheses) of every call matching `names`. */
function callTexts(code: string, names: RegExp): string[] {
  const out: string[] = [];
  const re = new RegExp(`(?:${names.source})\\s*\\(`, "g");
  for (let m = re.exec(code); m; m = re.exec(code)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
    }
    out.push(code.slice(m.index, i));
  }
  return out;
}

/** (open, close) index range of the argument list of every call matching `names`. */
function callSpans(code: string, names: RegExp): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const re = new RegExp(`(?:${names.source})\\s*\\(`, "g");
  for (let m = re.exec(code); m; m = re.exec(code)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
    }
    out.push([m.index + m[0].length, i]);
  }
  return out;
}

const firstAwaitIsCallTo = (body: string, fn: string): boolean => {
  const at = body.indexOf("await ");
  return at >= 0 && body.slice(at + 6).trimStart().startsWith(`${fn}(`);
};

// ---------------------------------------------------------------------------

describe("export coverage (reasons and ownership)", () => {
  // Fails if a table that references users is in neither list, is in both, or
  // an exclusion has a blank or token reason, or a secret table is exported.
  const tables = (Object.values(schema) as unknown[])
    .filter((x): x is PgTable => is(x, PgTable))
    .map((t) => getTableConfig(t));

  it("every table referencing users is exported or excluded with a real reason", () => {
    const covered = new Set([...EXPORTED_TABLES, ...Object.keys(NOT_EXPORTED)]);
    let seen = 0;
    for (const t of tables) {
      const refsUsers = t.foreignKeys.some((fk) => getTableConfig(fk.reference().foreignTable).name === "users");
      if (!refsUsers) continue;
      seen++;
      assert.ok(covered.has(t.name), `${t.name} references users but is in neither EXPORTED_TABLES nor NOT_EXPORTED`);
    }
    assert.ok(seen >= 5, "expected several tables referencing users");
    for (const [name, reason] of Object.entries(NOT_EXPORTED)) {
      assert.ok(reason.trim().length >= 20, `${name} needs a stated reason`);
      assert.ok(!EXPORTED_TABLES.includes(name), `${name} is in both lists`);
    }
  });

  it("secret-bearing tables are never in the exported list", () => {
    for (const name of ["password_reset_tokens", "signup_tokens", "invites", "limit_buckets"]) {
      assert.ok(!EXPORTED_TABLES.includes(name), `${name} must not be exported`);
    }
  });
});

// ---------------------------------------------------------------------------

describe("GET /api/account/export", () => {
  // Fails if requireUser stops being the first await, the headers go, a cap is
  // consumed, or the export is passed to a logger.
  const file = "app/api/account/export/route.ts";
  const code = codeOnly(read(file));
  const raw = noComments(read(file));

  it("requireUser is the first await", () => {
    assert.ok(firstAwaitIsCallTo(code, "requireUser"));
  });
  it("is a no-store attachment", () => {
    assert.match(raw, /"Cache-Control":\s*"no-store"/);
    assert.match(raw, /"Content-Disposition":\s*`attachment;/);
  });
  // Fails if: requireUser loses allowMaintenance (export dies in maintenance), the
  // export limit is dropped or moved after exportAccount, the refusal stops being
  // a 429 quota_export, the body stops streaming, or Gemini quota is spent on export.
  it("takes requireUser(log, { allowMaintenance: true }) as its first await", () => {
    assert.ok(firstAwaitIsCallTo(code, "requireUser"));
    assert.match(raw, /await\s+requireUser\(\s*log\s*,\s*\{\s*allowMaintenance:\s*true\s*\}\s*\)/);
  });
  it("consumes the export_user limit with EXPORT_PER_HOUR, inside dbCall, before exportAccount", () => {
    const limit = callTexts(raw, /dbCall/).filter((c) => /consumeLimit\s*\(/.test(c));
    assert.equal(limit.length, 1, "exactly one dbCall wraps consumeLimit");
    assert.match(limit[0], /consumeLimit\(\s*"export_user"/);
    assert.match(limit[0], /EXPORT_PER_HOUR/);
    const exportCalls = callTexts(code, /dbCall/).filter((c) => /exportAccount\s*\(/.test(c));
    assert.equal(exportCalls.length, 1, "exportAccount must be inside dbCall");
    assert.ok(
      code.indexOf("consumeLimit(") > 0 && code.indexOf("consumeLimit(") < code.indexOf("exportAccount("),
      "consumeLimit must come before exportAccount(",
    );
  });
  it("replies 429 with errorKind quota_export on refusal", () => {
    assert.match(raw, /errorResponse\(\s*log\s*,\s*429\b[\s\S]*?errorKind:\s*"quota_export"/);
  });
  it("streams the body through exportJsonStream", () => {
    assert.match(code, /new Response\(\s*exportJsonStream\(/);
  });
  it("never spends Gemini quota and takes no other cap", () => {
    assert.doesNotMatch(code, /consumeDailyAllowance|consumeLoginLimits/);
    assert.equal([...code.matchAll(/consumeLimit\s*\(/g)].length, 1);
  });
  it("never passes the export or its JSON to a log call", () => {
    for (const call of callTexts(code, /log\.(?!finish)\w+|errorResponse|logAuthFailure|console\.\w+/)) {
      assert.doesNotMatch(call, /\bresult\b|JSON\.stringify|exportAccount/, call);
    }
    assert.doesNotMatch(code, /console\./);
  });
});

// ---------------------------------------------------------------------------

describe("app/settings", () => {
  const actionsRaw = read("app/settings/actions.ts");
  const code = codeOnly(actionsRaw);
  const actions = exportedActions(code);

  it("finds the four actions (a rename must update this test)", () => {
    assert.deepEqual(Object.keys(actions).sort(), [
      "changePasswordAction",
      "deleteAccountAction",
      "dismissNoticeAction",
      "startLinkAction",
    ]);
  });

  it("every exported action has requirePageUser as its first await", () => {
    for (const [name, body] of Object.entries(actions)) {
      assert.ok(firstAwaitIsCallTo(body, "requirePageUser"), `${name}: first await must be requirePageUser()`);
    }
  });

  it("actions.ts is a server-actions file and data.ts is not", () => {
    assert.match(noComments(actionsRaw), /^\s*"use server"/);
    assert.doesNotMatch(noComments(read("app/settings/data.ts")), /["']use server["']/);
  });

  it("changePassword takes the login limits before any password check", () => {
    const body = actions.changePasswordAction;
    // The action never calls verifyPassword itself; it hands it to runChangePassword.
    assert.doesNotMatch(body, /verifyPassword\s*\(/);
    assert.match(body, /limitsAllowed:\s*\(\)\s*=>\s*consumeLoginLimits\(/);
    // And runChangePassword calls limitsAllowed before getHash and verify.
    const lib = codeOnly(read("lib/auth/settings-forms.ts"));
    const fn = lib.slice(lib.indexOf("function runChangePassword"));
    const limits = fn.indexOf("deps.limitsAllowed(");
    assert.ok(limits > 0, "runChangePassword must call deps.limitsAllowed");
    assert.ok(limits < fn.indexOf("deps.getHash("), "limits before reading the hash");
    assert.ok(limits < fn.indexOf("deps.verify("), "limits before verifying");
  });

  it("deleteAccount ends with signOut; changePassword signs out after the change", () => {
    const del = actions.deleteAccountAction.trimEnd();
    assert.match(del, /await signOut\([^;]*\);\s*\}$/, "deleteAccountAction must end with signOut");
    const pw = actions.changePasswordAction;
    assert.match(pw, /if \(result\.signOut\)\s*\{[\s\S]*await signOut\(/);
    assert.ok(pw.indexOf("await signOut(") > pw.indexOf("runChangePassword("), "signOut after the change ran");
  });

  it("no password variable reaches a log call, a redirect URL or a detail", () => {
    const secret = /\b(current|password|confirm|passwordHash|hash)\b/;
    for (const call of callTexts(code, /log\.\w+|logAuthFailure|outcome|redirect|signOut/)) {
      assert.doesNotMatch(call, secret, `a password variable is passed on: ${call.slice(0, 80)}`);
    }
    assert.doesNotMatch(code, /detail:[^,}\n]*\b(current|password|confirm|passwordHash)\b/);
  });

  it("dismissNoticeAction redirects only through parseReturnTo", () => {
    const redirects = callTexts(actions.dismissNoticeAction, /redirect/);
    assert.ok(redirects.length >= 1);
    for (const r of redirects) assert.match(r, /parseReturnTo\(/, r);
  });

  it("settings code wraps every lib/db call in dbCall", () => {
    // Fails if a db function is called outside the parentheses of a dbCall(...),
    // even when a dbCall( sits just before it.
    for (const file of ["app/settings/data.ts", "app/settings/actions.ts", "lib/auth/first-run.ts"]) {
      const names = [...read(file).matchAll(/import\s*\{([^}]*)\}\s*from\s*"[^"]*\/db\/(?!users)[^"]*"/g)]
        .flatMap((m) => m[1].split(","))
        .map((s) => s.trim())
        .filter((s) => /^[a-z]\w*$/.test(s));
      assert.ok(names.length > 0, `${file}: expected db imports`);
      const src = codeOnly(read(file));
      const spans = callSpans(src, /dbCall/);
      assert.ok(spans.length > 0, `${file}: expected dbCall usage`);
      for (const name of names) {
        for (const m of src.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))) {
          const inside = spans.some(([a, b]) => m.index! > a && m.index! < b);
          assert.ok(inside, `${file}: ${name}( is called outside dbCall(...)`);
        }
      }
    }
  });

  it("changePasswordAction saves through setPasswordIfUnchanged, and nothing in app/settings uses setPassword", () => {
    // Fails if the compare-and-set is swapped for the blind setPassword.
    const body = actions.changePasswordAction;
    assert.match(body, /setPasswordIfUnchanged\s*\(/);
    assert.doesNotMatch(body, /\bsetPassword\s*\(/);
    const files = walk(join(ROOT, "app", "settings")).filter((f) => /\.(ts|tsx)$/.test(f));
    assert.ok(files.length >= 3);
    for (const f of files) {
      assert.doesNotMatch(noComments(readFileSync(f, "utf8")), /\bsetPassword\b/, `${relative(ROOT, f)} uses setPassword`);
    }
  });

  it("first-run reads getNoticeSeenAt, never getAccountSummary", () => {
    // Fails if the notice check goes back to loading the whole account summary.
    const src = codeOnly(read("lib/auth/first-run.ts"));
    assert.match(src, /getNoticeSeenAt\s*\(/);
    assert.doesNotMatch(src, /getAccountSummary/);
  });

  it("the settings page and its loader require the user", () => {
    assert.match(codeOnly(read("app/settings/page.tsx")), /await requirePageUser\(\)/);
    assert.match(codeOnly(read("app/settings/data.ts")), /await requirePageUser\(\)/);
  });
});

// ---------------------------------------------------------------------------

describe("first-run notice (MULTI_USER.md 11d)", () => {
  // Fails if either sentence changes, or a page shows the notice without asking.
  const text = (read("components/FirstRunNotice.tsx").match(/<p>[\s\S]*?<\/p>/g) ?? []).map((p) =>
    p.replace(/<\/?p>/g, "").replace(/\s+/g, " ").trim(),
  );

  it("holds exactly the two required sentences", () => {
    assert.deepEqual(text, [
      "Every score is an AI estimate, not an official IELTS band, and it has not been calibrated against official IELTS examiners.",
      "Pronunciation is shown only as an indicator, never as a band.",
    ]);
  });

  for (const page of ["app/page.tsx", "app/practice/page.tsx"]) {
    it(`${page} renders it only when firstRunNoticeNeeded says so`, () => {
      const src = codeOnly(read(page));
      const render = /(\w+)\s*\?\s*<FirstRunNotice\b/.exec(src);
      assert.ok(render, "FirstRunNotice must be rendered behind a condition");
      assert.match(src, new RegExp(`const ${render[1]}\\s*=[^;]*firstRunNoticeNeeded\\(`));
      assert.equal([...src.matchAll(/<FirstRunNotice\b/g)].length, 1);
    });
  }
});

// ---------------------------------------------------------------------------

describe("privacy and terms drafts (MULTI_USER.md section 6)", () => {
  // Fails if a required statement is dropped, a compliance claim appears, or a
  // public page starts reading a session.
  const privacy = read("app/privacy/page.tsx").replace(/&apos;/g, "'").replace(/\s+/g, " ");
  const terms = read("app/terms/page.tsx").replace(/\s+/g, " ");

  const required: Array<[string, RegExp]> = [
    ["draft banner", /Draft for review/],
    ["audio never stored", /Audio is never stored/],
    ["Gemini", /Gemini/],
    ["not calibrated", /not calibrated/],
    ["pronunciation indicator", /Pronunciation is only an indicator/],
    ["admin cannot see answers", /cannot see your answers/],
    ["admin cannot see feedback", /transcripts or feedback/],
    ["export instruction", /Download all my data/],
    ["delete instruction", /Delete account/],
    ["6-hour backup window", /6 hours/],
    ["contact placeholder", /\[Owner: add a contact address\]/],
  ];
  for (const [what, re] of required) {
    it(`privacy states: ${what}`, () => assert.match(privacy.replace(/<[^>]+>/g, ""), re));
  }
  it("terms is marked as a draft", () => assert.match(terms, /Draft for review/));

  for (const [name, src] of [["privacy", privacy], ["terms", terms]] as const) {
    it(`${name} makes no compliance claim`, () => {
      // "not legal advice or a claim of legal compliance" is the disclaimer and is allowed.
      const stripped = src.replace(/not legal advice or a claim of legal compliance/gi, "");
      assert.doesNotMatch(stripped, /\bGDPR\b|\bcompliant\b|\bcertified\b|complies with/i);
    });
    it(`${name} reads no session or user id`, () => {
      const code = codeOnly(read(`app/${name}/page.tsx`));
      assert.doesNotMatch(code, /\bauth\(|requireUser|requirePageUser|getViewer|\bcookies\(|\bheaders\(|from "@\/auth"|lib\/auth\/session|lib\/db/);
    });
  }
});

// ---------------------------------------------------------------------------

describe("test-only rate-limit entry points", () => {
  // Fails if app code, a script, or another lib file mentions an `...At` or
  // refund function, which exist so tests can pin the clock.
  const NAMES = /\b(consumeDailyAllowanceAt|consumeLimitAt|refundLimit)\b/;
  const files = ["app", "lib", "scripts", "components"]
    .flatMap((d) => walk(join(ROOT, d)))
    .filter((f) => /\.(ts|tsx|mts)$/.test(f));
  const rootFiles = readdirSync(ROOT)
    .filter((f) => /\.(ts|mts)$/.test(f))
    .map((f) => join(ROOT, f));

  it("only tests and lib/rate-limit.ts mention them", () => {
    assert.ok(files.length > 50);
    for (const f of [...files, ...rootFiles]) {
      const rel = relative(ROOT, f).split(sep).join("/");
      if (rel === "lib/rate-limit.ts") continue;
      assert.doesNotMatch(noComments(readFileSync(f, "utf8")), NAMES, `${rel} must not use a test-only limit function`);
    }
  });
});

describe("/api/evaluate ordering", () => {
  // Fails if a session can be created before the daily allowance is taken, or
  // a supplied sessionId is trusted before its ownership is checked.
  const code = codeOnly(read("app/api/evaluate/route.ts"));
  it("ownership check, then the allowance, then createSession", () => {
    const own = code.indexOf("sessionBelongsToUser(");
    const cap = code.indexOf("consumeDailyAllowance(");
    const create = code.indexOf("createSession(", code.indexOf("function POST"));
    assert.ok(own > 0 && cap > 0 && create > 0, "all three calls must be found");
    assert.ok(own < cap, "ownership check before the allowance");
    assert.ok(cap < create, "allowance before createSession");
  });
});

// ---------------------------------------------------------------------------

describe("sidebar versus bottom bar thresholds", () => {
  // Fails if any stylesheet picks a layout with a different width/height pair,
  // for instance a leftover 35rem height.
  const SIDEBAR = "(min-width: 48rem) and (min-height: 38rem) and (min-height: 608px)";
  const BOTTOM = "(max-width: 47.99rem), (max-height: 37.99rem), (max-height: 607.98px)";
  // A tightening band fires when EITHER unit says the window is short, so it must be one
  // rule with a rem clause and a px clause, each carrying the full SIDEBAR condition.
  // A band with only one clause (or a clause missing part of SIDEBAR) matches nothing here.
  const band = (rem: string, px: string) =>
    `${SIDEBAR} and (max-height: ${rem}), ${SIDEBAR} and (max-height: ${px})`;
  const BANDS = [band("48rem", "768px"), band("44rem", "704px")];
  const dir = join(ROOT, "app", "styles");
  const cssFiles = readdirSync(dir).filter((n) => n.endsWith(".css"));
  const queries: Array<{ file: string; q: string }> = [];
  for (const f of cssFiles) {
    const css = noComments(readFileSync(join(dir, f), "utf8"));
    for (const m of css.matchAll(/@media\s+([^{]+)\{/g)) queries.push({ file: f, q: m[1].trim().replace(/\s+/g, " ") });
  }

  it("finds the media queries", () => assert.ok(queries.length >= 6));

  it("every layout query uses the shared pair (or a height band inside the sidebar)", () => {
    for (const { file, q } of queries) {
      // Only queries that could choose between the two layouts: any height, or the 48rem width.
      if (!/height|47\.99rem|48rem/.test(q)) continue;
      if (q === "(min-width: 48rem)") continue; // page padding only; it picks no layout
      const ok = q === BOTTOM || q === SIDEBAR || BANDS.includes(q);
      assert.ok(ok, `${file}: @media ${q} is not the sidebar pair, the bottom-bar pair, or a band within the sidebar`);
    }
  });

  it("every layout query carries BOTH the rem and the px height condition", () => {
    // Fails if a layout-choosing query has a height in one unit only.
    let seen = 0;
    for (const { file, q } of queries) {
      if (!/height/.test(q)) continue;
      seen++;
      assert.ok(/height:\s*[\d.]+rem/.test(q) && /height:\s*[\d.]+px/.test(q), `${file}: @media ${q} lacks the rem or the px height`);
    }
    assert.ok(seen >= 5, "expected the layout queries");
  });

  it("no stylesheet or comment mentions the retired 35rem / 560px height", () => {
    for (const f of cssFiles) {
      assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /(?<![\d.])35rem|34\.99rem|\b560px\b/, `${f} mentions the old threshold`);
    }
  });

  it("the shell.css header documents the same pair", () => {
    const head = readFileSync(join(dir, "shell.css"), "utf8").slice(0, 2000);
    assert.ok(head.includes(SIDEBAR) && head.includes(BOTTOM));
  });
});

describe("maintenance bypass is confined to the export route", () => {
  // Fails if allowMaintenance appears in any app/ file other than the export route.
  it("allowMaintenance appears in no other file under app/", () => {
    const files = walk(join(ROOT, "app")).filter((f) => /\.(ts|tsx|mts)$/.test(f));
    assert.ok(files.length > 30);
    const users = files
      .filter((f) => /allowMaintenance/.test(readFileSync(f, "utf8")))
      .map((f) => relative(ROOT, f).split(sep).join("/"));
    assert.deepEqual(users, ["app/api/account/export/route.ts"]);
  });
});
