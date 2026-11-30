/**
 * Stage 4 structure tests (MULTI_USER.md sections 4, 5, 7 and 11c). They read
 * source, so they also cover code written later in the same files.
 *
 *  1. In the three Gemini routes requireUser is the first await, so the
 *     disabled and maintenance refusals happen before any cap or Gemini call,
 *     and every cap call carries the caller's role.
 *  4. The admin actions check the admin first, and the invite code never
 *     leaves the action's return value.
 *  5. lib/db/admin.ts never touches practice data and checks the actor in SQL.
 *  6. The two new refusal messages are the ones the contract fixes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, ...rel.split("/")), "utf8");

/** Comments blanked (same length, so indices line up); strings kept. */
function noComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1: string) => p1 + " ".repeat(m.length - p1.length));
}

/** Comments blanked and string/template contents blanked, so prose cannot match. */
function codeOnly(source: string): string {
  return noComments(source)
    .replace(/`(?:[^`\\]|\\.)*`/g, (m) => `\`${" ".repeat(Math.max(0, m.length - 2))}\``)
    .replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => `"${" ".repeat(Math.max(0, m.length - 2))}"`)
    .replace(/'(?:[^'\\\n]|\\.)*'/g, (m) => `'${" ".repeat(Math.max(0, m.length - 2))}'`);
}

/** [start, end) of the body of a named function, found in code with strings blanked. */
function functionBody(code: string, name: string): { start: number; end: number } | null {
  const head = new RegExp(`function\\s+${name}\\s*\\(`).exec(code);
  if (!head) return null;
  // Skip the parameter list (parentheses balance), then find the body's brace.
  let i = head.index + head[0].length;
  let depth = 1;
  while (i < code.length && depth > 0) {
    if (code[i] === "(") depth += 1;
    else if (code[i] === ")") depth -= 1;
    i += 1;
  }
  const open = code.indexOf("{", i);
  if (open === -1) return null;
  let d = 0;
  for (let j = open; j < code.length; j += 1) {
    if (code[j] === "{") d += 1;
    else if (code[j] === "}") {
      d -= 1;
      if (d === 0) return { start: open, end: j + 1 };
    }
  }
  return null;
}

/** The text of the balanced (...) starting at the "(" at `open`. */
function parenArgs(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "(") depth += 1;
    else if (source[i] === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  return source.slice(open);
}

// ---------------------------------------------------------------------------
// 1. The Gemini routes
// ---------------------------------------------------------------------------

const GEMINI_ROUTES = [
  { file: "app/api/question/route.ts", handler: "POST", quota: "question" },
  { file: "app/api/evaluate/route.ts", handler: "handle", quota: "evaluate" },
  { file: "app/api/model-answer/route.ts", handler: "POST", quota: "model_answer" },
];

describe("Gemini routes: the session check precedes every cap and Gemini call", () => {
  for (const { file, handler, quota } of GEMINI_ROUTES) {
    const raw = noComments(read(file));
    const code = codeOnly(read(file));

    it(`${file}: requireUser( is the first await of ${handler}`, () => {
      const body = functionBody(code, handler);
      assert.ok(body, `could not find ${handler} in ${file}`);
      const inside = code.slice(body.start, body.end);
      const firstAwait = inside.search(/\bawait\b/);
      assert.ok(firstAwait >= 0, "no await found");
      assert.match(
        inside.slice(firstAwait),
        /^await\s+requireUser\s*\(/,
        `the first await in ${file} must be requireUser(`,
      );
    });

    it(`${file}: requireUser( comes before consumeDailyAllowance( and generation`, () => {
      const calls = [...code.matchAll(/\bconsumeDailyAllowance\s*\(/g)];
      assert.ok(calls.length >= 1, "the route must claim the daily allowance");
      const auth = code.search(/\brequireUser\s*\(/);
      assert.ok(auth >= 0);
      for (const call of calls) assert.ok(auth < call.index, "requireUser must precede the cap");
      const gemini = code.search(/\b(generateQuestion|evaluateAnswer|generateModelAnswer)\s*\(/);
      if (gemini >= 0) {
        assert.ok(auth < gemini, "requireUser must precede the Gemini call");
        for (const call of calls) {
          assert.ok(call.index < gemini, "the cap must be claimed before Gemini is called");
        }
      }
    });

    it(`${file}: every consumeDailyAllowance call passes the "${quota}" quota and { role: the caller's role }`, () => {
      const calls = [...code.matchAll(/\bconsumeDailyAllowance\s*\(/g)];
      for (const call of calls) {
        const args = parenArgs(raw, call.index + call[0].length - 1);
        assert.match(args, new RegExp(`"${quota}"`), `quota route in ${file}`);
        assert.match(
          args,
          /\{\s*role:\s*current\.user\.role\s*\}/,
          `${file} must pass { role: current.user.role } so admins bypass the global caps and users do not`,
        );
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 4. app/admin
// ---------------------------------------------------------------------------

const DB_CALL =
  /\bdbCall\s*\(|\bwrite\s*\(|\brunInviteWrite\s*\(|\bsetUserDisabled\s*\(|\bcreateInvite\s*\(|\brevokeInvite\s*\(|\bclearInviteLabel\s*\(|\bgetDb\s*\(/;

describe("app/admin/actions.ts", () => {
  const raw = noComments(read("app/admin/actions.ts"));
  const code = codeOnly(read("app/admin/actions.ts"));

  it('is a "use server" file', () => {
    assert.match(raw, /^\s*["']use server["'];?/);
  });

  const functions = [...code.matchAll(/(export\s+)?async\s+function\s+(\w+)\s*\(/g)].map((m) => ({
    name: m[2],
    exported: Boolean(m[1]),
  }));

  it("finds the four exported actions", () => {
    const exported = functions
      .filter((f) => f.exported)
      .map((f) => f.name)
      .sort();
    assert.deepEqual(exported, [
      "clearInviteLabelAction",
      "createInviteAction",
      "revokeInviteAction",
      "setUserDisabledAction",
    ]);
  });

  it("every exported action, and every helper that touches the database, awaits requireAdminPage() first", () => {
    for (const { name, exported } of functions) {
      const body = functionBody(code, name);
      assert.ok(body, name);
      const inside = code.slice(body.start, body.end);
      if (!exported && !DB_CALL.test(inside)) continue;
      const firstAwait = inside.search(/\bawait\b/);
      assert.ok(firstAwait >= 0, `${name} has no await`);
      assert.match(
        inside.slice(firstAwait),
        /^await\s+requireAdminPage\s*\(/,
        `${name}: the first await must be requireAdminPage(`,
      );
      const guard = inside.search(/\brequireAdminPage\s*\(/);
      const firstDb = inside.search(DB_CALL);
      if (firstDb >= 0) assert.ok(guard < firstDb, `${name}: requireAdminPage must precede the first db call`);
    }
  });

  it("every direct db write is wrapped in dbCall so a failure is classified", () => {
    for (const name of ["createInvite", "setUserDisabled"]) {
      const calls = [...code.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))].length;
      const wrapped = [
        ...raw.matchAll(new RegExp(`dbCall\\(\\s*"[^"]+",\\s*\\(\\)\\s*=>\\s*(?:\\{\\s*return\\s+)?${name}\\(`, "g")),
      ].length;
      assert.ok(calls > 0, `${name} is no longer called`);
      assert.equal(wrapped, calls, `${name}: ${calls} calls, ${wrapped} wrapped in dbCall`);
    }
  });

  it("the identifier holding the generated code never reaches redirect, cookies, a log, a revalidate or a detail field", () => {
    const holders = [...raw.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*generateInviteCode\s*\(/g)].map((m) => m[1]);
    assert.ok(holders.length > 0, "generateInviteCode() is no longer assigned to a variable: update this test");
    const sinks =
      /\b(redirect|cookies|outcome|logAuthFailure|revalidatePath|revalidateTag|console\.\w+|log\.\w+|failed)\s*\(/g;
    for (const holder of holders) {
      const ident = new RegExp(`\\b${holder}\\b`);
      for (const sink of raw.matchAll(sinks)) {
        const args = parenArgs(raw, sink.index + sink[0].length - 1);
        assert.doesNotMatch(args, ident, `\`${holder}\` is passed to ${sink[1]}(`);
      }
      assert.doesNotMatch(raw, new RegExp(`detail:[^\\n]*\\b${holder}\\b`), `\`${holder}\` appears in a detail: field`);
      // Where it may be used: its own declaration, the hash for storage, and the
      // one returned value.
      for (const use of raw.matchAll(new RegExp(`\\b${holder}\\.(\\w+)`, "g"))) {
        const lineStart = raw.lastIndexOf("\n", use.index) + 1;
        const line = raw.slice(lineStart, raw.indexOf("\n", use.index));
        if (use[1] === "display") {
          assert.match(line, /^\s*code:\s*\w+\.display,?\s*$/, `${holder}.display may only be the returned \`code:\``);
        } else {
          assert.equal(use[1], "codeHash", `${holder}.${use[1]} is not expected`);
        }
      }
      assert.doesNotMatch(raw, new RegExp(`\\b${holder}\\b(?!\\.)(?!\\s*=)`), `\`${holder}\` is used whole somewhere`);
    }
  });

  it("createInviteAction contains no redirect(", () => {
    const body = functionBody(code, "createInviteAction");
    assert.ok(body);
    assert.doesNotMatch(code.slice(body.start, body.end), /\bredirect\s*\(/);
  });

  it("nothing but createInviteAction returns a value to the browser", () => {
    for (const name of ["revokeInviteAction", "clearInviteLabelAction", "setUserDisabledAction"]) {
      assert.match(raw, new RegExp(`async function ${name}\\([^)]*\\):\\s*Promise<void>`), `${name} must return void`);
    }
  });
});

describe("app/admin/data.ts", () => {
  const raw = noComments(read("app/admin/data.ts"));
  const code = codeOnly(read("app/admin/data.ts"));

  it('is not a "use server" file, so it cannot be called from the browser', () => {
    assert.doesNotMatch(raw, /["']use server["']/);
  });

  it("every db function it imports is called only inside dbCall", () => {
    const imported = [...raw.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/lib\/db\/[^"]+"/g)]
      .flatMap((m) => m[1].split(",").map((s) => s.trim()))
      .filter((s) => s && !s.startsWith("type "));
    assert.ok(imported.length >= 3, `expected countUsers, listUsersForAdmin and listInvites, got ${imported.join(",")}`);
    for (const name of imported) {
      const calls = [...code.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))].length;
      const wrapped = [...raw.matchAll(new RegExp(`dbCall\\(\\s*"[^"]+",\\s*\\(\\)\\s*=>\\s*${name}\\(`, "g"))].length;
      assert.ok(calls > 0, `${name} is imported but never called`);
      assert.equal(wrapped, calls, `${name}: ${calls} calls, ${wrapped} inside dbCall`);
    }
  });

  it("requireAdminPage() is awaited before any query", () => {
    const body = functionBody(code, "loadAdminPage");
    assert.ok(body);
    const inside = code.slice(body.start, body.end);
    assert.match(inside.slice(inside.search(/\bawait\b/)), /^await\s+requireAdminPage\s*\(/);
  });
});

describe("app/admin/page.tsx", () => {
  it("calls requireAdminPage() on the page itself, before loading data", () => {
    const code = codeOnly(read("app/admin/page.tsx"));
    const guard = code.search(/\brequireAdminPage\s*\(/);
    const load = code.search(/\bloadAdminPage\s*\(/);
    assert.ok(guard >= 0, "the page must check the role itself");
    assert.ok(load >= 0);
    assert.ok(guard < load, "the role check must come before the data load");
  });
});

// ---------------------------------------------------------------------------
// 5. lib/db/admin.ts
// ---------------------------------------------------------------------------

describe("lib/db/admin.ts", () => {
  const raw = noComments(read("lib/db/admin.ts"));
  const code = codeOnly(read("lib/db/admin.ts"));

  it("never names a practice-data table", () => {
    for (const table of ["answers", "feedback", "mistakes", "vocab_notebook", "vocabNotebook"]) {
      assert.doesNotMatch(raw, new RegExp(`\\b${table}\\b`), `lib/db/admin.ts names ${table}`);
    }
  });

  it("imports no schema tables at all", () => {
    assert.doesNotMatch(raw, /from\s+["'](\.\/schema|@\/lib\/db\/schema)["']/);
  });

  it("the actor check is in SQL: an enabled admin", () => {
    const helper = /const actorIsEnabledAdmin[\s\S]*?\)`;/.exec(raw);
    assert.ok(helper, "actorIsEnabledAdmin helper not found");
    assert.match(helper[0], /a\.id\s*=\s*\$\{adminId\}/);
    assert.match(helper[0], /a\.role\s*=\s*'admin'/);
    assert.match(helper[0], /a\.disabled_at\s+is\s+null/);
  });

  it("countUsers and listUsersForAdmin both apply it in their WHERE clause", () => {
    for (const name of ["countUsers", "listUsersForAdmin"]) {
      const body = functionBody(code, name);
      assert.ok(body, name);
      const text = raw.slice(body.start, body.end);
      assert.match(text, /where\s+\$\{actorIsEnabledAdmin\(adminId\)\}/, `${name} must filter on the actor in SQL`);
    }
  });

  it("setUserDisabled refuses self, admin targets and a non-admin or disabled actor in SQL", () => {
    const body = functionBody(code, "setUserDisabled");
    assert.ok(body);
    const text = raw.slice(body.start, body.end);
    assert.match(text, /id\s*<>\s*\$\{adminId\}/);
    assert.match(text, /role\s*<>\s*'admin'/);
    assert.match(text, /a\.role\s*=\s*'admin'\s+and\s+a\.disabled_at\s+is\s+null/);
    assert.match(text, /session_version\s*=\s*session_version\s*\+\s*1/, "disabling must bump session_version");
  });
});

// ---------------------------------------------------------------------------
// 6. Refusal messages
// ---------------------------------------------------------------------------

describe("lib/rate-limit.ts refusal messages (MULTI_USER.md 11c)", () => {
  const raw = noComments(read("lib/rate-limit.ts"));

  const evalMessage = /limit:\s*"evaluations",\s*message:\s*`([^`]*)`/.exec(raw)?.[1];
  const globalMessage = /limit:\s*"global",\s*message:\s*"([^"]*)"/.exec(raw)?.[1];

  it("the evaluations message is exactly the contract's text", () => {
    assert.ok(evalMessage, "evaluations refusal message not found");
    assert.equal(
      evalMessage.replace(/\$\{\w+\}/, "${cap}"),
      "You've used today's ${cap} marked answers. The limit resets at midnight UTC.",
    );
  });

  it("the global message is exactly the contract's text", () => {
    assert.equal(globalMessage, "Today's shared limit has been reached. Please try again tomorrow.");
  });

  it("neither message mentions other users or interpolates a shared figure", () => {
    assert.ok(evalMessage && globalMessage, "both messages must be found");
    for (const message of [evalMessage, globalMessage]) {
      assert.doesNotMatch(message, /\b(other|others|users?|everyone|anyone|people|everybody|total|global)\b/i, message);
    }
    // The only interpolation allowed is the caller's own evaluation cap.
    assert.deepEqual(
      [...evalMessage.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]),
      ["evalCap"],
    );
    assert.doesNotMatch(globalMessage, /\$\{/);
  });

  it("the global refusal reports the caller's own figures, never the shared counters", () => {
    const start = raw.indexOf("const globalRefusal");
    assert.ok(start >= 0, "globalRefusal not found");
    const end = raw.indexOf("};", start);
    const text = raw.slice(start, end);
    assert.match(text, /limit:\s*"global"/);
    assert.doesNotMatch(
      text,
      /\b(gEvalCap|gReqCap|gKey|gEvalStart|gReqStart|globalDailyEvalCap|globalDailyRequestCap)\b/,
      "the global refusal must not leak a shared figure",
    );
  });
});
