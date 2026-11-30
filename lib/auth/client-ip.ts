/**
 * The caller's IP for per-IP limits, or null when there is none.
 *
 * Vercel overwrites x-forwarded-for, so its first entry is the client. The
 * header is attacker-controlled anywhere else, which is why the value is only
 * ever used as a rate-limit key (hashed, never stored raw) and never trusted
 * for anything else. A value that is not a valid IP is ignored.
 *
 * IPv6 addresses are reduced to their /64 prefix: one subscriber normally owns
 * a whole /64, so a per-address limit would be trivially dodged. An
 * IPv4-mapped address (::ffff:a.b.c.d) is treated as the IPv4 address.
 *
 * null means "no usable IP": callers skip every per-IP limit (a deliberate
 * fail-open; the per-email and per-pair limits still apply).
 */
import { isIPv4, isIPv6 } from "node:net";

function firstForwarded(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first ? first : null;
}

/** Expands "::" and returns exactly 8 groups of lower-case hex, or null. */
function expandIPv6(address: string): string[] | null {
  const noZone = address.split("%")[0];
  const [head, tail, extra] = noZone.split("::");
  if (extra !== undefined) return null;
  const left = head ? head.split(":") : [];
  const right = tail !== undefined && tail ? tail.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? left.length !== 8 : missing < 1) return null;
  const groups =
    tail === undefined ? left : [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  if (!groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.toLowerCase().padStart(4, "0"));
}

export function normaliseIp(raw: string): string | null {
  const candidate = raw.trim();
  if (isIPv4(candidate)) return candidate;
  if (!isIPv6(candidate)) return null;

  const mapped = /^(?:0{0,4}:){2,5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(
    candidate.split("%")[0],
  );
  if (mapped && isIPv4(mapped[1])) return mapped[1];

  const groups = expandIPv6(candidate);
  if (!groups) return null;
  return `${groups.slice(0, 4).join(":")}::/64`;
}

export function clientIp(headers: Headers): string | null {
  for (const raw of [
    firstForwarded(headers.get("x-forwarded-for")),
    headers.get("x-real-ip")?.trim() || null,
  ]) {
    if (!raw) continue;
    const ip = normaliseIp(raw);
    if (ip) return ip;
  }
  return null;
}
