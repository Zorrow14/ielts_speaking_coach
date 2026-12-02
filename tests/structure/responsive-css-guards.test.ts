/**
 * Responsive guards that read the stylesheets (RESPONSIVE_PLAN.md section E).
 * Each asserts a property of every rule in every .css under app/ and components/,
 * so a rule added later, in any file, is covered without touching this file.
 *
 *   E1  plain vh needs a dvh/svh twin after it in the same rule
 *   E2  form control font size resolves to at least 16px
 *   E4  the owner's tap-target list never resolves below var(--tap-min)
 *   E6  every sidebar/bottom-bar media query uses the canonical clause set
 *   E7  :hover only inside @media (hover: hover)
 *   E8  .shell padding never drops the safe-area inset
 *
 * The parser and the length arithmetic are in responsive-helpers.ts and are
 * themselves tested in responsive-helpers.test.ts.
 *
 * Known limit, shared by E2 and E4: they read stylesheets and the style={{ }}
 * of TSX (see responsive-tsx-guards.test.ts), not a rendered page. A rule that
 * reaches a control through a selector that names neither its tag nor its
 * class (for example `.card > *`) is not understood. The sweep measures the
 * rendered result.
 */
import assert from "node:assert/strict";
import { basename } from "node:path";
import { describe, it } from "node:test";
import {
  hasClassToken,
  isBeforeAfter,
  lastCompound,
  loadTokens,
  parseAllStylesheets,
  resolveVars,
  splitTopLevel,
  stripPseudoClasses,
  toPx,
  type Rule,
} from "./responsive-helpers";

const tokens = loadTokens();
const sheets = parseAllStylesheets();
const rules: Array<Rule & { file: string }> = sheets.flatMap((sheet) =>
  sheet.rules.map((rule) => ({ ...rule, file: basename(sheet.file) })),
);
const atRules = sheets.flatMap((sheet) => sheet.atRules.map((at) => ({ ...at, file: basename(sheet.file) })));

const where = (rule: Rule & { file: string }) => `${rule.file}: ${rule.selectors.join(", ")}`;
const inContext = (rule: Rule) => (rule.context.length ? ` in ${rule.context.join(" ")}` : "");

/** Query list of an @media prelude, normalised: ["(max-width: 47.99rem)", ...]. */
const queriesOf = (prelude: string) =>
  splitTopLevel(prelude.replace(/^@media\s*/i, "")).map((q) => q.replace(/\s+/g, " ").replace(/\s*:\s*/g, ": ").toLowerCase());

// ---------------------------------------------------------------------------
// E1
// ---------------------------------------------------------------------------

describe("E1: no plain vh without a dvh or svh alternative", () => {
  // "100vh", "50vh" and "-100vh", but not "100dvh", "100svh" or "100lvh" (a letter sits between).
  const PLAIN_VH = /(?<![\w.])\d*\.?\d+vh\b/i;
  const DYNAMIC = /\d(?:dvh|svh)\b/i;

  it("sees the stylesheets", () => {
    assert.ok(rules.length > 200, `parsed only ${rules.length} rules; the parser has lost the stylesheets`);
  });

  it("every plain vh declaration is followed by a dvh/svh declaration of the same property in the same rule", () => {
    const offenders: string[] = [];
    for (const rule of rules) {
      for (const decl of rule.decls) {
        if (!PLAIN_VH.test(decl.value)) continue;
        // The dvh value must come AFTER the vh one: the later declaration wins, so
        // `min-height: 100vh; min-height: 100dvh` is a fallback and the reverse is not.
        const at = rule.decls.indexOf(decl);
        const twin = rule.decls.some((other, index) => index > at && other.prop === decl.prop && DYNAMIC.test(other.value));
        if (!twin) offenders.push(`${where(rule)} { ${decl.prop}: ${decl.value} }`);
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `plain vh follows the iOS Safari toolbar badly. Use dvh (with the vh value first as a fallback if needed):\n${offenders.join("\n")}`,
    );
  });
});

// ---------------------------------------------------------------------------
// E2
// ---------------------------------------------------------------------------

describe("E2: form control font size resolves to at least 16px", () => {
  const CONTROL_TAGS = ["input", "select", "textarea"];
  const FONT_SYSTEM = new Set(["inherit", "initial", "unset", "revert", "revert-layer", "caption", "icon", "menu", "message-box", "small-caption", "status-bar"]);
  const FONT_PREFIX = /^(?:normal|italic|oblique|small-caps|bold|bolder|lighter|\d{3})$/i;

  /**
   * What a rule's selector styles, judged from its last compound whatever
   * pseudo-classes follow: `.input:focus`, `.field input:not([type=checkbox])`,
   * `textarea.notes`, `select.select`, `.input--x` all count. ::before/::after
   * are not controls.
   */
  function controlKind(selector: string): string | null {
    const compound = lastCompound(selector);
    if (isBeforeAfter(compound)) return null;
    const plain = stripPseudoClasses(compound);
    // Radios and checkboxes are not text controls and are never zoomed on focus.
    if (/\[type\s*=\s*["']?(radio|checkbox|hidden)/.test(plain)) return null;
    const tag = /^[a-z][a-z0-9]*/.exec(plain)?.[0];
    if (tag && CONTROL_TAGS.includes(tag)) return tag;
    if (hasClassToken(plain, ".input")) return ".input";
    return null;
  }

  /** The font-size token inside a `font` shorthand, "system" for inherit and friends, or null. */
  function fontShorthandSize(value: string): string | "system" | null {
    const parts = splitTopLevel(resolveVars(value, tokens), " ");
    if (parts.length === 1 && FONT_SYSTEM.has(parts[0].toLowerCase())) return "system";
    const size = parts.find((part) => !FONT_PREFIX.test(part));
    if (!size) return null;
    return size.includes("/") && !size.includes("(") ? size.split("/")[0] : size;
  }

  const covered = new Map<string, number>();
  const violations: string[] = [];
  for (const rule of rules) {
    const kinds = rule.selectors.map(controlKind).filter((k): k is string => k !== null);
    if (kinds.length === 0) continue;
    for (const decl of rule.decls) {
      if (decl.prop !== "font-size" && decl.prop !== "font") continue;
      let sizeText: string | null = decl.value;
      if (decl.prop === "font") {
        const size = fontShorthandSize(decl.value);
        if (size === "system") continue;
        sizeText = size;
      }
      const px = sizeText === null ? null : toPx(sizeText, tokens);
      for (const kind of kinds) {
        if (px === null) {
          violations.push(`${where(rule)}${inContext(rule)} { ${decl.prop}: ${decl.value} } cannot be resolved to pixels`);
        } else if (px < 16) {
          violations.push(`${where(rule)}${inContext(rule)} { ${decl.prop}: ${decl.value} } = ${px}px, below 16px`);
        } else if (decl.prop === "font-size") {
          covered.set(kind, Math.max(covered.get(kind) ?? 0, px));
        }
      }
    }
  }

  it("no rule for input, select, textarea or .input sets a font size below 16px", () => {
    assert.deepEqual(
      violations,
      [],
      `iOS Safari zooms the page when a control under 16px gets focus:\n${violations.join("\n")}`,
    );
  });

  it("input, select, textarea and .input each have a font-size rule that resolves to 16px or more", () => {
    // `.field input, .field select, .field textarea, .input { font-size: max(var(--text-base), 16px) }`
    const missing = [...CONTROL_TAGS, ".input"].filter((kind) => (covered.get(kind) ?? 0) < 16);
    assert.deepEqual(missing, [], `no 16px font-size rule found for: ${missing.join(", ")}`);
  });
});

// ---------------------------------------------------------------------------
// E4
// ---------------------------------------------------------------------------

describe("E4: tap-target rules resolve to at least var(--tap-min)", () => {
  const TAP_MIN = toPx("var(--tap-min)", tokens);
  const MIN_PROPS = ["min-height", "height", "min-block-size", "block-size"];
  const MAX_PROPS = ["max-height", "max-block-size"];
  const WIDTH_PROPS = ["min-width", "width", "min-inline-size", "inline-size"];

  type Target = { name: string; matches: (selector: string) => boolean; needsWidth?: boolean };

  /** The last compound, or null for a ::before/::after (a decoration, not the target). */
  const compoundOf = (selector: string): string | null => {
    const compound = lastCompound(selector);
    return isBeforeAfter(compound) ? null : compound;
  };
  /** The target class anywhere in the last compound: chained, hyphenated, with any pseudo-class after it. */
  const classTarget = (cls: string) => (selector: string) => {
    const compound = compoundOf(selector);
    return compound !== null && hasClassToken(compound, cls);
  };
  /** `ancestorClass tag`: the last compound starts with the tag, the compound before it carries the class. */
  const descendantTarget = (ancestorClass: string, tag: string) => (selector: string) => {
    const compound = compoundOf(selector);
    if (compound === null || !new RegExp(`^${tag}(?![\\w-])`).test(compound)) return false;
    const head = selector.slice(0, selector.length - compound.length).replace(/[\s>+~]+$/, "");
    return head !== "" && hasClassToken(lastCompound(head), ancestorClass);
  };

  const TARGETS: Target[] = [
    { name: ".button and every variant", matches: classTarget(".button") },
    { name: ".icon-button", needsWidth: true, matches: classTarget(".icon-button") },
    { name: ".chip", matches: classTarget(".chip") },
    { name: ".segmented__option span (the hit area)", matches: descendantTarget(".segmented__option", "span") },
    { name: ".disclosure > summary", matches: descendantTarget(".disclosure", "summary") },
    { name: ".nav__link", matches: classTarget(".nav__link") },
    { name: ".nav__tab", matches: classTarget(".nav__tab") },
    { name: ".nav__brand", matches: classTarget(".nav__brand") },
    { name: ".error-ref__code", needsWidth: true, matches: classTarget(".error-ref__code") },
    { name: ".settings-links a", matches: descendantTarget(".settings-links", "a") },
    { name: ".skip-link", matches: classTarget(".skip-link") },
  ];

  /**
   * The only size values a listed target may have that do not resolve to pixels.
   * `.nav__tab { height: 100% }` fills the bottom bar, whose own height is a
   * token (4rem); the same rule's min-height is the tap target. `width: auto`
   * is the initial value and says nothing about size.
   */
  const ALLOWED_UNRESOLVED = (target: Target, prop: string, value: string) =>
    (target.name === ".nav__tab" && prop === "height" && value === "100%") || (prop === "width" && value === "auto");

  it("--tap-min resolves to 44px", () => {
    assert.equal(TAP_MIN, 44);
  });

  for (const target of TARGETS) {
    it(`${target.name}: has a size rule, and no rule anywhere resolves below 44px or cannot be resolved`, () => {
      const found = rules.filter((rule) => rule.selectors.some(target.matches));
      assert.ok(found.length > 0, `no rule at all targets ${target.name}`);

      const problems: string[] = [];
      let atLeastOneHeight = false;
      let atLeastOneWidth = false;
      for (const rule of found) {
        for (const decl of rule.decls) {
          const isHeight = MIN_PROPS.includes(decl.prop);
          const isMax = MAX_PROPS.includes(decl.prop);
          const isWidth = target.needsWidth === true && WIDTH_PROPS.includes(decl.prop);
          if (!isHeight && !isMax && !isWidth) continue;
          const px = toPx(decl.value, tokens);
          const text = `${where(rule)}${inContext(rule)} { ${decl.prop}: ${decl.value} }`;
          if (px === null) {
            // auto, unset, initial, none, fit-content, min-content, revert-layer, %, lh ... all fail.
            if (!ALLOWED_UNRESOLVED(target, decl.prop, decl.value)) problems.push(`${text} cannot be resolved to pixels`);
            continue;
          }
          if (px < (TAP_MIN ?? 44)) problems.push(`${text} = ${px}px`);
          else if (isHeight) atLeastOneHeight = true;
          else if (isWidth) atLeastOneWidth = true;
        }
      }
      assert.deepEqual(problems, [], `below var(--tap-min) (44px), or not provably at least that:\n${problems.join("\n")}`);
      assert.ok(atLeastOneHeight, `${target.name} has no min-height / height / min-block-size that resolves to 44px or more`);
      if (target.needsWidth) assert.ok(atLeastOneWidth, `${target.name} has no width / min-inline-size that resolves to 44px or more`);
    });
  }
});

// ---------------------------------------------------------------------------
// E6
// ---------------------------------------------------------------------------

describe("E6: sidebar and bottom-bar queries use the canonical pair", () => {
  const BOTTOM = ["(max-width: 47.99rem)", "(max-height: 37.99rem)", "(max-height: 607.98px)"];
  const SIDEBAR_CLAUSES = ["(min-width: 48rem)", "(min-height: 38rem)", "(min-height: 608px)"];
  const MENTIONS = /(?<![\d.])(?:48rem|47\.99rem|38rem|37\.99rem|608px|607\.98px)/;
  const PADDING_QUERY = "(min-width: 48rem)";

  const isBottomBlock = (prelude: string) => {
    const queries = queriesOf(prelude);
    return queries.length === BOTTOM.length && BOTTOM.every((q) => queries.includes(q));
  };
  /**
   * Every query of a sidebar block carries the whole triple (the tight and compact
   * bands add a max-height), and none is negated: `not all and (min-width: 48rem)...`
   * would flip the meaning while still containing every clause.
   */
  const isSidebarBlock = (prelude: string) =>
    queriesOf(prelude).every(
      (query) => !/^(?:not|only)\b/.test(query) && SIDEBAR_CLAUSES.every((clause) => query.includes(clause)),
    );
  const isPaddingQuery = (prelude: string) => queriesOf(prelude).join("|") === PADDING_QUERY;

  const medias = atRules.filter((at) => at.name === "media");

  it("finds both canonical blocks, so the guard is not vacuous", () => {
    assert.ok(medias.some((m) => isBottomBlock(m.prelude)), "no canonical bottom-bar @media found");
    assert.ok(medias.some((m) => isSidebarBlock(m.prelude) && MENTIONS.test(m.prelude)), "no canonical sidebar @media found");
  });

  it("no @media uses the wrong 35rem threshold", () => {
    const bad = medias.filter((m) => /(?<![\d.])35rem/.test(m.prelude)).map((m) => `${m.file}: ${m.prelude}`);
    assert.deepEqual(bad, []);
  });

  it("any @media that mentions a nav threshold carries the full clause set for its side", () => {
    const offenders: string[] = [];
    for (const media of medias) {
      if (!MENTIONS.test(media.prelude)) continue;
      if (isBottomBlock(media.prelude) || isSidebarBlock(media.prelude)) continue;
      // The one documented exception: shell.css pads the page at 48rem without choosing a layout.
      if (media.file === "shell.css" && isPaddingQuery(media.prelude)) continue;
      offenders.push(`${media.file}: ${media.prelude}`);
    }
    assert.deepEqual(
      offenders,
      [],
      `these queries could pick a layout without the canonical pair (48rem wide AND 38rem tall AND 608px tall; bottom bar is the OR of the three complements; no not/only):\n${offenders.join("\n")}`,
    );
  });

  it("the shell.css (min-width: 48rem) exception holds only .shell rules that set --shell-pad and padding-block*", () => {
    const inside = rules.filter((rule) => rule.file === "shell.css" && rule.context.some((c) => isPaddingQuery(c)));
    assert.ok(inside.length > 0, "the 48rem padding block is gone; remove the exception from this guard too");
    const offenders: string[] = [];
    for (const rule of inside) {
      if (rule.selectors.length !== 1 || rule.selectors[0] !== ".shell") offenders.push(`${where(rule)} (selector)`);
      for (const decl of rule.decls) {
        if (decl.prop !== "--shell-pad" && !decl.prop.startsWith("padding-block")) {
          offenders.push(`${where(rule)} { ${decl.prop}: ${decl.value} }`);
        }
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `a bare (min-width: 48rem) query is allowed only for the page padding, because it does not carry the height clauses:\n${offenders.join("\n")}`,
    );
  });

  it("every @media that mentions orientation or aspect-ratio sits inside the canonical bottom-bar block", () => {
    const offenders = medias
      .filter((m) => /orientation|aspect-ratio/i.test(m.prelude))
      .filter((m) => !m.ancestors.some((a) => isBottomBlock(a)))
      .map((m) => `${m.file}: ${m.prelude}`);
    assert.deepEqual(
      offenders,
      [],
      `an orientation or aspect-ratio query outside the bottom-bar block can disagree with the nav about the layout:\n${offenders.join("\n")}`,
    );
  });
});

// ---------------------------------------------------------------------------
// E7
// ---------------------------------------------------------------------------

describe("E7: :hover only inside @media (hover: hover)", () => {
  /**
   * A block counts only when EVERY query in its comma list requires hover, and
   * none is negated. `@media (hover: hover), (pointer: coarse)` also matches a
   * touch screen; `@media not all and (hover: hover)` matches the opposite.
   */
  const isHoverBlock = (prelude: string) => {
    if (!/^@media/i.test(prelude)) return false;
    const queries = queriesOf(prelude);
    return queries.length > 0 && queries.every((q) => q.includes("(hover: hover)") && !/^not\b/.test(q));
  };

  it("every rule with :hover in its selector sits in a (hover: hover) block", () => {
    const hoverRules = rules.filter((rule) => rule.selectors.some((s) => s.includes(":hover")));
    assert.ok(hoverRules.length > 5, "found almost no :hover rules; the parser is probably broken");
    const offenders = hoverRules.filter((rule) => !rule.context.some(isHoverBlock)).map((rule) => `${where(rule)}${inContext(rule)}`);
    assert.deepEqual(
      offenders,
      [],
      `a bare :hover sticks after a tap on touch screens. Wrap it in @media (hover: hover) alone:\n${offenders.join("\n")}`,
    );
  });
});

// ---------------------------------------------------------------------------
// E8
// ---------------------------------------------------------------------------

describe("E8: .shell padding keeps the safe-area inset", () => {
  /**
   * Every rule whose last compound is .shell or a variant, whatever follows:
   * `.shell`, `.shell--data`, `.shell.x`, `.shell:has(> .x)`. Horizontal padding
   * is only allowed as padding-left / padding-right (or the -inline-start / -end
   * longhands) with the MATCHING env() inset. The padding and padding-inline
   * shorthands are forbidden: they replace both sides at once. padding-block*
   * is free. Left/right here are the physical sides; the app is left-to-right.
   */
  const isShell = (selector: string) => {
    const compound = lastCompound(selector);
    return !isBeforeAfter(compound) && hasClassToken(compound, ".shell");
  };
  const shellRules = rules.filter((rule) => rule.selectors.some(isShell));
  const INSET: Record<string, string> = {
    "padding-left": "safe-area-inset-left",
    "padding-inline-start": "safe-area-inset-left",
    "padding-right": "safe-area-inset-right",
    "padding-inline-end": "safe-area-inset-right",
  };

  it("finds the .shell rules, including one that is not a bare .shell", () => {
    assert.ok(shellRules.some((r) => r.selectors.includes(".shell")));
    assert.ok(shellRules.length >= 3, `only ${shellRules.length} .shell rules found`);
  });

  it("no .shell rule uses a padding shorthand or a side without its own env(safe-area-inset-*)", () => {
    const offenders: string[] = [];
    for (const rule of shellRules) {
      for (const decl of rule.decls) {
        const text = `${where(rule)}${inContext(rule)} { ${decl.prop}: ${decl.value} }`;
        if (decl.prop === "padding" || decl.prop === "padding-inline") {
          offenders.push(`${text} (shorthand)`);
        } else if (INSET[decl.prop] && !decl.value.includes(INSET[decl.prop])) {
          offenders.push(`${text} (needs ${INSET[decl.prop]})`);
        }
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `a padding rule on .shell can replace the notch inset (Stage 2 G1). Use padding-block, or keep the matching env(safe-area-inset-left/right):\n${offenders.join("\n")}`,
    );
  });

  it("the left and right inset are both applied by some .shell rule", () => {
    const has = (prop: string, inset: string) =>
      shellRules.some((rule) => rule.decls.some((d) => d.prop === prop && d.value.includes(`env(${inset}`)));
    assert.ok(has("padding-left", "safe-area-inset-left"), ".shell has no padding-left using env(safe-area-inset-left)");
    assert.ok(has("padding-right", "safe-area-inset-right"), ".shell has no padding-right using env(safe-area-inset-right)");
  });
});
