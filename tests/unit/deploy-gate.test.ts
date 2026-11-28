/**
 * The predeploy gate's decisions. The script itself only gathers inputs; every
 * outcome a Vercel build can see is decided here.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decideGate,
  isMissingTableError,
  needsProbe,
  type GateEnv,
  type GateProbe,
} from "../../lib/deploy-gate";
import { compareSchemaState, type JournalEntry } from "../../lib/schema-state";

const JOURNAL: JournalEntry[] = [
  { idx: 0, tag: "0000_first", when: 1000 },
  { idx: 1, tag: "0001_second", when: 2000 },
  { idx: 2, tag: "0002_third", when: 3000 },
];

const PRODUCTION: GateEnv = {
  vercelEnv: "production",
  databaseUrlSet: true,
  skipFlag: undefined,
};

function answered(appliedWhen: number[], missingTable = false): GateProbe {
  return {
    kind: "answered",
    state: compareSchemaState(
      JOURNAL,
      appliedWhen.map((when) => ({ created_at: String(when) })),
    ),
    missingTable,
  };
}

const text = (lines: string[]) => lines.join("\n");

describe("deploy gate: when it runs at all", () => {
  it("skips a local build (VERCEL_ENV unset) without asking the database", () => {
    const env = { ...PRODUCTION, vercelEnv: undefined };
    assert.equal(needsProbe(env), false);
    const decision = decideGate(env);
    assert.equal(decision.outcome, "skipped");
    assert.equal(decision.exitCode, 0);
    assert.match(text(decision.lines), /skipped/);
  });

  it("skips a preview build", () => {
    const env = { ...PRODUCTION, vercelEnv: "preview" };
    assert.equal(needsProbe(env), false);
    assert.equal(decideGate(env).outcome, "skipped");
    assert.match(text(decideGate(env).lines), /"preview"/);
  });

  it("skips a non-production build even with no DATABASE_URL", () => {
    const decision = decideGate({ vercelEnv: "preview", databaseUrlSet: false, skipFlag: undefined });
    assert.equal(decision.exitCode, 0);
  });

  it("asks the database only for a production build with a URL and no skip", () => {
    assert.equal(needsProbe(PRODUCTION), true);
    assert.equal(needsProbe({ ...PRODUCTION, skipFlag: "1" }), false);
    assert.equal(needsProbe({ ...PRODUCTION, databaseUrlSet: false }), false);
  });
});

describe("deploy gate: fail closed", () => {
  it("fails a production build with no DATABASE_URL", () => {
    const decision = decideGate({ ...PRODUCTION, databaseUrlSet: false });
    assert.equal(decision.outcome, "failed");
    assert.equal(decision.exitCode, 1);
    assert.match(text(decision.lines), /DATABASE_URL is not set/);
    assert.match(text(decision.lines), /previous production deployment is still serving/);
  });

  it("fails rather than guesses when a production build was never probed", () => {
    assert.equal(decideGate(PRODUCTION).exitCode, 1);
  });
});

describe("deploy gate: the emergency flag", () => {
  it("SKIP_DB_CHECK=1 passes with a loud warning", () => {
    const decision = decideGate({ ...PRODUCTION, skipFlag: "1" });
    assert.equal(decision.outcome, "bypassed");
    assert.equal(decision.exitCode, 0);
    assert.match(text(decision.lines), /BYPASSED/);
    assert.match(text(decision.lines), /Emergency use only/);
  });

  it("SKIP_DB_CHECK=1 also covers a missing DATABASE_URL", () => {
    assert.equal(
      decideGate({ ...PRODUCTION, databaseUrlSet: false, skipFlag: "1" }).exitCode,
      0,
    );
  });

  it("any other value is ignored, and says so", () => {
    for (const value of ["true", "yes", "0"]) {
      const env = { ...PRODUCTION, skipFlag: value };
      assert.equal(needsProbe(env), true, `${value} must not skip`);
      const decision = decideGate(env, answered([1000]));
      assert.equal(decision.exitCode, 1, `${value} must not bypass a behind schema`);
      assert.match(text(decision.lines), /set but not to "1"/);
    }
  });
});

describe("deploy gate: the schema verdict", () => {
  it("passes when in sync", () => {
    const decision = decideGate(PRODUCTION, answered([1000, 2000, 3000]));
    assert.equal(decision.outcome, "passed");
    assert.equal(decision.exitCode, 0);
    assert.match(text(decision.lines), /in sync \(3\/3 migrations applied\)/);
  });

  it("fails when behind, naming each missing migration and the remedy", () => {
    const decision = decideGate(PRODUCTION, answered([1000]));
    assert.equal(decision.outcome, "failed");
    assert.equal(decision.exitCode, 1);
    const out = text(decision.lines);
    assert.match(out, /BEHIND this build \(1\/3 migrations applied\)/);
    assert.match(out, /- 0001_second\n.*- 0002_third/);
    assert.match(out, /migrate production first, then redeploy/);
  });

  it("passes when the database is ahead (a rollback)", () => {
    const decision = decideGate(PRODUCTION, answered([1000, 2000, 3000, 4000]));
    assert.equal(decision.outcome, "passed");
    assert.equal(decision.exitCode, 0);
    assert.match(text(decision.lines), /ahead/);
    assert.match(text(decision.lines), /rollback/);
  });

  it("fails when the migrations table does not exist", () => {
    const decision = decideGate(PRODUCTION, answered([], true));
    assert.equal(decision.exitCode, 1);
    const out = text(decision.lines);
    assert.match(out, /no migrations table/);
    assert.match(out, /- 0000_first/);
  });

  it("fails when behind AND ahead at once - missing wins", () => {
    const decision = decideGate(PRODUCTION, answered([1000, 3000, 9999]));
    assert.equal(decision.exitCode, 1);
    assert.match(text(decision.lines), /- 0001_second/);
  });
});

describe("deploy gate: database not answering", () => {
  it("warns and continues when unreachable", () => {
    const decision = decideGate(PRODUCTION, { kind: "unreachable" });
    assert.equal(decision.outcome, "warned");
    assert.equal(decision.exitCode, 0);
    assert.match(text(decision.lines), /could not be reached/);
  });

  it("warns and continues on a timeout", () => {
    const decision = decideGate(PRODUCTION, { kind: "timeout", seconds: 10 });
    assert.equal(decision.outcome, "warned");
    assert.equal(decision.exitCode, 0);
    assert.match(text(decision.lines), /within 10 seconds/);
  });
});

describe("deploy gate: classifying driver errors", () => {
  it("treats undefined_table and a missing schema as no migrations table", () => {
    assert.equal(isMissingTableError({ code: "42P01" }), true);
    assert.equal(isMissingTableError({ code: "3F000" }), true);
  });

  it("does not mistake a missing database or a bad password for an empty one", () => {
    // 3D000 invalid_catalog_name, 28P01 invalid_password.
    assert.equal(isMissingTableError({ code: "3D000" }), false);
    assert.equal(isMissingTableError({ code: "28P01" }), false);
    assert.equal(
      isMissingTableError(new Error('relation "x" does not exist')),
      false,
      "message text alone is never trusted",
    );
    assert.equal(isMissingTableError(null), false);
  });
});

describe("deploy gate: nothing secret in the output", () => {
  it("no decision line can contain a connection string", () => {
    const probes: Array<GateProbe | undefined> = [
      undefined,
      { kind: "unreachable" },
      { kind: "timeout", seconds: 10 },
      answered([]),
      answered([1000, 2000, 3000]),
    ];
    const envs: GateEnv[] = [
      PRODUCTION,
      { ...PRODUCTION, databaseUrlSet: false },
      { ...PRODUCTION, skipFlag: "1" },
      { ...PRODUCTION, vercelEnv: "preview" },
    ];
    for (const env of envs) {
      for (const probe of probes) {
        const out = text(decideGate(env, probe).lines);
        assert.doesNotMatch(out, /postgres(ql)?:\/\/|neon\.tech|ep-[a-z]+-[a-z]+-\d+/);
      }
    }
  });
});
