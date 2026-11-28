/**
 * How a GitHub account maps to a `users` row TODAY: by email.
 *
 * These tests pin current behaviour, including the part that is a known
 * weakness, so it cannot change silently in either direction. If the stable-
 * identity fix proposed in CLAUDE.md ("User identity") is ever built, the
 * last test here is the one that should flip.
 *
 * Skips without DATABASE_URL. Point it at a disposable branch, never at
 * production; it creates and deletes throwaway users.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../lib/db";
import { sessions, users } from "../../lib/db/schema";
import { ensureUser } from "../../lib/db/users";

const skip = process.env.DATABASE_URL ? false : "DATABASE_URL is not set";
const created: string[] = [];

after(async () => {
  if (skip || created.length === 0) return;
  const db = getDb();
  await db.delete(sessions).where(inArray(sessions.userId, created));
  await db.delete(users).where(inArray(users.id, created));
});

describe("user identity is keyed by email", { skip }, () => {
  it("the same email always finds the same row, whatever its case", async () => {
    const email = `identity-${randomUUID()}@example.test`;
    const first = await ensureUser(email);
    created.push(first);
    assert.equal(await ensureUser(email), first);
    assert.equal(await ensureUser(email.toUpperCase()), first);
  });

  it("a changed email gets a NEW, EMPTY user row - the old history is orphaned", async () => {
    const db = getDb();
    const oldEmail = `before-${randomUUID()}@example.test`;
    const newEmail = `after-${randomUUID()}@example.test`;

    const oldId = await ensureUser(oldEmail);
    created.push(oldId);
    await db.insert(sessions).values({ userId: oldId, part: 1, topic: "history" });

    // What the jwt callback does on the next sign-in after GitHub starts
    // reporting a different address for the same account.
    const newId = await ensureUser(newEmail);
    created.push(newId);

    assert.notEqual(newId, oldId, "a different email is a different user");
    const oldRows = await db.select().from(sessions).where(eq(sessions.userId, oldId));
    const newRows = await db.select().from(sessions).where(eq(sessions.userId, newId));
    assert.equal(oldRows.length, 1, "the old history still exists...");
    assert.equal(newRows.length, 0, "...but the new row cannot see it");
  });
});
