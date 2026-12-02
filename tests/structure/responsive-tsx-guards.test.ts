/**
 * Responsive guards that read the TSX (RESPONSIVE_PLAN.md section E).
 *
 *   E1  no plain vh in inline styles
 *   E2  every text control carries .input or sits in a .field
 *   E3  nothing blocks pinch zoom
 *   E5  every <table> sits in a keyboard-reachable .table-scroll region
 *
 * They scan every .tsx under app/ and components/, so a file added later is
 * covered. The JSX scanner is a heuristic, described in responsive-helpers.ts.
 */
import assert from "node:assert/strict";
import { relative } from "node:path";
import { describe, it } from "node:test";
import { ROOT, blankComments, classTokens, read, scanJsx, tsxPaths, walk } from "./responsive-helpers";
import { join } from "node:path";

const files = tsxPaths().map((file) => ({ file, rel: relative(ROOT, file).split("\\").join("/"), source: read(file) }));

// ---------------------------------------------------------------------------
// E1 (inline styles)
// ---------------------------------------------------------------------------

describe("E1: no plain vh in TSX", () => {
  it("no inline style or string uses a plain vh unit", () => {
    const offenders: string[] = [];
    for (const { rel, source } of files) {
      const lines = blankComments(source).split("\n");
      lines.forEach((line, index) => {
        // 100vh, 50vh, -100vh; not 100dvh / 100svh (a letter sits before "vh").
        if (/(?<![\w.])\d*\.?\d+vh\b/i.test(line)) offenders.push(`${rel}:${index + 1}`);
      });
    }
    assert.deepEqual(offenders, [], `use dvh or svh, not vh, in inline styles:\n${offenders.join("\n")}`);
  });
});

// ---------------------------------------------------------------------------
// E2 (markup)
// ---------------------------------------------------------------------------

describe("E2: every text control is styled by .input or .field", () => {
  /*
   * The approximation: the stylesheet gives 16px to `.input` and to
   * `.field input|select|textarea`. A control in TSX is accepted when its own
   * className has the token `input`, or any element enclosing it has a className
   * token `field` (or `field--...`). That follows the JSX nesting, not the
   * rendered DOM, so a control wrapped by a component that adds the class is
   * not understood; none exist today. Radios, checkboxes and hidden inputs are
   * skipped when their type is a string literal.
   */
  const CONTROLS = new Set(["input", "select", "textarea"]);

  it("finds the controls, so the scanner is not vacuous", () => {
    const count = files.flatMap((f) => scanJsx(f.source)).filter((t) => CONTROLS.has(t.name)).length;
    assert.ok(count >= 10, `scanner found only ${count} controls`);
  });

  it("each non-hidden, non-radio, non-checkbox control carries .input or sits in a .field", () => {
    const offenders: string[] = [];
    for (const { rel, source } of files) {
      for (const tag of scanJsx(source)) {
        if (!CONTROLS.has(tag.name)) continue;
        if (/\btype\s*=\s*"(?:hidden|radio|checkbox)"/.test(tag.attrs)) continue;
        const own = classTokens(tag.attrs).includes("input");
        const inField = tag.ancestors.some((a) =>
          classTokens(a.attrs).some((token) => token === "field" || token.startsWith("field--")),
        );
        if (!own && !inField) offenders.push(`${rel}:${tag.line} <${tag.name}>`);
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `these controls get no 16px font-size rule, so iOS Safari would zoom on focus. Give them className="input" or put them in a .field:\n${offenders.join("\n")}`,
    );
  });
});

// ---------------------------------------------------------------------------
// E2 / E4 (inline styles)
// ---------------------------------------------------------------------------

describe("E2/E4: no inline style sets the size of a control or a listed tap target", () => {
  /*
   * An inline style beats every stylesheet rule, so it could shrink a control
   * below 16px text or 44px height without the CSS guards seeing it. Checked on
   * the controls and on any element carrying one of the listed classes. Limit:
   * only a literal style={{ ... }} on the tag itself is read; a style object built
   * elsewhere and passed in is not.
   */
  const CONTROLS = new Set(["input", "select", "textarea"]);
  const LISTED = [
    "button",
    "icon-button",
    "chip",
    "segmented__option",
    "nav__link",
    "nav__tab",
    "nav__brand",
    "error-ref__code",
    "skip-link",
  ];
  const SIZE_KEY = /["']?(fontSize|font-size|font|minHeight|min-height|height|blockSize|minBlockSize|maxHeight|maxBlockSize)["']?\s*:/;

  it("none does", () => {
    const offenders: string[] = [];
    for (const { rel, source } of files) {
      for (const tag of scanJsx(source)) {
        const tokens = classTokens(tag.attrs).map((t) => t.replace(/--[\w-]+$/, ""));
        const relevant = CONTROLS.has(tag.name) || tokens.some((t) => LISTED.includes(t));
        if (!relevant) continue;
        const style = /\bstyle\s*=\s*\{\{([^}]*)\}\}/.exec(tag.attrs);
        if (style && SIZE_KEY.test(style[1])) offenders.push(`${rel}:${tag.line} <${tag.name}>`);
      }
    }
    assert.deepEqual(offenders, [], `an inline style overrides the stylesheet's 16px / 44px rules:\n${offenders.join("\n")}`);
  });
});

// ---------------------------------------------------------------------------
// E3
// ---------------------------------------------------------------------------

describe("E3: the viewport never blocks zoom", () => {
  const BLOCKERS = /maximum-?scale|user-?scalable/i;

  it("generateViewport in app/layout.tsx sets width and initialScale and nothing that blocks zoom", () => {
    const layout = blankComments(read(join(ROOT, "app", "layout.tsx")));
    const start = layout.indexOf("generateViewport");
    assert.ok(start >= 0, "app/layout.tsx no longer defines generateViewport");
    // layout.tsx is CRLF on Windows checkouts, so the closing brace may follow \r\n.
    const end = layout.slice(start).search(/\r?\n\}\r?\n/);
    assert.ok(end > 0, "could not find the end of generateViewport");
    const body = layout.slice(start, start + end);
    assert.match(body, /width:\s*"device-width"/);
    assert.match(body, /initialScale:\s*1\b/);
    assert.doesNotMatch(body, BLOCKERS, "generateViewport blocks zoom");
  });

  it("app/global-error.tsx has a viewport meta that does not block zoom", () => {
    const source = blankComments(read(join(ROOT, "app", "global-error.tsx")));
    const meta = /<meta[^>]*name="viewport"[^>]*>/.exec(source);
    assert.ok(meta, "global-error.tsx has no viewport meta (it replaces the layout, so it needs its own)");
    assert.doesNotMatch(meta[0], BLOCKERS);
  });

  it("nothing in app/, components/, lib/ or next.config.ts mentions maximum-scale, user-scalable, maximumScale or userScalable outside a comment", () => {
    const offenders: string[] = [];
    const all = [
      ...walk(join(ROOT, "app"), [".ts", ".tsx", ".html"]),
      ...walk(join(ROOT, "components"), [".ts", ".tsx"]),
      ...walk(join(ROOT, "lib"), [".ts", ".tsx"]),
      join(ROOT, "next.config.ts"),
    ];
    for (const file of all) {
      const lines = blankComments(read(file)).split("\n");
      lines.forEach((line, index) => {
        if (BLOCKERS.test(line)) offenders.push(`${relative(ROOT, file).split("\\").join("/")}:${index + 1}`);
      });
    }
    assert.deepEqual(offenders, [], `pinch zoom must stay available:\n${offenders.join("\n")}`);
  });
});

// ---------------------------------------------------------------------------
// E5
// ---------------------------------------------------------------------------

describe("E5: every table has a keyboard-reachable scroll container", () => {
  const isScroll = (attrs: string) => classTokens(attrs).includes("table-scroll");
  /** A label that is a non-blank string literal, or any expression other than an empty string. */
  const hasLabel = (attrs: string) =>
    /\baria-label\s*=\s*(?:"\s*[^"\s][^"]*"|'\s*[^'\s][^']*'|\{(?!\s*(?:""|''|``)\s*\})[^}]+\})/.test(attrs);

  it("finds the tables, so the scanner is not vacuous", () => {
    const count = files.flatMap((f) => scanJsx(f.source)).filter((t) => t.name === "table").length;
    assert.ok(count >= 5, `scanner found only ${count} tables`);
  });

  it("each <table> sits directly in an element with className table-scroll (fragments aside)", () => {
    const offenders: string[] = [];
    for (const { rel, source } of files) {
      for (const tag of scanJsx(source)) {
        if (tag.name !== "table") continue;
        // The NEAREST real element: a wrapper div between the table and the scroll
        // container would let the table escape the container's width.
        const parent = [...tag.ancestors].reverse().find((a) => a.name !== "");
        if (!parent || !isScroll(parent.attrs)) offenders.push(`${rel}:${tag.line}`);
      }
    }
    assert.deepEqual(offenders, [], `a wide table needs <div className="table-scroll"> around it:\n${offenders.join("\n")}`);
  });

  it('each table-scroll element has role="region", tabIndex={0} and a non-empty aria-label', () => {
    const offenders: string[] = [];
    let seen = 0;
    for (const { rel, source } of files) {
      for (const tag of scanJsx(source)) {
        if (!isScroll(tag.attrs)) continue;
        seen += 1;
        const problems: string[] = [];
        if (!/\brole\s*=\s*"region"/.test(tag.attrs)) problems.push('role="region"');
        if (!/\btabIndex\s*=\s*\{0\}/.test(tag.attrs)) problems.push("tabIndex={0}");
        if (!hasLabel(tag.attrs)) problems.push("a non-empty aria-label");
        if (problems.length > 0) offenders.push(`${rel}:${tag.line} is missing ${problems.join(", ")}`);
      }
    }
    assert.ok(seen >= 5, `scanner found only ${seen} table-scroll elements`);
    assert.deepEqual(
      offenders,
      [],
      `a scrollable region must be focusable and named, or a keyboard user cannot scroll it:\n${offenders.join("\n")}`,
    );
  });
});
