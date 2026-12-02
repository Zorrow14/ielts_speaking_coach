/**
 * Node entry for the fixture generator: renders every fixture to a static HTML
 * file under `.sweep/fixtures/` with react-dom/server's renderToStaticMarkup.
 *
 * Bundled by esbuild (scripts/sweep-fixtures.mts) into `.sweep/build/render.cjs`
 * and called from there. Never imported by the app.
 *
 * The page it writes mirrors app/layout.tsx: `<html data-theme className=fonts>`,
 * `<body><div class="app"><a class="skip-link"/><Nav/><div class="app__content" id="main-content" tabindex="-1">{main}</div></div>`,
 * so `.app`, `.nav`, `.app__content` and `<main>` match the real structure and
 * the bottom bar is in the DOM (criteria A4 and A9 depend on it).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import Nav from "@/components/Nav";
import { makeFixtures, type Fixture } from "./pages";

export type RenderOptions = {
  root: string;
  /** Absolute folder, inside .sweep/, that receives the HTML files. */
  outDir: string;
  /** `/_next/static/...` URLs of every compiled stylesheet. */
  cssHrefs: string[];
  /** The next/font variable classes found in the compiled CSS. */
  fontClasses: string[];
};

export type ManifestEntry = {
  name: string;
  title: string;
  file: string;
  admin: boolean;
  hydrate: string | null;
  openSheet: boolean;
  dock: boolean;
  clicks: string[];
  waitFor: string | null;
  mainControl: string | null;
  real: string[];
  copies: Array<{ file: string; sha256: string }>;
  static: string[];
};

/** CRLF and LF checkouts hash the same. */
function hashFile(root: string, file: string): string {
  const text = readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function Document({
  fixture,
  options,
}: {
  fixture: Fixture;
  options: RenderOptions;
}) {
  return (
    <html lang="en" data-theme="light" className={options.fontClasses.join(" ")}>
      {/* eslint-disable-next-line @next/next/no-head-element -- a standalone fixture document, not a Next page */}
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{`Fixture: ${fixture.title}`}</title>
        {options.cssHrefs.map((href) => (
          <link key={href} rel="stylesheet" href={href} />
        ))}
      </head>
      <body>
        <div className="app">
          <a className="skip-link" href="#main-content">
            Skip to content
          </a>
          <Nav initialTheme="system" signedIn isAdmin={fixture.admin} />
          <div className="app__content" id="main-content" tabIndex={-1}>
            {fixture.main}
          </div>
        </div>
        {fixture.hydrate ? <script src={`/js/${fixture.hydrate}.js`} defer /> : null}
        {fixture.openSheet ? (
          <script
            dangerouslySetInnerHTML={{
              __html: "document.getElementById('more-sheet') && document.getElementById('more-sheet').showModal();",
            }}
          />
        ) : null}
      </body>
    </html>
  );
}

export function renderAll(options: RenderOptions): ManifestEntry[] {
  const ctx = {
    mainClass(file: string, fallback: string): string {
      try {
        const text = readFileSync(path.join(options.root, file), "utf8");
        const match = /<main\s+className="([^"]+)"/.exec(text);
        return match ? match[1] : fallback;
      } catch {
        return fallback;
      }
    },
  };

  mkdirSync(options.outDir, { recursive: true });
  const entries: ManifestEntry[] = [];
  const g = globalThis as { __FIXTURE_PATHNAME__?: string };

  for (const fixture of makeFixtures(ctx)) {
    g.__FIXTURE_PATHNAME__ = fixture.pathname;
    const html = "<!doctype html>" + renderToStaticMarkup(<Document fixture={fixture} options={options} />);
    const file = `${fixture.name}.html`;
    writeFileSync(path.join(options.outDir, file), html, "utf8");
    entries.push({
      name: fixture.name,
      title: fixture.title,
      file,
      admin: fixture.admin,
      hydrate: fixture.hydrate ?? null,
      openSheet: fixture.openSheet ?? false,
      dock: fixture.dock ?? false,
      clicks: fixture.clicks ?? [],
      waitFor: fixture.waitFor ?? null,
      mainControl: fixture.mainControl ?? null,
      real: fixture.real,
      copies: fixture.copies.map((copy) => ({ file: copy, sha256: hashFile(options.root, copy) })),
      static: fixture.static ?? [],
    });
  }
  return entries;
}
