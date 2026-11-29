/**
 * Every class name written in TSX must be defined in a stylesheet.
 *
 * A className that no rule matches is either a typo (the element silently
 * loses its styling) or a dead hook that misleads the next reader into
 * thinking it does something. The Stage 1-2 redesign left five of these
 * behind; this test is what keeps the count at zero.
 *
 * What counts as "used": static tokens in className="...", in string
 * literals inside className={...}, and the literal parts of a template
 * literal there. A token glued to a ${...} interpolation (for example
 * `compare__group--${tone}`) is a dynamic prefix and is skipped, because its
 * full name only exists at runtime. Each prefix that is meant to be dynamic is
 * listed in DYNAMIC_PREFIXES, so a new one is a deliberate decision.
 *
 * Source-reading, so it is coarse: a class built in a variable outside the
 * attribute is not seen. That is accepted; the point is to catch the common
 * case, a literal class name with no rule behind it.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();

function walk(dir: string, ext: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, ext, out);
    else if (full.endsWith(ext)) out.push(full);
  }
  return out;
}

/**
 * Class names that are deliberately not in a stylesheet. Each needs a reason.
 * Empty today: every former JS hook has been removed or given a rule.
 */
const ALLOWLIST: Record<string, string> = {};

/**
 * Prefixes completed at runtime with a ${...} suffix. The completed names must
 * still be defined; see the test below that checks each known suffix.
 */
const DYNAMIC_PREFIXES = ["compare__group--", "status--"];

function cssClasses(): Set<string> {
  const names = new Set<string>();
  for (const file of walk(join(ROOT, "app"), ".css")) {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
    for (const match of css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) names.add(match[1]);
  }
  return names;
}

/** The text of every className={...} expression, braces balanced. */
function classExpressions(source: string): string[] {
  const found: string[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf("className={", from);
    if (at === -1) break;
    let depth = 0;
    let i = at + "className=".length;
    for (; i < source.length; i += 1) {
      if (source[i] === "{") depth += 1;
      else if (source[i] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    found.push(source.slice(at + "className={".length, i));
    from = i;
  }
  return found;
}

/** String literals in an expression, minus the operands of a comparison. */
function classStrings(expression: string): string[] {
  const withoutComparisons = expression
    .replace(/(?:===|!==|==|!=)\s*("[^"]*"|'[^']*')/g, " ")
    .replace(/("[^"]*"|'[^']*')\s*(?:===|!==|==|!=)/g, " ");
  return [...withoutComparisons.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
}

/**
 * Splits a className template literal into complete tokens and dynamic
 * prefixes. `chip${active ? " chip--active" : ""}` is two complete tokens:
 * every string the interpolation can produce starts with a space (or is
 * empty), so "chip" ends where the literal ends. `compare__group--${tone}` is
 * a prefix: the interpolation continues the same token.
 */
export function parseTemplate(template: string): { tokens: string[]; prefixes: string[] } {
  const tokens: string[] = [];
  const prefixes: string[] = [];
  const parts = template.split(/\$\{([^}]*)\}/);
  // parts alternates literal, expression, literal, expression, ...
  for (let i = 0; i < parts.length; i += 2) {
    let literal = parts[i];
    const next = parts[i + 1];
    if (next !== undefined) {
      const strings = classStrings(next);
      const separate = strings.length > 0 && strings.every((s) => s === "" || /^\s/.test(s));
      if (separate) {
        for (const s of strings) tokens.push(...s.split(/\s+/).filter(Boolean));
      } else if (/\S$/.test(literal)) {
        // A glued token continued by the interpolation: a dynamic prefix.
        const glued = literal.match(/(\S+)$/)?.[1] ?? "";
        prefixes.push(glued);
        literal = literal.slice(0, literal.length - glued.length);
      }
    }
    if (i > 0 && /^\S/.test(literal) && parts[i - 1] !== undefined) {
      // A literal glued after an interpolation is a dynamic suffix; skip it.
      const previous = classStrings(parts[i - 1]);
      const separate = previous.length > 0 && previous.every((s) => s === "" || /^\s/.test(s));
      if (!separate) literal = literal.replace(/^\S+/, "");
    }
    tokens.push(...literal.split(/\s+/).filter(Boolean));
  }
  return { tokens, prefixes };
}

/** Static class tokens used in one TSX file. */
export function usedClasses(source: string): string[] {
  const tokens: string[] = [];
  const add = (text: string) => {
    for (const token of text.split(/\s+/)) if (token) tokens.push(token);
  };

  for (const match of source.matchAll(/className="([^"]*)"/g)) add(match[1]);

  for (const expression of classExpressions(source)) {
    const templates = [...expression.matchAll(/`([^`]*)`/g)].map((m) => m[1]);
    const outside = expression.replace(/`[^`]*`/g, " ");
    for (const text of classStrings(outside)) add(text);
    for (const template of templates) tokens.push(...parseTemplate(template).tokens);
  }
  return tokens.filter((token) => /^-?[_a-zA-Z][\w-]*$/.test(token));
}

/** Dynamic prefixes used in one TSX file. */
function usedPrefixes(source: string): string[] {
  return classExpressions(source).flatMap((expression) =>
    [...expression.matchAll(/`([^`]*)`/g)].flatMap((m) => parseTemplate(m[1]).prefixes),
  );
}

const TSX = [...walk(join(ROOT, "components"), ".tsx"), ...walk(join(ROOT, "app"), ".tsx")];
const DEFINED = cssClasses();

describe("the class-name scanner itself", () => {
  it("sees plain, conditional and template class names", () => {
    const used = usedClasses(
      `<p className="a b" /><p className={on ? "c" : "d"} /><p className={\`e\${x ? " f" : ""}\`} />`,
    );
    assert.deepEqual(used.sort(), ["a", "b", "c", "d", "e", "f"]);
  });

  it("does not mistake a comparison operand for a class", () => {
    assert.deepEqual(usedClasses(`<tr className={key === "overallCore" ? "row" : undefined} />`), ["row"]);
  });

  it("treats a glued interpolation as a dynamic prefix, not a token", () => {
    assert.deepEqual(parseTemplate("group group--${tone}"), { tokens: ["group"], prefixes: ["group--"] });
    assert.deepEqual(parseTemplate("badge ${TONE[x]}"), { tokens: ["badge"], prefixes: [] });
  });

  it("would catch a typo", () => {
    const [typo] = usedClasses(`<div className="practise-page" />`);
    assert.equal(typo, "practise-page");
    assert.equal(DEFINED.has(typo), false);
  });
});

describe("class names used in TSX are defined in CSS", () => {
  it("found the stylesheets and the components", () => {
    assert.ok(DEFINED.size > 100, `only ${DEFINED.size} classes found in app/**/*.css`);
    assert.ok(TSX.length > 20);
  });

  for (const file of TSX) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    it(`${rel} uses no undefined class`, () => {
      const missing = [...new Set(usedClasses(readFileSync(file, "utf8")))].filter(
        (name) => !DEFINED.has(name) && !(name in ALLOWLIST),
      );
      assert.deepEqual(missing, [], `${rel}: no stylesheet defines ${missing.join(", ")}`);
    });
  }

  it("every dynamic prefix in use is listed, so a new one is a decision", () => {
    const prefixes = new Set<string>();
    for (const file of TSX) {
      for (const prefix of usedPrefixes(readFileSync(file, "utf8"))) prefixes.add(prefix);
    }
    const unlisted = [...prefixes].filter((p) => !DYNAMIC_PREFIXES.includes(p));
    assert.deepEqual(unlisted, [], `unlisted dynamic class prefixes: ${unlisted.join(", ")}`);
  });

  it("each listed dynamic prefix has at least one defined completion", () => {
    for (const prefix of DYNAMIC_PREFIXES) {
      assert.ok(
        [...DEFINED].some((name) => name.startsWith(prefix) && name.length > prefix.length),
        `no stylesheet defines any ${prefix}* class`,
      );
    }
  });
});
