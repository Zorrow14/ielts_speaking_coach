/**
 * Pure decision on the Sec-Fetch-Site request header, for GET endpoints that
 * spend a budget or force a download. The Lax session cookie rides on top-level
 * cross-site navigations, so a hostile page could otherwise trigger them.
 *
 * Only "cross-site" is refused. same-origin, same-site, none (typed URL or
 * bookmark) and a missing header (older browsers) are allowed. An unknown value
 * is allowed too: the header is set by the browser, and the point is to stop
 * the one value that names a hostile origin.
 */
export function isCrossSiteRequest(header: string | null | undefined): boolean {
  if (typeof header !== "string") return false;
  return header.trim().toLowerCase() === "cross-site";
}
