import NextAuth from "next-auth";
import { authConfig } from "./auth.config";

// Next 16 renamed the middleware convention to "proxy".
// Uses the edge-safe config only - no database access here.
export default NextAuth(authConfig).auth;

export const config = {
  // Everything except Auth.js's own endpoints, /auth/end, Next internals and
  // static files. /auth/end is excluded on purpose: it clears the session
  // cookie, and the proxy must not add a refreshed one to the same response
  // (MULTI_USER.md section 4).
  matcher: [
    "/((?!api/auth(?:/|$)|auth/end$|_next/static|_next/image|favicon\\.ico$).*)",
  ],
};
