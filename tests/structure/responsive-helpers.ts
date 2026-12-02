/**
 * Shared readers for the responsive guards (RESPONSIVE_PLAN.md section E).
 *
 *   parseCss      a brace-depth parser: every rule with its declarations and the
 *                 chain of at-rules (@media, @container, @layer) it sits inside,
 *                 plus every at-rule with its own ancestors. Comments are stripped
 *                 first. Not a full CSS parser: it understands what these
 *                 stylesheets use (nested at-rules, comma selector lists, url()).
 *   tokens/toPx   resolve var(--x) through tokens.css and evaluate the length
 *                 arithmetic (calc, max, min, clamp, px, rem, em) to pixels.
 *   scanJsx       a small JSX tag scanner that reports every tag with the stack
 *                 of elements around it, so a guard can ask "is this table inside
 *                 a .table-scroll". It is a heuristic (see its comment) and says so.
 *
 * Not tests; the test files import these.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const ROOT = process.cwd();

export function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, exts, out);
    else if (exts.some((ext) => full.endsWith(ext))) out.push(full);
  }
  return out;
}

export function stylesheetPaths(): string[] {
  // Every stylesheet the app could load: app/ (including app/styles and globals.css)
  // and components/. A rule in a new file anywhere there is covered.
  return [...walk(join(ROOT, "app"), [".css"]), ...walk(join(ROOT, "components"), [".css"])];
}

export function tsxPaths(): string[] {
  return [...walk(join(ROOT, "app"), [".tsx"]), ...walk(join(ROOT, "components"), [".tsx"])];
}

export function read(path: string): string {
  return readFileSync(path, "utf8");
}

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

export function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

export type Declaration = { prop: string; value: string };
export type Rule = {
  /** Selectors of a comma list, whitespace-normalised. */
  selectors: string[];
  decls: Declaration[];
  /** Preludes of the enclosing at-rules, outermost first, e.g. "@media (hover: hover)". */
  context: string[];
};
export type AtRule = { name: string; prelude: string; ancestors: string[] };

const BLOCK_AT_RULES = new Set(["media", "container", "layer", "supports", "keyframes", "-webkit-keyframes", "scope", "starting-style"]);

function normaliseSelector(selector: string): string {
  return selector
    .replace(/\s+/g, " ")
    .replace(/\s*([>+~])\s*/g, " $1 ")
    .trim();
}

/** Splits at commas that are not inside (), [] or quotes. */
export function splitTopLevel(text: string, separator = ","): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "(" || ch === "[") {
      depth += 1;
      current += ch;
    } else if (ch === ")" || ch === "]") {
      depth -= 1;
      current += ch;
    } else if (ch === separator && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function parseDeclaration(text: string): Declaration | null {
  const colon = text.indexOf(":");
  if (colon < 1) return null;
  const prop = text.slice(0, colon).trim().toLowerCase();
  const value = text.slice(colon + 1).trim().replace(/\s+/g, " ");
  if (!prop || !value) return null;
  return { prop, value };
}

type Frame = { kind: "at" | "rule" | "skip"; prelude: string; decls: Declaration[] };

export function parseCss(source: string): { rules: Rule[]; atRules: AtRule[] } {
  const text = stripCssComments(source);
  const rules: Rule[] = [];
  const atRules: AtRule[] = [];
  const stack: Frame[] = [];
  const atPreludes = () => stack.filter((f) => f.kind === "at").map((f) => f.prelude);
  let buffer = "";
  let paren = 0;
  let quote: string | null = null;

  for (const ch of text) {
    if (quote) {
      buffer += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buffer += ch;
      continue;
    }
    if (ch === "(") paren += 1;
    if (ch === ")") paren -= 1;
    if (paren > 0) {
      buffer += ch;
      continue;
    }
    if (ch === "{") {
      const prelude = buffer.trim().replace(/\s+/g, " ");
      buffer = "";
      if (prelude.startsWith("@")) {
        const name = prelude.slice(1).split(/[\s(]/, 1)[0].toLowerCase();
        if (BLOCK_AT_RULES.has(name)) {
          atRules.push({ name, prelude, ancestors: atPreludes() });
          stack.push({ kind: "at", prelude, decls: [] });
        } else {
          stack.push({ kind: "skip", prelude, decls: [] });
        }
      } else {
        stack.push({ kind: "rule", prelude, decls: [] });
      }
    } else if (ch === ";") {
      const top = stack[stack.length - 1];
      if (top && top.kind === "rule") {
        const decl = parseDeclaration(buffer);
        if (decl) top.decls.push(decl);
      }
      buffer = "";
    } else if (ch === "}") {
      const top = stack.pop();
      if (top && top.kind === "rule") {
        const decl = parseDeclaration(buffer);
        if (decl) top.decls.push(decl);
        rules.push({
          selectors: splitTopLevel(top.prelude).map(normaliseSelector),
          decls: top.decls,
          context: atPreludes(),
        });
      }
      buffer = "";
    } else {
      buffer += ch;
    }
  }
  return { rules, atRules };
}

export function parseAllStylesheets(): Array<{ file: string; rules: Rule[]; atRules: AtRule[] }> {
  return stylesheetPaths().map((file) => ({ file, ...parseCss(read(file)) }));
}

// ---------------------------------------------------------------------------
// Tokens and lengths
// ---------------------------------------------------------------------------

/** Custom properties from tokens.css; the first definition wins (the light set). */
export function loadTokens(): Map<string, string> {
  const tokens = new Map<string, string>();
  const { rules } = parseCss(read(join(ROOT, "app", "styles", "tokens.css")));
  for (const rule of rules) {
    for (const decl of rule.decls) {
      if (decl.prop.startsWith("--") && !tokens.has(decl.prop)) tokens.set(decl.prop, decl.value);
    }
  }
  return tokens;
}

/** Replaces every var(--x[, fallback]) with its token value, recursively. */
export function resolveVars(value: string, tokens: Map<string, string>, depth = 0): string {
  if (depth > 10) return value;
  const pattern = /var\(\s*(--[\w-]+)\s*(?:,((?:[^()]|\([^()]*\))*))?\)/;
  let current = value;
  for (let guard = 0; guard < 50; guard += 1) {
    const match = pattern.exec(current);
    if (!match) return current;
    const replacement = tokens.get(match[1]) ?? (match[2] !== undefined ? match[2].trim() : null);
    if (replacement === null) return current.replace(match[0], "NaN");
    current = current.replace(match[0], resolveVars(replacement, tokens, depth + 1));
  }
  return current;
}

type Token = { t: "num" | "op" | "(" | ")" | "," | "id"; v: string };

function tokenise(expr: string): Token[] | null {
  const tokens: Token[] = [];
  const re = /\s*(?:(\d*\.?\d+(?:e[+-]?\d+)?)([a-z%]*)|([a-z-]+)(?=\()|([()+\-*/,])|([a-z-]+))/giy;
  let last = 0;
  while (last < expr.length) {
    re.lastIndex = last;
    const m = re.exec(expr);
    if (!m) return expr.slice(last).trim() === "" ? tokens : null;
    last = re.lastIndex;
    if (m[1] !== undefined) {
      const unit = (m[2] ?? "").toLowerCase();
      const n = Number(m[1]);
      if (unit === "" ) tokens.push({ t: "num", v: String(n) });
      else if (unit === "px") tokens.push({ t: "num", v: String(n) });
      else if (unit === "rem" || unit === "em") tokens.push({ t: "num", v: String(n * 16) });
      else return null; // %, vw, dvh, ch ... cannot be resolved to pixels here
    } else if (m[3] !== undefined) {
      tokens.push({ t: "id", v: m[3].toLowerCase() });
    } else if (m[4] !== undefined) {
      tokens.push({ t: m[4] === "(" || m[4] === ")" || m[4] === "," ? (m[4] as "(" | ")" | ",") : "op", v: m[4] });
    } else if (m[5] !== undefined) {
      return null; // a bare keyword (auto, inherit, env ...)
    }
  }
  return tokens;
}

/**
 * Evaluates a length to pixels (rem and em are 16px, matching the default size the
 * plan reasons about). Returns null when it cannot be resolved: a percentage, a
 * viewport unit, env(), a keyword. A caller decides what unresolvable means.
 */
export function toPx(value: string, tokens: Map<string, string>): number | null {
  const resolved = resolveVars(value, tokens);
  if (resolved.includes("NaN")) return null;
  const toks = tokenise(resolved);
  if (!toks || toks.length === 0) return null;
  let pos = 0;
  const peek = () => toks[pos];
  const eat = () => toks[pos++];

  function factor(): number | null {
    const tok = eat();
    if (!tok) return null;
    if (tok.t === "num") return Number(tok.v);
    if (tok.t === "op" && tok.v === "-") {
      const inner = factor();
      return inner === null ? null : -inner;
    }
    if (tok.t === "(") {
      const inner = expression();
      return eat()?.t === ")" ? inner : null;
    }
    if (tok.t === "id") {
      if (eat()?.t !== "(") return null;
      const args: Array<number | null> = [];
      for (;;) {
        args.push(expression());
        const next = eat();
        if (!next) return null;
        if (next.t === ")") break;
        if (next.t !== ",") return null;
      }
      if (args.some((a) => a === null)) return null;
      const nums = args as number[];
      if (tok.v === "calc") return nums[0];
      if (tok.v === "max") return Math.max(...nums);
      if (tok.v === "min") return Math.min(...nums);
      if (tok.v === "clamp" && nums.length === 3) return Math.min(Math.max(nums[0], nums[1]), nums[2]);
      return null;
    }
    return null;
  }
  function term(): number | null {
    let left = factor();
    while (left !== null && peek() && peek().t === "op" && (peek().v === "*" || peek().v === "/")) {
      const op = eat().v;
      const right = factor();
      if (right === null) return null;
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }
  function expression(): number | null {
    let left = term();
    while (left !== null && peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = eat().v;
      const right = term();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  const result = expression();
  return pos === toks.length ? result : null;
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

/** The last compound selector, after the final combinator: ".a .b > .c" -> ".c". */
export function lastCompound(selector: string): string {
  // Split at combinators that are not inside (), so ".a:has(> .b) .c" ends in ".c"
  // and ".a:not(.b .c)" stays one compound.
  let depth = 0;
  let current = "";
  let last = "";
  for (const ch of selector) {
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth -= 1;
    if (depth === 0 && (ch === " " || ch === ">" || ch === "+" || ch === "~")) {
      if (current !== "") last = current;
      current = "";
    } else {
      current += ch;
    }
  }
  return current !== "" ? current : last || selector;
}

/** Removes pseudo-classes, with their balanced (...) arguments: ".a:not(.b):hover" -> ".a". Pseudo-elements stay. */
export function stripPseudoClasses(compound: string): string {
  let out = "";
  for (let i = 0; i < compound.length; i += 1) {
    const ch = compound[i];
    if (ch === ":" && compound[i + 1] !== ":" && compound[i - 1] !== ":") {
      i += 1;
      while (i < compound.length && /[\w-]/.test(compound[i])) i += 1;
      if (compound[i] === "(") {
        let depth = 0;
        for (; i < compound.length; i += 1) {
          if (compound[i] === "(") depth += 1;
          if (compound[i] === ")") {
            depth -= 1;
            if (depth === 0) break;
          }
        }
      } else {
        i -= 1;
      }
      continue;
    }
    out += ch;
  }
  return out;
}

/** True for a compound that ends in ::before or ::after (or the single-colon spelling). */
export function isBeforeAfter(compound: string): boolean {
  return /::?(before|after)$/.test(compound);
}

/** True when `compound` carries the class `name` (".button"), alone, chained or hyphenated by --variant. */
export function hasClassToken(compound: string, name: string, allowVariant = true): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const variant = allowVariant ? "(?:--[\\w-]+)?" : "";
  // The name starts with ".", so any hit is the start of a class: chained classes work.
  return new RegExp(`${escaped}${variant}(?![\\w-])`).test(compound);
}

/** True when a compound carries a pseudo-class or pseudo-element (":hover", "::before"). */
export function hasPseudo(compound: string): boolean {
  return compound.replace(/\[[^\]]*\]/g, "").includes(":");
}

/** Drops attribute selectors and a leading tag: "button.nav__link[aria-current]" -> ".nav__link". */
export function bareClass(compound: string): string {
  return compound.replace(/\[[^\]]*\]/g, "").replace(/^[a-z][a-z0-9]*(?=\.)/, "");
}

// ---------------------------------------------------------------------------
// JSX
// ---------------------------------------------------------------------------

export type OpenElement = { name: string; attrs: string };
export type JsxTag = {
  kind: "open" | "self";
  name: string;
  attrs: string;
  /** Source line, 1-based, for failure messages. */
  line: number;
  /** The elements enclosing this one, outermost first. */
  ancestors: OpenElement[];
};

export function blankComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/^([ \t]*)\/\/.*$/gm, (_m, indent: string) => indent);
}

/**
 * A heuristic JSX scanner, good enough for these files and honest about it.
 *
 * It finds `<Name ...>` and `<Name ... />`, reads attributes with brace and string
 * awareness, and tracks a stack from `</Name>`. A `<` starts a tag only when it is
 * directly followed by a letter and EITHER preceded by whitespace OR by one of
 * ( { } > , ? : = & | ; [ . That rules out generics (`useState<X>`, `Promise<void>`)
 * and comparisons (`a < b`). Limits: a tag glued to a word (`text<b>`) is missed,
 * and a `<` in a template literal could confuse it. Both are absent from this repo,
 * and the unit test for the scanner pins the cases that matter.
 */
export function scanJsx(source: string): JsxTag[] {
  const text = blankComments(source);
  const tags: JsxTag[] = [];
  const stack: OpenElement[] = [];
  const lineAt = (index: number) => text.slice(0, index).split("\n").length;

  let i = 0;
  while (i < text.length) {
    if (text[i] !== "<") {
      i += 1;
      continue;
    }
    const next = text[i + 1] ?? "";
    if (next === "/") {
      const m = /^<\/([A-Za-z][\w.:-]*)?\s*>/.exec(text.slice(i, i + 120));
      if (m) {
        const name = m[1] ?? "";
        for (let s = stack.length - 1; s >= 0; s -= 1) {
          if (stack[s].name === name) {
            stack.length = s;
            break;
          }
        }
        i += m[0].length;
        continue;
      }
      i += 1;
      continue;
    }
    if (next === ">") {
      stack.push({ name: "", attrs: "" });
      i += 2;
      continue;
    }
    if (!/[A-Za-z]/.test(next)) {
      i += 1;
      continue;
    }
    const prev = text[i - 1] ?? "\n";
    if (!(/\s/.test(prev) || "({}>,?:=&|;[.".includes(prev))) {
      i += 1;
      continue;
    }
    const nameMatch = /^<([A-Za-z][\w.:-]*)/.exec(text.slice(i, i + 120));
    if (!nameMatch) {
      i += 1;
      continue;
    }
    const name = nameMatch[1];
    let j = i + nameMatch[0].length;
    let depth = 0;
    let quote: string | null = null;
    let end = -1;
    for (; j < text.length; j += 1) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
      } else if (ch === ">" && depth === 0) {
        end = j;
        break;
      }
    }
    if (end < 0) {
      i += 1;
      continue;
    }
    const self = text[end - 1] === "/";
    const attrs = text.slice(i + nameMatch[0].length, self ? end - 1 : end);
    tags.push({ kind: self ? "self" : "open", name, attrs, line: lineAt(i), ancestors: stack.slice() });
    if (!self) stack.push({ name, attrs });
    i = end + 1;
  }
  return tags;
}

/** Class tokens from a className attribute: literal, or the words inside an expression. */
export function classTokens(attrs: string): string[] {
  const m = /className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([\s\S]*?)\}(?=\s|\/?>|$))/.exec(attrs);
  if (!m) return [];
  const value = m[1] ?? m[2] ?? m[3] ?? "";
  return value.match(/[A-Za-z_][\w-]*/g) ?? [];
}
