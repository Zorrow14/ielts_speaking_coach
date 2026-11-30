import type { NextAuthConfig } from "next-auth";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import { isPublicPath } from "./lib/auth/public-paths";

/**
 * Edge-safe half of the Auth.js config: no database imports, so the proxy
 * stays small. The database callbacks and the Credentials provider live in
 * auth.ts.
 *
 * Provider credentials come from AUTH_GITHUB_ID / AUTH_GITHUB_SECRET and
 * AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET, which Auth.js reads itself.
 * No provider sets allowDangerousEmailAccountLinking, and with no adapter
 * Auth.js never links accounts by email at all.
 */

export const authConfig = {
  providers: [GitHub, Google],
  // Auth.js's own failures (a cancelled OAuth, a bad callback) land on /login,
  // which renders only known codes, instead of Auth.js's built-in HTML page.
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    /**
     * Gate for the proxy. Everything is private except the public paths.
     *
     * This runs at the edge with no database, so "signed in" only means "has a
     * session cookie that decodes". Whether that session is still valid (not
     * disabled, not ended) is decided by the pages and routes through
     * lib/auth/session.ts. For the same reason a signed-in visitor is NOT
     * redirected away from /login or /signup here: with a cookie the proxy
     * cannot judge, that redirect and the page's own redirect to /auth/end
     * would bounce forever.
     *
     * API routes get a 401 JSON body rather than a redirect to the HTML login
     * page: a fetch() that silently receives a login page is far harder to
     * diagnose than one that receives "Not signed in."
     */
    authorized({ auth, request }) {
      const { pathname } = request.nextUrl;
      if (isPublicPath(pathname)) return true;

      const signedIn = Boolean(auth?.user);
      if (!signedIn && pathname.startsWith("/api/")) {
        return Response.json(
          { error: "Not signed in." },
          { status: 401, headers: { "cache-control": "no-store" } },
        );
      }
      return signedIn;
    },
  },
} satisfies NextAuthConfig;
