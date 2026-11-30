/**
 * Strict parsing for the admin server actions (MULTI_USER.md section 11c).
 * Pure, so it is unit tested without Next. Nothing here throws: invalid input
 * is a null or an `ok: false`, and the action turns that into a fixed message.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_LABEL_LENGTH = 60;
export const INVITE_MAX_USES = { min: 1, max: 50, fallback: 1 } as const;
export const INVITE_EXPIRY_DAYS = { min: 1, max: 30, fallback: 7 } as const;

type Fields = { get(name: string): unknown };

/** A uuid-shaped id, or null. */
export function parseId(raw: unknown): string | null {
  return typeof raw === "string" && UUID.test(raw) ? raw : null;
}

/** "1" or "0" exactly; anything else is null. */
export function parseDisabledFlag(raw: unknown): boolean | null {
  if (raw === "1") return true;
  if (raw === "0") return false;
  return null;
}

/**
 * A whole number in [min, max]. Absent or empty uses the fallback; anything
 * else that is not a plain integer string in range is null (never clamped, so
 * a typo is refused rather than silently changed).
 */
export function parseBoundedInt(
  raw: unknown,
  range: { min: number; max: number; fallback: number },
): number | null {
  if (raw === null || raw === undefined) return range.fallback;
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text === "") return range.fallback;
  if (!/^\d{1,4}$/.test(text)) return null;
  const n = Number(text);
  return n >= range.min && n <= range.max ? n : null;
}

/**
 * Trimmed label, null when blank. `ok: false` when too long or when it holds a
 * control character. Counts characters, not UTF-16 units.
 */
export function parseLabel(raw: unknown): { ok: true; label: string | null } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, label: null };
  if (typeof raw !== "string") return { ok: false };
  const text = raw.trim();
  if (text === "") return { ok: true, label: null };
  // Control, format (zero-width, bidi, soft hyphen, BOM, tags) and line/paragraph separators.
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return { ok: false };
  if ([...text].length > MAX_LABEL_LENGTH) return { ok: false };
  return { ok: true, label: text };
}

export type InviteInput = { maxUses: number; expiresInDays: number; label: string | null };

export function parseInviteForm(form: Fields): InviteInput | null {
  const maxUses = parseBoundedInt(form.get("maxUses"), INVITE_MAX_USES);
  const expiresInDays = parseBoundedInt(form.get("expiresInDays"), INVITE_EXPIRY_DAYS);
  const label = parseLabel(form.get("label"));
  if (maxUses === null || expiresInDays === null || !label.ok) return null;
  return { maxUses, expiresInDays, label: label.label };
}

export function expiryFrom(now: Date, days: number): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}
