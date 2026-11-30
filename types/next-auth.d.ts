import type { DefaultSession } from "next-auth";

/**
 * Session shape (MULTI_USER.md section 4). `id` and `role` exist ONLY when
 * `state` is "ok"; for every other state the session callback strips them.
 * Nothing outside lib/auth/ should read these directly: use requireUser(),
 * requirePageUser() or getViewer().
 */
declare module "next-auth" {
  interface Session {
    state?: "ok" | "ended" | "disabled" | "db_unavailable";
    user: {
      /** Primary key of our own `users` row, used as user_id everywhere. */
      id?: string;
      role?: "user" | "admin";
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    appUserId?: string;
    /** users.session_version at sign-in. Missing counts as 0. */
    sv?: number;
    state?: "ok" | "ended" | "disabled" | "db_unavailable";
    role?: "user" | "admin";
  }
}
