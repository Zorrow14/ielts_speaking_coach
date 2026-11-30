import { cookies } from "next/headers";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "./auth.config";
import { authLogger, logAuthFailure } from "@/lib/auth/auth-log";
import { clientIp } from "@/lib/auth/client-ip";
import { decideSignIn, type DenyReason } from "@/lib/auth/decide-sign-in";
import { open } from "@/lib/auth/keys";
import { consumeLoginLimits } from "@/lib/auth/limits";
import { DUMMY_HASH, verifyPassword } from "@/lib/auth/password";
import { INVITE_COOKIE, LINK_COOKIE } from "@/lib/auth/cookies";
import { resolveSession } from "@/lib/auth/session";
import {
  nextTokenState,
  signInTokenState,
  type SessionRead,
  type SessionState,
} from "@/lib/auth/token-state";
import { dbCall } from "@/lib/db-guard";
import {
  createUserWithAccount,
  findCredentialsUser,
  findVerifiedEmailOwner,
  linkAccount,
  loadSessionUser,
  resolveAccount,
  type Provider,
} from "@/lib/db/identity";

/**
 * Credentials failures all look the same to the caller: code "credentials".
 * The two exceptions are not about the email, so they reveal nothing about it:
 * `disabled` (only after the CORRECT password) and `unavailable` (our own
 * fault, e.g. the database, which says nothing about the account).
 */
class DisabledSignin extends CredentialsSignin {
  code = "disabled";
}
class UnavailableSignin extends CredentialsSignin {
  code = "unavailable";
}

type AuthorizeInput = Partial<Record<string, unknown>>;

const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_INPUT = 1024;

/**
 * Order matters, and each step is deliberate:
 *   1. consume the pair, account and IP limits FIRST, before any hashing, so a
 *      flood cannot exhaust memory with scrypt;
 *   2. look the user up (verified email and a password only);
 *   3. verify against the dummy hash when there is no user, so the response
 *      takes the same time either way;
 *   4. one error for every failure, including a refused limit.
 */
async function authorizeCredentials(
  credentials: AuthorizeInput,
  request: Request,
): Promise<{ id: string } | null> {
  try {
    const email = typeof credentials.email === "string" ? credentials.email.trim() : "";
    const password = typeof credentials.password === "string" ? credentials.password : "";

    const allowed = await consumeLoginLimits(
      email.slice(0, MAX_EMAIL_LENGTH),
      clientIp(request.headers),
    );
    if (!allowed) throw new CredentialsSignin();

    const plausible =
      email.length > 0 &&
      email.length <= MAX_EMAIL_LENGTH &&
      password.length > 0 &&
      password.length <= MAX_PASSWORD_INPUT;

    const user = plausible
      ? await dbCall("findCredentialsUser", () => findCredentialsUser(email))
      : null;
    const correct = await verifyPassword(
      plausible ? password : "x",
      user?.passwordHash ?? DUMMY_HASH,
    );

    if (!user || !correct || !plausible) throw new CredentialsSignin();
    if (user.disabledAt) throw new DisabledSignin();
    return { id: user.userId };
  } catch (error) {
    if (error instanceof CredentialsSignin) throw error;
    logAuthFailure("auth_authorize_failed", error);
    throw new UnavailableSignin();
  }
}

/** Best effort: a cookie cleared inside a callback may not survive Auth.js's own response. */
async function clearCookieQuietly(name: string) {
  try {
    (await cookies()).delete(name);
  } catch {
    // Nothing depends on this: redemption is atomic and the cookie expires.
  }
}

function refusalUrl(reason: DenyReason): string {
  switch (reason) {
    case "disabled":
      return "/login?error=disabled";
    case "credentials":
      return "/login?error=credentials";
    default:
      return `/signup?error=${reason}`;
  }
}

/**
 * Settings-initiated linking (MULTI_USER.md section 1). Returns a redirect
 * only when ALL of these hold: the sealed link cookie opens, it names this
 * provider, and the current session is `ok` for the very user the cookie names.
 * Anything else returns null, so the sign-in carries on as an ordinary one and
 * links nothing. Returning a string from the signIn callback redirects before
 * Auth.js issues a new session, which keeps the existing one.
 */
async function tryLink(provider: Provider, providerAccountId: string): Promise<string | null> {
  const raw = (await cookies()).get(LINK_COOKIE)?.value;
  if (!raw) return null;
  const intent = open<{ userId: string; provider: string }>("link", raw);
  if (!intent || intent.provider !== provider) return null;

  const session = await resolveSession();
  if (session.kind !== "ok" || session.user.id !== intent.userId) return null;

  const result = await dbCall("linkAccount", () =>
    linkAccount(intent.userId, provider, providerAccountId),
  );
  await clearCookieQuietly(LINK_COOKIE);
  switch (result) {
    case "linked":
    case "already_linked":
      return `/settings?linked=${provider}`;
    case "linked_elsewhere":
      return "/settings?link_error=elsewhere";
    default:
      return "/settings?link_error=provider_taken";
  }
}

/**
 * The verdict for one sign-in, as `true` (go on), `false` (refuse) or a path to
 * redirect to. Refusals are returned redirect strings, which Auth.js follows,
 * rather than thrown errors, which it would turn into its own error codes.
 */
async function signInVerdict(args: {
  provider: string;
  providerAccountId: string;
  email: string | null;
  emailVouched: boolean;
}): Promise<boolean | string> {
  const { provider, providerAccountId } = args;

  if (provider === "credentials") {
    const existing = await dbCall("resolveAccount", () =>
      resolveAccount("credentials", providerAccountId),
    );
    const decision = decideSignIn({
      provider,
      account: existing && { userId: existing.userId, disabledAt: existing.disabledAt },
      mode: process.env.SIGNUP_MODE,
      invite: null,
      email: null,
      emailVouched: false,
      emailOwnerUserId: null,
      // authorize() only returns users found by findCredentialsUser, which
      // keeps verified emails only.
      credentialsEmailVerified: true,
    });
    if (decision.allow) return true;
    if (decision.reason === "disabled") throw new DisabledSignin();
    return false;
  }

  if (provider !== "github" && provider !== "google") return false;

  const linked = await tryLink(provider, providerAccountId);
  if (linked) return linked;

  const existing = await dbCall("resolveAccount", () =>
    resolveAccount(provider, providerAccountId),
  );

  // Only a NEW identity needs the invite cookie and the email-owner lookup.
  let invite: { inviteId: string } | null = null;
  let emailOwnerUserId: string | null = null;
  if (!existing) {
    const sealed = open<{ inviteId: string }>(
      "invite",
      (await cookies()).get(INVITE_COOKIE)?.value,
    );
    invite = sealed && typeof sealed.inviteId === "string" ? { inviteId: sealed.inviteId } : null;
    if (args.emailVouched && args.email) {
      const email = args.email;
      emailOwnerUserId = await dbCall("findVerifiedEmailOwner", () =>
        findVerifiedEmailOwner(email),
      );
    }
  }

  const decision = decideSignIn({
    provider,
    account: existing && { userId: existing.userId, disabledAt: existing.disabledAt },
    mode: process.env.SIGNUP_MODE,
    invite,
    email: args.email,
    emailVouched: args.emailVouched,
    emailOwnerUserId,
  });

  if (!decision.allow) return refusalUrl(decision.reason);
  if (decision.action === "existing") return true;

  const created = await dbCall("createUserWithAccount", () =>
    createUserWithAccount({
      provider,
      providerAccountId,
      email: decision.email,
      emailVerified: decision.emailVerified,
      inviteId: decision.inviteId,
      passwordHash: null,
    }),
  );
  if ("error" in created) {
    switch (created.error) {
      case "invite_unavailable":
        return "/signup?error=invite_invalid";
      case "email_in_use":
        return "/signup?error=email_in_use";
      default:
        // account_exists: a concurrent sign-in created it a moment ago.
        return true;
    }
  }
  await clearCookieQuietly(INVITE_COOKIE);
  return true;
}

/** What the database says about a user id, for the jwt callback. Never throws. */
async function readUser(userId: string): Promise<SessionRead> {
  try {
    const row = await dbCall("loadSessionUser", () => loadSessionUser(userId));
    if (!row) return { kind: "missing" };
    return {
      kind: "found",
      role: row.role,
      disabledAt: row.disabledAt,
      sessionVersion: row.sessionVersion,
      email: row.email,
    };
  } catch (error) {
    logAuthFailure("auth_session_read_failed", error);
    return { kind: "failed" };
  }
}

const STATES: readonly SessionState[] = ["ok", "ended", "disabled", "db_unavailable"];

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  // Auth.js's default logger prints stacks, and drizzle's error text carries
  // query parameters. This one logs the error class, step and SQLSTATE only.
  logger: authLogger,
  providers: [
    ...authConfig.providers,
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: authorizeCredentials,
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,

    /**
     * Who may sign in. Gathers the facts and returns the verdict of the pure,
     * fail-closed decideSignIn() in lib/auth/decide-sign-in.ts. Any failure
     * while gathering them refuses the sign-in rather than allowing it.
     * Logs the error class, step and SQLSTATE only: never the profile, an
     * email, an invite or a token.
     */
    async signIn({ user, account, profile }) {
      if (!account) return false;
      try {
        const emailRaw =
          typeof profile?.email === "string"
            ? profile.email
            : typeof user?.email === "string"
              ? user.email
              : null;
        return await signInVerdict({
          provider: account.provider,
          providerAccountId: account.providerAccountId,
          email: emailRaw,
          emailVouched:
            account.provider === "google" && profile?.email_verified === true,
        });
      } catch (error) {
        if (error instanceof CredentialsSignin) throw error;
        logAuthFailure("auth_signin_failed", error);
        return account.provider === "credentials" ? false : "/login?error=unavailable";
      }
    },

    /**
     * Sessions are JWTs (no Auth.js database adapter). `appUserId` and `sv` are
     * written ONLY here, at sign-in. Every other call - including Auth.js's
     * public `trigger: "update"` with whatever `session` data a client sent -
     * recomputes `state` and `role` from the database and ignores that data.
     * See lib/auth/token-state.ts for the rules and their tests.
     */
    async jwt({ token, account, user, trigger, session }) {
      if (account && user) {
        let userId: string | null = null;
        let read: SessionRead = { kind: "missing" };
        try {
          const row = await dbCall("resolveAccount", () =>
            resolveAccount(account.provider as Provider, account.providerAccountId),
          );
          if (row) {
            userId = row.userId;
            read = await readUser(row.userId);
          }
        } catch (error) {
          logAuthFailure("auth_signin_read_failed", error);
          read = { kind: "failed" };
        }
        return signInTokenState(token, userId ?? "", read);
      }

      const appUserId = typeof token.appUserId === "string" ? token.appUserId : null;
      const read: SessionRead = appUserId ? await readUser(appUserId) : { kind: "missing" };
      return nextTokenState(token, read, trigger, session);
    },

    /** Exposes id and role ONLY when the state is ok, plus the state itself. */
    session({ session, token }) {
      const state: SessionState = STATES.includes(token.state as SessionState)
        ? (token.state as SessionState)
        : "ended";
      const out = session as unknown as {
        state: SessionState;
        user: Record<string, unknown>;
      };
      out.state = state;
      if (
        state === "ok" &&
        typeof token.appUserId === "string" &&
        (token.role === "user" || token.role === "admin")
      ) {
        out.user.id = token.appUserId;
        out.user.role = token.role;
      } else {
        for (const key of ["id", "role", "email", "name", "image"]) delete out.user[key];
      }
      return session;
    },
  },
});
