/**
 * The predeploy gate only protects production if it is actually wired into
 * the build and cannot leak the connection string. Both are properties of the
 * source, so they are checked here rather than trusted.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};
const gate = readFileSync(join(ROOT, "scripts", "predeploy-check.mts"), "utf8");
// Comments describe what is NOT done, so strip them before searching.
const gateCode = gate.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("predeploy gate wiring", () => {
  it("runs before every build as npm's prebuild", () => {
    assert.match(pkg.scripts.prebuild ?? "", /scripts\/predeploy-check\.mts/);
    assert.equal(pkg.scripts.build, "next build", "build must stay a plain next build so prebuild runs first");
  });

  it("does not load .env.local, so a local build never probes a database", () => {
    assert.doesNotMatch(gateCode, /loadEnvFile/);
  });

  it("never prints the connection string or a driver error", () => {
    // DATABASE_URL may be read and passed to neon(), but never logged.
    for (const line of gateCode.split("\n")) {
      if (/console\.(log|error|warn)/.test(line)) {
        assert.doesNotMatch(line, /DATABASE_URL|\burl\b|error\.message|\berror\b\)/, line.trim());
      }
    }
    assert.doesNotMatch(gateCode, /\.message\b/, "no error message is ever read");
  });
});
