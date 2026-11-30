/**
 * The real dependencies for lib/auth/email-flows.ts. Every database call goes
 * through dbCall so a failure is labelled; the caller (an after() body) catches
 * and logs only the class, step and SQLSTATE.
 */
import { dbCall } from "../db-guard";
import { findCredentialsUser, findVerifiedEmailOwner, listAccounts } from "../db/identity";
import { createResetToken, createSignupToken } from "../db/tokens";
import { getEmailSender } from "./email";
import type { ResetFlowDeps, SignupFlowDeps } from "./email-flows";
import { consumeEmailSendLimit } from "./limits";
import { appBaseUrl } from "./secret-token";

export function signupFlowDeps(): SignupFlowDeps {
  return {
    baseUrl: appBaseUrl(),
    sender: getEmailSender(),
    now: () => Date.now(),
    consumeEmailSendLimit,
    findVerifiedEmailOwner: (email) =>
      dbCall("findVerifiedEmailOwner", () => findVerifiedEmailOwner(email)),
    listProviders: async (userId) =>
      (await dbCall("listAccounts", () => listAccounts(userId))).map((a) => a.provider),
    createSignupToken: (t) => dbCall("createSignupToken", () => createSignupToken(t)),
  };
}

export function resetFlowDeps(): ResetFlowDeps {
  return {
    baseUrl: appBaseUrl(),
    sender: getEmailSender(),
    now: () => Date.now(),
    consumeEmailSendLimit,
    findCredentialsUser: async (email) => {
      const user = await dbCall("findCredentialsUser", () => findCredentialsUser(email));
      return user ? { userId: user.userId, disabledAt: user.disabledAt } : null;
    },
    createResetToken: (userId, tokenHash, expiresAt) =>
      dbCall("createResetToken", () => createResetToken(userId, tokenHash, expiresAt)),
  };
}
