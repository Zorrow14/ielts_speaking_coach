/**
 * The readers behind the responsive guards, tested on small inputs. If the
 * parser or the length arithmetic silently stopped working, every guard that
 * depends on them would pass for the wrong reason; these pin their behaviour.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classTokens, hasClassToken, isBeforeAfter, lastCompound, loadTokens, stripPseudoClasses, parseCss, resolveVars, scanJsx, splitTopLevel, toPx } from "./responsive-helpers";

describe("parseCss", () => {
  const css = `
    @layer a { /* comment { */
      .x, .y > .z { color: red; padding: 1px 2px }
      @media (hover: hover) {
        .x:hover { background: url("data:image/svg+xml;utf8,<svg/>") }
      }
      @media (a), (b) {
        @media (orientation: landscape) { .q { top: 0 } }
      }
    }
  `;
  const parsed = parseCss(css);

  it("reads declarations without a trailing semicolon and splits selector lists", () => {
    const rule = parsed.rules.find((r) => r.selectors.includes(".x"));
    assert.deepEqual(rule?.selectors, [".x", ".y > .z"]);
    assert.deepEqual(rule?.decls.map((d) => d.prop), ["color", "padding"]);
  });

  it("records the at-rule chain of each rule", () => {
    const hover = parsed.rules.find((r) => r.selectors.includes(".x:hover"));
    assert.deepEqual(hover?.context, ["@layer a", "@media (hover: hover)"]);
    assert.equal(hover?.decls[0].prop, "background", "a ; inside url() must not split the declaration");
  });

  it("records nested at-rules with their ancestors", () => {
    const nested = parsed.atRules.find((a) => a.prelude.includes("orientation"));
    assert.deepEqual(nested?.ancestors, ["@layer a", "@media (a), (b)"]);
  });
});

describe("splitTopLevel", () => {
  it("does not split inside parentheses", () => {
    assert.deepEqual(splitTopLevel(".a:is(.b, .c), .d"), [".a:is(.b, .c)", ".d"]);
  });
});

describe("toPx and resolveVars", () => {
  const tokens = loadTokens();

  it("resolves the tap target and the arithmetic of the old 36px segmented option", () => {
    assert.equal(toPx("var(--tap-min)", tokens), 44);
    assert.equal(toPx("calc(var(--tap-min) - 2 * var(--space-1))", tokens), 36);
  });

  it("evaluates max, min, clamp and rem", () => {
    assert.equal(toPx("max(var(--text-base), 16px)", tokens), 16);
    assert.equal(toPx("max(var(--text-sm), 16px)", tokens), 16);
    assert.equal(toPx("var(--text-sm)", tokens), 14);
    assert.equal(toPx("3.25rem", tokens), 52);
    assert.equal(toPx("clamp(10px, 5px, 20px)", tokens), 10);
    assert.equal(toPx("min(2rem, 20px)", tokens), 20);
  });

  it("returns null for what it cannot resolve instead of guessing", () => {
    assert.equal(toPx("100%", tokens), null);
    assert.equal(toPx("calc(100dvh - 2rem)", tokens), null);
    assert.equal(toPx("env(safe-area-inset-bottom)", tokens), null);
    assert.equal(toPx("auto", tokens), null);
    assert.equal(toPx("var(--does-not-exist)", tokens), null);
  });

  it("uses a var() fallback only when the token is missing", () => {
    assert.equal(resolveVars("var(--nope, 7px)", tokens), "7px");
    assert.equal(resolveVars("var(--tap-min, 7px)", tokens), "44px");
  });
});

describe("scanJsx", () => {
  it("tracks ancestors and ignores generics, comparisons and comments", () => {
    const source = `
      const [x] = useState<Foo>("a");
      // <table className="no">
      /* <table className="no"> */
      function F({ a }: { a: Array<string> }) {
        if (a.length < 3) return null;
        return (
          <div className="table-scroll" role="region">
            <table className="data-table">
              <tbody>{a.map((r) => <tr key={r}><td>Text <b>x</b></td></tr>)}</tbody>
            </table>
            <input className="input" />
          </div>
        );
      }
    `;
    const tags = scanJsx(source);
    const table = tags.filter((t) => t.name === "table");
    assert.equal(table.length, 1, "only the real <table> is a tag");
    assert.ok(table[0].ancestors.some((a) => classTokens(a.attrs).includes("table-scroll")));
    const input = tags.find((t) => t.name === "input");
    assert.equal(input?.kind, "self");
    assert.deepEqual(input?.ancestors.map((a) => a.name), ["div"], "the table was closed before the input");
    assert.ok(tags.some((t) => t.name === "b"), "an inline tag after text is found");
    assert.ok(!tags.some((t) => t.name === "Foo" || t.name === "string"));
  });

  it("reads attributes that contain > inside braces", () => {
    const tags = scanJsx(`const a = <button onClick={() => go(1)} className="button">x</button>;`);
    assert.equal(tags[0].name, "button");
    assert.deepEqual(classTokens(tags[0].attrs), ["button"]);
  });

  it("reads class names out of a template expression", () => {
    assert.deepEqual(classTokens('className={`badge ${tone}`}'), ["badge", "tone"]);
  });
});

describe("selector helpers", () => {
  it("lastCompound ignores combinators inside parentheses", () => {
    assert.equal(lastCompound(".a:has(> .b) .c"), ".c");
    assert.equal(lastCompound(".a:not(.b .c)"), ".a:not(.b .c)");
    assert.equal(lastCompound(".shell:has(> .practice-page__header)"), ".shell:has(> .practice-page__header)");
    assert.equal(lastCompound(".x > .y + .z"), ".z");
  });

  it("stripPseudoClasses removes classes and their arguments but keeps pseudo-elements", () => {
    assert.equal(stripPseudoClasses(".input:focus"), ".input");
    assert.equal(stripPseudoClasses("input:not([type=checkbox]):hover"), "input");
    assert.equal(stripPseudoClasses(".a:has(> .b:not(.c))::before"), ".a::before");
    assert.ok(isBeforeAfter(".a::before"));
    assert.ok(!isBeforeAfter(".a:hover"));
  });

  it("hasClassToken accepts chained and hyphenated variants but not look-alikes", () => {
    assert.ok(hasClassToken(".chip.chip--removable", ".chip"));
    assert.ok(hasClassToken(".button--tiny:not(.x)", ".button"));
    assert.ok(hasClassToken("button.nav__link[aria-current]", ".nav__link"));
    assert.ok(!hasClassToken(".button-row", ".button"));
    assert.ok(!hasClassToken(".button__icon", ".button"));
    assert.ok(!hasClassToken(".shell__header", ".shell"));
  });
});
