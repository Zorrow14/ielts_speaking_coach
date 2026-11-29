/**
 * WCAG AA contrast for the colour tokens, computed from tokens.css itself.
 *
 * tokens.css used to say "checked with a calculator before it was written".
 * This makes the check permanent: change a colour and this fails if any
 * pairing the design uses drops below AA, in either theme.
 *
 * The pairs are the ones the stylesheets actually put together: body and
 * muted text on every surface and soft tint (alerts, notices, badges,
 * the error reference inside an alert), link and status colours on their
 * surfaces and their own tints, and button text on the accent. Text needs
 * 4.5:1 (WCAG 1.4.3). The control border, the focus ring (accent) and the
 * record button (danger) are non-text and need 3:1 (WCAG 1.4.11).
 *
 * Not covered here, deliberately: the chart series colours in
 * components/ProgressCharts.tsx. Three light steps fall below 3:1 against
 * white, which is why the data table under the charts is mandatory.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const CSS = readFileSync(join(process.cwd(), "app", "styles", "tokens.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = CSS.indexOf(selector);
  assert.notEqual(start, -1, `${selector} not found in tokens.css`);
  const body = CSS.slice(start, CSS.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--color-([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2];
  return out;
}

const THEMES = {
  light: block(":root {"),
  dark: block(':root[data-theme="dark"]'),
};

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ["bg", "surface", "surface-2"];
const TINTS = ["accent-soft", "danger-soft", "success-soft", "warning-soft"];

/** Foreground token: the backgrounds it is drawn on. Text, so 4.5:1. */
const TEXT_PAIRS: Record<string, string[]> = {
  text: [...SURFACES, ...TINTS],
  "text-muted": [...SURFACES, ...TINTS],
  accent: [...SURFACES, "accent-soft"],
  "accent-hover": SURFACES,
  danger: [...SURFACES, "danger-soft"],
  success: [...SURFACES, "success-soft"],
  warning: [...SURFACES, "warning-soft"],
  "on-accent": ["accent", "accent-hover"],
};

/** Non-text: control borders, the focus ring, the record button. 3:1. */
const NON_TEXT_PAIRS: Record<string, string[]> = {
  "border-strong": SURFACES,
  accent: SURFACES,
  danger: SURFACES,
};

describe("the contrast formula", () => {
  it("matches the WCAG reference values", () => {
    assert.equal(contrast("#000000", "#ffffff").toFixed(1), "21.0");
    assert.equal(contrast("#777777", "#ffffff").toFixed(2), "4.48");
  });
});

for (const [theme, tokens] of Object.entries(THEMES)) {
  describe(`${theme} theme meets WCAG AA`, () => {
    for (const [pairs, minimum, kind] of [
      [TEXT_PAIRS, 4.5, "text"],
      [NON_TEXT_PAIRS, 3, "non-text"],
    ] as const) {
      for (const [fg, backgrounds] of Object.entries(pairs)) {
        for (const bg of backgrounds) {
          it(`${fg} on ${bg} (${kind}, at least ${minimum}:1)`, () => {
            assert.ok(tokens[fg], `--color-${fg} is not defined in the ${theme} block`);
            assert.ok(tokens[bg], `--color-${bg} is not defined in the ${theme} block`);
            const ratio = contrast(tokens[fg], tokens[bg]);
            assert.ok(
              ratio >= minimum,
              `${theme}: --color-${fg} on --color-${bg} is ${ratio.toFixed(2)}:1, below ${minimum}:1`,
            );
          });
        }
      }
    }
  });
}
