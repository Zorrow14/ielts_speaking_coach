/**
 * The two sealed cookies (MULTI_USER.md section 1). Names and attributes in one
 * place so every writer uses the same ones.
 *
 * `__Host-` means the browser accepts the cookie only when it is Secure, has
 * Path=/ and carries no Domain, which pins it to this exact origin.
 * SameSite=Lax, not Strict: Strict would not be sent on the provider's
 * cross-site redirect back to us, which is exactly when the callback reads it.
 */
import { SEAL_TTL_SECONDS } from "./keys";

/** Proves an invite code was checked. Holds the invite's id, never the code. */
export const INVITE_COOKIE = "__Host-invite";
/** Marks a Settings-initiated link of another sign-in method. */
export const LINK_COOKIE = "__Host-link";

export function sealedCookieOptions(purpose: "invite" | "link") {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: SEAL_TTL_SECONDS[purpose],
  };
}
