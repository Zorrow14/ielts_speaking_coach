/**
 * Schema ownership: the multi-user hard rule, enforced on the schema itself.
 *
 * Tables are discovered by walking every export of lib/db/schema.ts and keeping
 * those drizzle says are a PgTable (`is(x, PgTable)`), then reading them with
 * `getTableConfig`. There is no hand-written table list and no regex, so a
 * table added tomorrow is covered the moment it is exported.
 *
 * The rule (MULTI_USER.md sections 6 and 9): every table has a `user_id` with
 * ON DELETE CASCADE, except three listed with a reason. Every FK to users.id
 * cascades, except invites.created_by (SET NULL).
 *
 * The checking logic is in pure functions taking table configs, and the
 * "can fail" tests at the bottom feed them deliberately broken tables
 * built with drizzle itself. That is the proof each rule has teeth.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SQL, is } from "drizzle-orm";
import {
  PgDialect,
  PgTable,
  getTableConfig,
  index,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
  text,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import * as schema from "../../lib/db/schema";

type Config = ReturnType<typeof getTableConfig>;

const ALL: Config[] = (Object.values(schema) as unknown[])
  .filter((x): x is PgTable => is(x, PgTable))
  .map((t) => getTableConfig(t));

const byName = (name: string): Config => {
  const c = ALL.find((t) => t.name === name);
  assert.ok(c, `table ${name} was not found among the schema exports`);
  return c;
};

/** MULTI_USER.md section 9, verbatim reasons. */
const NO_USER_ID_EXCEPTIONS: Record<string, string> = {
  invites:
    "It belongs to the system; created_by records who made it and survives that admin's deletion as null.",
  signup_tokens: "The user doesn't exist yet.",
  limit_buckets: "Global and pre-sign-in counters.",
};

/** The only FK to users.id allowed to be something other than CASCADE. */
const SET_NULL_ALLOWLIST = new Set(["invites.created_by"]);

type Fk = { table: string; column: string; onDelete: string | undefined };

/** Every FK in `config` that points at users.id. */
function fksToUsers(config: Config): Fk[] {
  const out: Fk[] = [];
  for (const fk of config.foreignKeys) {
    const ref = fk.reference();
    if (getTableConfig(ref.foreignTable).name !== "users") continue;
    ref.columns.forEach((col, i) => {
      if (ref.foreignColumns[i].name !== "id") return;
      out.push({ table: config.name, column: col.name, onDelete: fk.onDelete });
    });
  }
  return out;
}

/** Returns a list of violations of the cascade rule across `configs`. */
function cascadeViolations(configs: Config[]): string[] {
  const bad: string[] = [];
  for (const c of configs) {
    for (const fk of fksToUsers(c)) {
      const key = `${fk.table}.${fk.column}`;
      const want = SET_NULL_ALLOWLIST.has(key) ? "set null" : "cascade";
      if (fk.onDelete !== want) {
        bad.push(
          `${key} references users.id with onDelete=${fk.onDelete ?? "no action"}, expected ${want}`,
        );
      }
    }
  }
  return bad;
}

/** True when the table has a user_id column with a cascading FK to users.id. */
function hasCascadingUserId(c: Config): boolean {
  return fksToUsers(c).some(
    (fk) => fk.column === "user_id" && fk.onDelete === "cascade",
  );
}

/** Returns tables that are neither owned nor excepted. */
function ownershipViolations(
  configs: Config[],
  exceptions: Record<string, string>,
): string[] {
  const bad: string[] = [];
  for (const c of configs) {
    if (c.name === "users") continue;
    if (hasCascadingUserId(c)) continue;
    if (c.name in exceptions) continue;
    bad.push(
      `Table "${c.name}" has no user_id column with ON DELETE CASCADE to users.id and is not on the exception list. Add user_id, or justify an exception in MULTI_USER.md section 9 (and the CLAUDE.md hard rule).`,
    );
  }
  return bad;
}

describe("schema ownership (MULTI_USER.md sections 6 and 9)", () => {
  // Fails if: schema.ts stops exporting a table (or a rename), or the PgTable
  // discovery breaks and finds fewer than the 13 known tables.
  it("discovers every table by walking the schema exports", () => {
    const names = ALL.map((t) => t.name).sort();
    for (const expected of [
      "users",
      "sessions",
      "answers",
      "feedback",
      "mistakes",
      "vocab_notebook",
      "api_requests",
      "rate_buckets",
      "accounts",
      "invites",
      "signup_tokens",
      "password_reset_tokens",
      "limit_buckets",
    ]) {
      assert.ok(names.includes(expected), `missing table ${expected}`);
    }
    assert.ok(ALL.length >= 13, `only ${ALL.length} tables found`);
    assert.equal(new Set(names).size, names.length, "duplicate table names");
  });

  // Fails if: any FK to users.id is changed to no action / restrict / set null
  // (for example `.references(() => users.id)` with no onDelete on a new
  // table), or invites.created_by stops being SET NULL.
  it("every FK to users.id cascades, except invites.created_by (set null)", () => {
    assert.deepEqual(cascadeViolations(ALL), []);

    const created = fksToUsers(byName("invites")).find(
      (f) => f.column === "created_by",
    );
    assert.ok(created, "invites.created_by must reference users.id");
    assert.equal(created.onDelete, "set null");

    // Sanity: the check is looking at real FKs, not an empty set.
    const total = ALL.flatMap(fksToUsers).length;
    assert.ok(total >= 9, `only ${total} FKs to users.id found`);
  });

  // Fails if: a new table is exported with no cascading user_id and is not on
  // the exception list, or user_id loses its cascade. The message names the
  // table and points at MULTI_USER.md section 9.
  it("every table except users has a cascading user_id, or is a listed exception", () => {
    assert.deepEqual(ownershipViolations(ALL, NO_USER_ID_EXCEPTIONS), []);
  });

  // Fails if: the exception list is edited to add or remove a name, or a
  // reason is blanked. The list must stay exactly these three.
  it("the exception list is exactly invites, signup_tokens, limit_buckets, each with a reason", () => {
    assert.deepEqual(Object.keys(NO_USER_ID_EXCEPTIONS).sort(), [
      "invites",
      "limit_buckets",
      "signup_tokens",
    ]);
    for (const [name, reason] of Object.entries(NO_USER_ID_EXCEPTIONS)) {
      assert.ok(reason.length > 10, `${name} needs a reason`);
      byName(name); // and it must still exist
    }
  });

  // Fails if: someone adds user_id to an excepted table without removing it
  // from the list (or the list grows to hide a table that does have user_id).
  it("no excepted table has a user_id column", () => {
    for (const name of Object.keys(NO_USER_ID_EXCEPTIONS)) {
      const has = byName(name).columns.some((c) => c.name === "user_id");
      assert.equal(
        has,
        false,
        `${name} is excepted from user_id but has one; remove it from the exception list`,
      );
    }
  });

  // Fails if: users_verified_email_idx stops being unique, loses its
  // `where email_verified_at is not null` predicate, or stops being on
  // lower(email); or any unconditional unique index on email returns
  // (approval item D).
  it("users: unique email only among verified emails", () => {
    const users = byName("users");
    const dialect = new PgDialect();
    const toSql = (v: unknown): string =>
      (is(v, SQL)
        ? dialect.sqlToQuery(v).sql
        : String((v as { name: string }).name)
      ).toLowerCase();
    const describeIndex = (i: (typeof users.indexes)[number]) => {
      const cfg = i.config;
      return {
        name: cfg.name,
        unique: cfg.unique,
        cols: cfg.columns.map((c) => toSql(c)).join(" "),
        where: cfg.where ? toSql(cfg.where) : null,
      };
    };
    const idx = users.indexes.map(describeIndex);

    const partial = idx.filter(
      (i) => i.unique && i.where && i.where.includes("email_verified_at"),
    );
    assert.equal(partial.length, 1, "exactly one partial unique index expected");
    assert.match(partial[0].cols, /lower/);
    assert.match(partial[0].cols, /"email"/);
    assert.match(partial[0].where ?? "", /is not null/);

    // No unconditional unique index mentioning email, and no unique column.
    const unconditional = idx.filter(
      (i) => i.unique && !i.where && i.cols.includes("email"),
    );
    assert.deepEqual(unconditional, []);
    const email = users.columns.find((c) => c.name === "email");
    assert.ok(email);
    assert.equal(email.isUnique, false, "users.email must not be .unique()");
    assert.equal(
      users.uniqueConstraints.filter((u) =>
        u.columns.some((c) => c.name === "email"),
      ).length,
      0,
      "no unique constraint on users.email",
    );
  });

  // Fails if: signup_tokens.invite_id becomes nullable (an account could then
  // be created with no invite) or stops referencing invites.id.
  it("signup_tokens.invite_id is NOT NULL and references invites", () => {
    const t = byName("signup_tokens");
    const col = t.columns.find((c) => c.name === "invite_id");
    assert.ok(col, "signup_tokens.invite_id must exist");
    assert.equal(col.notNull, true);
    const fk = t.foreignKeys.find((f) =>
      f.reference().columns.some((c) => c.name === "invite_id"),
    );
    assert.ok(fk, "invite_id must be a foreign key");
    assert.equal(getTableConfig(fk.reference().foreignTable).name, "invites");
  });
});

describe("schema ownership: the rules can fail", () => {
  // The checks look for a table literally named "users"; build a stand-in.
  const users = pgTable("users", { id: uuid("id").primaryKey() });

  it("a no-action FK to users.id is reported", () => {
    const t = pgTable("bad_fk", {
      userId: uuid("user_id").references(() => users.id),
    });
    const v = cascadeViolations([getTableConfig(t)]);
    assert.equal(v.length, 1);
    assert.match(v[0], /bad_fk\.user_id/);
  });

  it("a set-null FK outside the allowlist is reported; cascade passes", () => {
    const bad = pgTable("bad_null", {
      userId: uuid("user_id").references(() => users.id, {
        onDelete: "set null",
      }),
    });
    const good = pgTable("good_cascade", {
      userId: uuid("user_id").references(() => users.id, {
        onDelete: "cascade",
      }),
    });
    assert.equal(cascadeViolations([getTableConfig(bad)]).length, 1);
    assert.deepEqual(cascadeViolations([getTableConfig(good)]), []);
  });

  it("invites.created_by changed to cascade would be reported", () => {
    const fake = pgTable("invites", {
      createdBy: uuid("created_by").references((): AnyPgColumn => users.id, {
        onDelete: "cascade",
      }),
    });
    const v = cascadeViolations([getTableConfig(fake)]);
    assert.equal(v.length, 1);
    assert.match(v[0], /invites\.created_by.*expected set null/);
  });

  it("a table with no user_id and no exception is reported by name with the doc pointer", () => {
    const t = pgTable("surprise", { id: uuid("id").primaryKey() });
    const v = ownershipViolations([getTableConfig(t)], NO_USER_ID_EXCEPTIONS);
    assert.equal(v.length, 1);
    assert.match(v[0], /"surprise"/);
    assert.match(v[0], /MULTI_USER\.md section 9/);
  });

  it("a user_id without a cascade does not satisfy ownership", () => {
    const t = pgTable("soft_owner", {
      userId: uuid("user_id").references(() => users.id, {
        onDelete: "set null",
      }),
    });
    assert.equal(
      ownershipViolations([getTableConfig(t)], NO_USER_ID_EXCEPTIONS).length,
      1,
    );
  });

  it("a table with a cascading user_id passes", () => {
    const t = pgTable("owned", {
      userId: uuid("user_id").references(() => users.id, {
        onDelete: "cascade",
      }),
      n: integer("n"),
      s: text("s"),
    });
    assert.deepEqual(
      ownershipViolations([getTableConfig(t)], NO_USER_ID_EXCEPTIONS),
      [],
    );
  });

  it("index() and uniqueIndex() configs expose unique and where (what the users check relies on)", () => {
    const t = pgTable(
      "u",
      { email: text("email") },
      (c) => [
        uniqueIndex("plain_unique").on(c.email),
        index("plain").on(c.email),
      ],
    );
    const idx = getTableConfig(t).indexes.map((i) => i.config);
    assert.equal(idx.find((i) => i.name === "plain_unique")?.unique, true);
    assert.equal(idx.find((i) => i.name === "plain")?.unique, false);
  });
});
