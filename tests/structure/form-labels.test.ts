/**
 * Every visible form control has a programmatic label (WCAG 1.3.1 / 4.1.2):
 * a <label htmlFor> matching its id, an enclosing <label>, or aria-label /
 * aria-labelledby. A placeholder is not a label.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const FILES = [...walk(join(ROOT, "components")), ...walk(join(ROOT, "app"))];

type Control = { file: string; line: number; tag: string; how: string | null };

function controls(): Control[] {
  const found: Control[] = [];
  for (const file of FILES) {
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/<(input|select|textarea)\b([^>]*?)\/?>/g)) {
      const [, tag, attrs] = m;
      if (/type="hidden"/.test(attrs)) continue;
      const before = source.slice(0, m.index);
      const wrapped = before.lastIndexOf("<label") > before.lastIndexOf("</label>");
      const id = attrs.match(/\bid=(\{[^}]*\}|"[^"]*")/)?.[1];
      const how = /aria-label(ledby)?=/.test(attrs)
        ? "aria"
        : wrapped
          ? "wrapped"
          : id && source.includes(`htmlFor=${id}`)
            ? "htmlFor"
            : null;
      found.push({
        file: relative(ROOT, file).replace(/\\/g, "/"),
        line: before.split("\n").length,
        tag,
        how,
      });
    }
  }
  return found;
}

describe("every form control has a label", () => {
  const all = controls();

  it("found the forms", () => {
    assert.ok(all.length >= 10, `only ${all.length} controls found`);
  });

  it("none is unlabelled", () => {
    const missing = all.filter((c) => c.how === null).map((c) => `${c.file}:${c.line} <${c.tag}>`);
    assert.deepEqual(missing, [], `unlabelled controls: ${missing.join(", ")}`);
  });
});
