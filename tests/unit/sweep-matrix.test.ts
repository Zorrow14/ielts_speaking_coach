/**
 * The sweep's cell and browser selection (scripts/sweep/matrix.ts). A wrong
 * matrix would quietly measure the wrong thing, so the plan's numbers are
 * pinned here: changing a width, a probe height or the zoom arithmetic fails.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HEIGHT_PROBES,
  MATRIX_WIDTHS,
  PUBLIC_ROUTES,
  allCells,
  normaliseTarget,
  parseBrowsers,
  parseCells,
  parseLargeFonts,
  subsetCells,
  zoomCells,
} from "../../scripts/sweep/matrix";

describe("the plan's matrix", () => {
  it("has the twelve widths of RESPONSIVE_PLAN.md section A at height 800", () => {
    assert.deepEqual([...MATRIX_WIDTHS], [320, 360, 390, 430, 600, 768, 820, 1024, 1280, 1440, 1920, 2560]);
    const result = parseCells("matrix");
    assert.ok(result.ok);
    if (result.ok) {
      assert.equal(result.cells.length, 12);
      assert.ok(result.cells.every((cell) => cell.height === 800));
    }
  });

  it("has the sidebar height probes, including the 607/608 edge", () => {
    assert.deepEqual([...HEIGHT_PROBES], [600, 607, 608, 640, 704, 768, 900]);
  });

  it("emulates zoom as half and quarter CSS sizes", () => {
    const cells = zoomCells();
    assert.deepEqual(
      cells.map((c) => [c.id, c.width, c.height, c.zoom]),
      [
        ["z200-1280", 640, 400, 200],
        ["z200-1024", 512, 400, 200],
        ["z200-768", 384, 400, 200],
        ["z200-640", 320, 400, 200],
        ["z400-1280", 320, 200, 400],
      ],
    );
  });

  it("includes both phone landscape sizes and the dock-criterion sizes", () => {
    const ids = allCells().map((c) => c.id);
    for (const id of ["844x390", "667x375", "320x568", "320x460", "360x640"]) {
      assert.ok(ids.includes(id), id);
    }
    assert.equal(new Set(ids).size, ids.length, "cell ids must be unique");
  });

  it("lists the seven public routes and nothing else", () => {
    assert.deepEqual([...PUBLIC_ROUTES], ["/login", "/signup", "/verify", "/reset", "/reset/confirm", "/privacy", "/terms"]);
  });
});

describe("parseCells", () => {
  it("defaults to everything", () => {
    const result = parseCells(undefined);
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.cells.length, allCells().length);
  });

  it("takes literal sizes, ids and groups, de-duplicated", () => {
    const result = parseCells("390x844, 844x390, z200-1280, 390x844, landscape");
    assert.ok(result.ok);
    if (result.ok) {
      assert.deepEqual(
        result.cells.map((c) => c.id),
        ["390x844", "844x390", "z200-1280", "667x375"],
      );
    }
  });

  it("rejects an unknown token instead of dropping it", () => {
    for (const spec of ["bogus", "390", "390x", "x844", "320x800,nope", "50x50", "99999x800", "1e3x800"]) {
      const result = parseCells(spec);
      assert.equal(result.ok, false, spec);
    }
  });

  it("rejects an empty selection made of separators", () => {
    assert.equal(parseCells(",,").ok, false);
  });
});

describe("subsetCells and browsers", () => {
  it("keeps 320, 390, 768, 1280 at 800 and 844x390 for WebKit and Firefox", () => {
    const subset = subsetCells(allCells()).map((c) => c.id);
    assert.deepEqual(subset, ["320x800", "390x800", "768x800", "1280x800", "844x390"]);
  });

  it("defaults to Chromium and rejects an unknown browser", () => {
    const def = parseBrowsers(undefined);
    assert.ok(def.ok);
    if (def.ok) assert.deepEqual(def.browsers, ["chromium"]);
    assert.equal(parseBrowsers("chromium,safari").ok, false);
    const all = parseBrowsers("chromium,webkit,firefox,webkit");
    assert.ok(all.ok);
    if (all.ok) assert.deepEqual(all.browsers, ["chromium", "webkit", "firefox"]);
  });

  it("accepts only the two large font sizes the plan names", () => {
    const ok = parseLargeFonts("20,24,20");
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual(ok.sizes, [20, 24]);
    for (const spec of ["18", "30", "abc", "20,99"]) assert.equal(parseLargeFonts(spec).ok, false, spec);
    const none = parseLargeFonts(undefined);
    assert.ok(none.ok);
    if (none.ok) assert.deepEqual(none.sizes, []);
  });
});

describe("normaliseTarget", () => {
  it("accepts public routes with or without the leading slash", () => {
    assert.deepEqual(normaliseTarget("/login"), { ok: true, name: "/login" });
    assert.deepEqual(normaliseTarget("login"), { ok: true, name: "/login" });
    assert.deepEqual(normaliseTarget("reset/confirm"), { ok: true, name: "/reset/confirm" });
  });

  it("leaves fixture names alone", () => {
    assert.deepEqual(normaliseTarget("home"), { ok: true, name: "home" });
  });

  it("refuses what Git Bash makes of /login, and says how to fix it", () => {
    for (const raw of ["C:/Program Files/Git/login", "C:\\Program Files\\Git\\login", "d:/x"]) {
      const result = normaliseTarget(raw);
      assert.equal(result.ok, false, raw);
      if (!result.ok) assert.match(result.error, /MSYS_NO_PATHCONV=1/);
    }
  });
});
