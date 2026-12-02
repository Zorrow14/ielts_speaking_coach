/**
 * `npm run sweep:fixtures` - builds the fixture pages the responsive sweep
 * measures (RESPONSIVE_PLAN.md D-ii).
 *
 *   npm run sweep:fixtures                  build everything into .sweep/
 *   npm run sweep:fixtures -- --accept-copies
 *                                           also record the current hashes of
 *                                           the app pages the fixtures copy, as
 *                                           the new baseline (review them first)
 *
 * What it does, in order:
 *   1. Finds the compiled stylesheets under .next/static (so run `npm run build`
 *      first) and the next/font variable classes inside them.
 *   2. Bundles scripts/sweep-fixtures/render.tsx for Node with esbuild's BUILD
 *      API (never `serve`), runs it, and writes one static HTML file per fixture
 *      into .sweep/fixtures/ using react-dom/server's renderToStaticMarkup. The
 *      fixtures import the REAL components.
 *   3. Bundles the two hydrated entries (ProgressCharts, RetryComparison) for the
 *      browser into .sweep/fixtures/js/, so Chart.js really draws.
 *   4. Writes .sweep/fixtures/fixtures.json: name, file, which components are
 *      real, which parts are copies or static markup, and a hash of each copied
 *      app file. It warns when a copied app file changed since the baseline in
 *      scripts/sweep-fixtures/copy-baselines.json, because then the copy may
 *      have drifted from the page it imitates.
 *
 * Stubs exist only inside this esbuild configuration, never in the app's build:
 *   next/link         -> a plain <a>          (scripts/sweep-fixtures/stubs)
 *   next/navigation   -> usePathname etc.     (scripts/sweep-fixtures/stubs)
 *   @/app/**\/actions  -> no-op functions with the same export names
 * `server-only` is NOT stubbed: a fixture that imports it is importing server code,
 * and the bundle check below fails on it.
 *
 * Safety: output goes only under .sweep/ (checked before every write), with ONE
 * exception: --accept-copies writes scripts/sweep-fixtures/copy-baselines.json. No
 * database or network is touched, and the bundles are checked afterwards for
 * database, auth and Gemini code (forbiddenBundleInputs); one found fails the run.
 *
 * Exit codes: 0 built, 1 failed, 2 prerequisite missing (no `next build`).
 */
import { build, type Metafile, type Plugin } from "esbuild";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { forbiddenBundleInputs } from "./sweep/safety.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sweepDir = path.join(root, ".sweep");
const buildDir = path.join(sweepDir, "build");
const fixturesDir = path.join(sweepDir, "fixtures");
const stubsDir = path.join(root, "scripts", "sweep-fixtures", "stubs");
const baselinePath = path.join(root, "scripts", "sweep-fixtures", "copy-baselines.json");

/** Every write goes through here: nothing may land outside .sweep/. */
function insideSweep(target: string): string {
  const relative = path.relative(sweepDir, path.resolve(target));
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`refusing to write outside .sweep/: ${relative}`);
  }
  return target;
}

function findCss(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) findCss(full, out);
    else if (entry.endsWith(".css")) out.push(full);
  }
  return out;
}

/** next/font puts `--font-*` on a generated `.<hash>_variable` class; we need those names. */
function fontVariableClasses(cssFiles: string[]): string[] {
  const found = new Set<string>();
  const pattern = /\.([A-Za-z0-9_-]*variable[A-Za-z0-9_-]*)\s*\{\s*--font-/g;
  for (const file of cssFiles) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

const fixtureStubs: Plugin = {
  name: "fixture-stubs",
  setup(esbuildBuild) {
    esbuildBuild.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(stubsDir, "next-link.tsx") }));
    esbuildBuild.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: path.join(stubsDir, "next-navigation.ts") }));
    // Server actions: keep the export NAMES of the real file, replace the bodies.
    esbuildBuild.onResolve({ filter: /^@\/app\/(.*\/)?actions$/ }, (args) => ({
      path: path.join(root, args.path.slice(2) + ".ts"),
      namespace: "sweep-action-stub",
    }));
    esbuildBuild.onLoad({ filter: /.*/, namespace: "sweep-action-stub" }, (args) => {
      const source = readFileSync(args.path, "utf8");
      const names = [...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map((m) => m[1]);
      const contents = names.map((name) => `export const ${name} = async () => undefined;`).join("\n") || "export {};";
      return { contents, loader: "js" };
    });
  },
};

function commonOptions() {
  return {
    bundle: true,
    absWorkingDir: root,
    tsconfig: path.join(root, "scripts", "sweep-fixtures", "tsconfig.sweep.json"),
    jsx: "automatic" as const,
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent" as const,
    metafile: true as const,
    plugins: [fixtureStubs],
    sourcemap: false,
    minify: false,
  };
}

function checkMetafile(label: string, metafile: Metafile): void {
  const bad = forbiddenBundleInputs(Object.keys(metafile.inputs));
  if (bad.length > 0) {
    console.error(`\n  ${label}: the bundle pulled in server code, which a fixture must never do:`);
    for (const item of bad) console.error(`    ${item}`);
    process.exit(1);
  }
}

function fail(message: string, code = 1): never {
  console.error(`\n  sweep:fixtures: ${message}\n`);
  process.exit(code);
}

type BuildErrors = { errors?: Array<{ text: string; location?: { file: string; line: number } }> };

async function bundle(label: string, options: Parameters<typeof build>[0]) {
  try {
    return await build({ ...options, metafile: true });
  } catch (error) {
    for (const item of ((error as BuildErrors).errors ?? []).slice(0, 10)) {
      console.error(`  ${item.location ? `${item.location.file}:${item.location.line} ` : ""}${item.text}`);
    }
    return fail(`${label} failed to build.`);
  }
}

const acceptCopies = process.argv.includes("--accept-copies");
for (const arg of process.argv.slice(2)) {
  if (arg !== "--accept-copies") fail(`unknown option ${arg}\n  usage: npm run sweep:fixtures [-- --accept-copies]`, 2);
}

// 1. The compiled CSS.
const cssFiles = findCss(path.join(root, ".next", "static"));
if (cssFiles.length === 0) {
  fail("no compiled CSS under .next/static. Run `npm run build` first (the prebuild gate skips outside Vercel).", 2);
}
const cssHrefs = cssFiles
  .map((file) => "/_next/static/" + path.relative(path.join(root, ".next", "static"), file).split(path.sep).join("/"))
  .sort();
const fontClasses = fontVariableClasses(cssFiles);
if (fontClasses.length === 0) {
  console.warn("  warning: no next/font variable classes found in the compiled CSS; fixtures will use fallback fonts.");
}

// 2. Clean, then build the Node renderer.
rmSync(insideSweep(fixturesDir), { recursive: true, force: true });
rmSync(insideSweep(buildDir), { recursive: true, force: true });
mkdirSync(insideSweep(buildDir), { recursive: true });
mkdirSync(insideSweep(path.join(fixturesDir, "js")), { recursive: true });

const renderResult = await bundle("the renderer bundle", {
  ...commonOptions(),
  entryPoints: [path.join(root, "scripts", "sweep-fixtures", "render.tsx")],
  platform: "node",
  format: "cjs",
  outfile: insideSweep(path.join(buildDir, "render.cjs")),
});
checkMetafile("render bundle", renderResult.metafile);

// 3. Run it.
const require = createRequire(import.meta.url);
const rendered = require(path.join(buildDir, "render.cjs")) as {
  renderAll: (options: { root: string; outDir: string; cssHrefs: string[]; fontClasses: string[] }) => Array<{
    name: string;
    file: string;
    copies: Array<{ file: string; sha256: string }>;
  }>;
};
const entries = rendered.renderAll({ root, outDir: insideSweep(fixturesDir), cssHrefs, fontClasses });

// 4. Hydrated browser bundles.
const hydrateResult = await bundle("a hydrated bundle", {
  ...commonOptions(),
  entryPoints: {
    progress: path.join(root, "scripts", "sweep-fixtures", "hydrate", "progress.tsx"),
    retry: path.join(root, "scripts", "sweep-fixtures", "hydrate", "retry.tsx"),
  },
  platform: "browser",
  format: "iife",
  outdir: insideSweep(path.join(fixturesDir, "js")),
});
checkMetafile("hydrated bundles", hydrateResult.metafile);

// 5. Drift of the copies.
const current: Record<string, string> = {};
for (const entry of entries) for (const copy of entry.copies) current[copy.file] = copy.sha256;

let baseline: Record<string, string> = {};
if (existsSync(baselinePath)) {
  baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as Record<string, string>;
}
if (acceptCopies) {
  const sorted = Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + "\n", "utf8");
  baseline = sorted;
}
const copyDrift = Object.keys(current).filter((file) => baseline[file] !== current[file]);

writeFileSync(
  insideSweep(path.join(fixturesDir, "fixtures.json")),
  JSON.stringify(
    {
      note: "Generated by npm run sweep:fixtures. Synthetic data only. See scripts/sweep-fixtures/pages.tsx for which parts are real, copied or static.",
      buildId: existsSync(path.join(root, ".next", "BUILD_ID")) ? readFileSync(path.join(root, ".next", "BUILD_ID"), "utf8").trim() : null,
      css: cssHrefs,
      fontClasses,
      copyDrift,
      fixtures: entries,
    },
    null,
    2,
  ),
  "utf8",
);

console.log(`\n  sweep:fixtures: ${entries.length} fixture pages and 2 hydrated bundles in .sweep/fixtures/`);
console.log(`  stylesheets: ${cssHrefs.length}; font classes: ${fontClasses.length}`);
for (const entry of entries) console.log(`    ${entry.file}`);
if (copyDrift.length > 0) {
  console.log("\n  WARNING: these app files are copied into fixtures and changed since the recorded baseline:");
  for (const file of copyDrift) console.log(`    ${file}`);
  console.log("  Review the matching copy in scripts/sweep-fixtures/pages.tsx, then run with --accept-copies.");
}
console.log("");
