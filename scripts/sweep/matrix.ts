/**
 * The device matrix for `npm run sweep` (RESPONSIVE_PLAN.md section A), as data
 * and two small pure parsers, so `--cells` and `--browsers` are testable.
 *
 * A cell is a viewport plus a group. `--cells` accepts a comma list of:
 *
 *   a group name        matrix | heights | landscape | dock | zoom | all
 *   a literal size      390x844  (any WIDTHxHEIGHT, group "custom")
 *   a cell id           z200-1280, h608
 *
 * Plain TypeScript, no imports, so it runs on Node's type stripping and is also
 * compiled by tsconfig.tests.json.
 */

export type CellGroup = "matrix" | "heights" | "landscape" | "dock" | "zoom" | "custom";

export type Cell = {
  id: string;
  width: number;
  height: number;
  group: CellGroup;
  /** Zoom cells emulate browser zoom as a smaller CSS viewport (plan A6). */
  zoom?: 200 | 400;
};

export const MATRIX_WIDTHS = [320, 360, 390, 430, 600, 768, 820, 1024, 1280, 1440, 1920, 2560] as const;
export const MATRIX_HEIGHT = 800;
/** Heights for the sidebar band edges (plan A8). 600 must be the bottom bar. */
export const HEIGHT_PROBES = [600, 607, 608, 640, 704, 768, 900] as const;
export const HEIGHT_PROBE_WIDTH = 1024;
export const LANDSCAPE: ReadonlyArray<readonly [number, number]> = [
  [844, 390],
  [667, 375],
];
/** The viewports at which the A10 dock criterion is a pass or fail. */
export const DOCK_SIZES: ReadonlyArray<readonly [number, number]> = [
  [844, 390],
  [667, 375],
  [320, 568],
  [320, 460],
  [360, 640],
];
/** Half the CSS size (plan A6): 1280 -> 640 and so on, at half of 800. */
export const ZOOM_200: ReadonlyArray<readonly [number, number]> = [
  [640, 400],
  [512, 400],
  [384, 400],
  [320, 400],
];
/** 400%: 1280 -> 320, at a quarter of 800. */
export const ZOOM_400: ReadonlyArray<readonly [number, number]> = [[320, 200]];

/** WebKit and Firefox run only these (plan A, matrix note). */
export const SUBSET_WIDTHS = [320, 390, 768, 1280] as const;

export function matrixCells(): Cell[] {
  return MATRIX_WIDTHS.map((width) => ({
    id: `${width}x${MATRIX_HEIGHT}`,
    width,
    height: MATRIX_HEIGHT,
    group: "matrix" as const,
  }));
}

export function heightCells(): Cell[] {
  return HEIGHT_PROBES.map((height) => ({
    id: `${HEIGHT_PROBE_WIDTH}x${height}`,
    width: HEIGHT_PROBE_WIDTH,
    height,
    group: "heights" as const,
  }));
}

export function landscapeCells(): Cell[] {
  return LANDSCAPE.map(([width, height]) => ({
    id: `${width}x${height}`,
    width,
    height,
    group: "landscape" as const,
  }));
}

export function dockCells(): Cell[] {
  return DOCK_SIZES.map(([width, height]) => ({
    id: `${width}x${height}`,
    width,
    height,
    group: "dock" as const,
  }));
}

export function zoomCells(): Cell[] {
  return [
    ...ZOOM_200.map(([width, height]) => ({
      id: `z200-${width * 2}`,
      width,
      height,
      group: "zoom" as const,
      zoom: 200 as const,
    })),
    ...ZOOM_400.map(([width, height]) => ({
      id: `z400-${width * 4}`,
      width,
      height,
      group: "zoom" as const,
      zoom: 400 as const,
    })),
  ];
}

/** Every cell, de-duplicated by viewport size and group-priority (first wins). */
export function allCells(): Cell[] {
  const seen = new Set<string>();
  const out: Cell[] = [];
  for (const cell of [
    ...matrixCells(),
    ...heightCells(),
    ...landscapeCells(),
    ...dockCells(),
    ...zoomCells(),
  ]) {
    const key = `${cell.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cell);
  }
  return out;
}

const GROUPS: Record<string, () => Cell[]> = {
  matrix: matrixCells,
  heights: heightCells,
  landscape: landscapeCells,
  dock: dockCells,
  zoom: zoomCells,
  all: allCells,
};

const SIZE = /^(\d{2,5})x(\d{2,5})$/;
const MAX_DIMENSION = 5000;

export type CellParse = { ok: true; cells: Cell[] } | { ok: false; error: string };

/** Parses `--cells`. Unknown tokens are an error, never silently dropped. */
export function parseCells(spec: string | undefined): CellParse {
  if (spec === undefined || spec.trim() === "") return { ok: true, cells: defaultCells() };
  const catalogue = allCells();
  const picked: Cell[] = [];
  const add = (cell: Cell) => {
    if (!picked.some((existing) => existing.id === cell.id)) picked.push(cell);
  };
  for (const raw of spec.split(",")) {
    const token = raw.trim();
    if (token === "") continue;
    const group = GROUPS[token];
    if (group) {
      group().forEach(add);
      continue;
    }
    const byId = catalogue.find((cell) => cell.id === token);
    if (byId) {
      add(byId);
      continue;
    }
    const match = SIZE.exec(token);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (width < 200 || height < 100 || width > MAX_DIMENSION || height > MAX_DIMENSION) {
        return { ok: false, error: `cell size out of range: ${token}` };
      }
      add({ id: token, width, height, group: "custom" });
      continue;
    }
    return { ok: false, error: `unknown cell: ${token}` };
  }
  if (picked.length === 0) return { ok: false, error: "no cells selected" };
  return { ok: true, cells: picked };
}

/** matrix + heights + landscape + dock sizes + zoom: the full plan A matrix. */
export function defaultCells(): Cell[] {
  return allCells();
}

/** The WebKit/Firefox subset: SUBSET_WIDTHS at 800 plus 844x390. */
export function subsetCells(cells: readonly Cell[]): Cell[] {
  return cells.filter(
    (cell) =>
      (cell.group === "matrix" && (SUBSET_WIDTHS as readonly number[]).includes(cell.width)) ||
      (cell.width === 844 && cell.height === 390),
  );
}

export const BROWSER_NAMES = ["chromium", "webkit", "firefox"] as const;
export type BrowserName = (typeof BROWSER_NAMES)[number];

export type BrowserParse = { ok: true; browsers: BrowserName[] } | { ok: false; error: string };

export function parseBrowsers(spec: string | undefined): BrowserParse {
  if (spec === undefined || spec.trim() === "") return { ok: true, browsers: ["chromium"] };
  const out: BrowserName[] = [];
  for (const raw of spec.split(",")) {
    const name = raw.trim().toLowerCase();
    if (name === "") continue;
    if (!(BROWSER_NAMES as readonly string[]).includes(name)) {
      return { ok: false, error: `unknown browser: ${name}` };
    }
    if (!out.includes(name as BrowserName)) out.push(name as BrowserName);
  }
  if (out.length === 0) return { ok: false, error: "no browsers selected" };
  return { ok: true, browsers: out };
}

/** Large default font sizes for A7. Only these two are ever requested. */
export function parseLargeFonts(spec: string | undefined): { ok: true; sizes: number[] } | { ok: false; error: string } {
  if (spec === undefined || spec.trim() === "") return { ok: true, sizes: [] };
  const sizes: number[] = [];
  for (const raw of spec.split(",")) {
    const value = Number(raw.trim());
    if (value !== 20 && value !== 24) return { ok: false, error: `large font must be 20 or 24: ${raw}` };
    if (!sizes.includes(value)) sizes.push(value);
  }
  return { ok: true, sizes };
}

/** The cells used for A7 (large default font); a deliberate subset. */
export const LARGE_FONT_CELLS: ReadonlyArray<readonly [number, number]> = [
  [320, 800],
  [390, 800],
  [768, 800],
  [1024, 800],
  [1280, 800],
  [1440, 900],
  [844, 390],
];

/** The public routes (plan D-i). Fixed; never discovered by crawling. */
export const PUBLIC_ROUTES = [
  "/login",
  "/signup",
  "/verify",
  "/reset",
  "/reset/confirm",
  "/privacy",
  "/terms",
] as const;

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const CRITERIA = [
  "A1",
  "A1b",
  "A2",
  "A3",
  "A4a",
  "A4b",
  "A4c",
  "A5",
  "A7",
  "A8",
  "A9",
  "A10",
  "X-button-height",
  "X-field-height",
  "X-sheet-fit",
  "X-skip-link",
  "X-zoom-function",
] as const;
export type Criterion = (typeof CRITERIA)[number];

/**
 * A `--targets` entry. Public routes may be written with or without the leading
 * slash (`login`, `reset/confirm`). A Windows drive path is what Git Bash makes of
 * `/login` (MSYS path conversion), so it is refused with the fix.
 */
export function normaliseTarget(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  if (/^[A-Za-z]:[\\/]/.test(raw)) {
    return {
      ok: false,
      error: `--targets entry looks like a Windows path (${raw.slice(0, 2)}...): Git Bash rewrote a leading "/". Set MSYS_NO_PATHCONV=1 or write the route without the slash (login).`,
    };
  }
  if (!raw.startsWith("/") && (PUBLIC_ROUTES as readonly string[]).includes(`/${raw}`)) return { ok: true, name: `/${raw}` };
  return { ok: true, name: raw };
}
