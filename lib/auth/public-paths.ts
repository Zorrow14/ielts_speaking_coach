/**
 * The only paths a signed-out visitor may open (MULTI_USER.md section 11a).
 *
 * Exact matches, plus /api/auth/* for Auth.js. Anything else needs a session.
 * Pure and edge-safe (no imports) so the proxy's config and the unit tests
 * share it. A structure test pins this list; widen it only with the owner's
 * approval.
 */
export const PUBLIC_PATHS = [
  "/login",
  "/signup",
  "/verify",
  "/reset",
  "/reset/confirm",
  "/auth/end",
  "/privacy",
  "/terms",
  "/api/health",
] as const;

export function isPublicPath(pathname: string): boolean {
  const path =
    pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if ((PUBLIC_PATHS as readonly string[]).includes(path)) return true;
  return path === "/api/auth" || path.startsWith("/api/auth/");
}
