import NextAuth from "next-auth";
import { authConfig } from "./auth.config";
import { ensureUser } from "@/lib/db/users";
import { decideSignIn } from "@/lib/allowlist";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    /**
     * Single-user lock. ALLOWED_GITHUB_IDS (GitHub's numeric account id) is
     * the real check; ALLOWED_EMAILS is a deprecated fallback, because the
     * email Auth.js reports for GitHub is NOT necessarily verified - see
     * lib/allowlist.ts. Fails closed: with neither set, nobody signs in.
     *
     * Logs the mode and the outcome only, never the profile or an email.
     */
    signIn({ profile }) {
      const decision = decideSignIn(profile, {
        allowedGithubIds: process.env.ALLOWED_GITHUB_IDS,
        allowedEmails: process.env.ALLOWED_EMAILS,
      });
      if (decision.deprecationWarning) console.warn(decision.deprecationWarning);
      if (!decision.allowed) console.warn(decision.logLine);
      return decision.allowed;
    },
    /**
     * Sessions are JWTs (no Auth.js database adapter). On first sign-in we
     * mirror the account into our own `users` table and keep that row's id in
     * the token - it is the user_id every other table references.
     */
    async jwt({ token, user }) {
      if (user?.email) {
        token.appUserId = await ensureUser(user.email);
      }
      return token;
    },
    session({ session, token }) {
      if (typeof token.appUserId === "string") {
        session.user.id = token.appUserId;
      }
      return session;
    },
  },
});
