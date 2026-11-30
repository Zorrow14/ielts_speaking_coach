/**
 * The real dependencies for lib/auth/token-flows.ts. Every database call goes
 * through dbCall so a failure is labelled.
 */
import { headers } from "next/headers";
import { dbCall } from "../db-guard";
import { createUserWithAccount, setPassword } from "../db/identity";
import {
  consumeResetToken,
  consumeSignupToken,
  deleteSignupTokensForEmail,
  peekResetToken,
  peekSignupToken,
} from "../db/tokens";
import { clientIp } from "./client-ip";
import { consumeIpLimit } from "./limits";
import { hashPassword } from "./password";
import { signupMode } from "./signup-mode";
import type { ResetDeps, VerifyDeps } from "./token-flows";

async function tokenIpAllowed(): Promise<boolean> {
  return consumeIpLimit("token_ip", clientIp(await headers()));
}

export function verifyDeps(): VerifyDeps {
  return {
    ipAllowed: tokenIpAllowed,
    signupMode: () => signupMode(),
    peekSignupToken: (h) => dbCall("peekSignupToken", () => peekSignupToken(h)),
    hashPassword,
    consumeSignupToken: (h) => dbCall("consumeSignupToken", () => consumeSignupToken(h)),
    createUser: (i) =>
      dbCall("createUserWithAccount", () =>
        createUserWithAccount({
          provider: "credentials",
          providerAccountId: "self",
          email: i.email,
          emailVerified: true,
          inviteId: i.inviteId,
          passwordHash: i.passwordHash,
        }),
      ),
    deleteSignupTokensForEmail: (e) =>
      dbCall("deleteSignupTokensForEmail", () => deleteSignupTokensForEmail(e)),
  };
}

export function resetDeps(): ResetDeps {
  return {
    ipAllowed: tokenIpAllowed,
    peekResetToken: (h) => dbCall("peekResetToken", () => peekResetToken(h)),
    hashPassword,
    consumeResetToken: (h) => dbCall("consumeResetToken", () => consumeResetToken(h)),
    setPassword: async (userId, hash) => {
      await dbCall("setPassword", () => setPassword(userId, hash));
    },
  };
}
