/**
 * What happens AFTER the response to a sign-up or reset request.
 *
 * These run inside `after()`, so how long they take, and whether they find an
 * account, cannot show in the response. The dependencies are passed in so the
 * logic is unit tested with fakes and no database; the real wiring is in
 * email-flows-deps.ts.
 *
 * Rules, each pinned by a test:
 *   - the link base comes from APP_BASE_URL only; with none, nothing is sent
 *   - the per-address send limit is consumed first
 *   - an address that already has a verified account gets an "you already have
 *     one" email worded for HOW they signed up, and NO token is created
 *   - otherwise a token is created, then the link is sent
 *   - a reset email is sent only for a verified credentials account that is
 *     not disabled
 *   - the outcome is a fixed word; no address or token is ever returned or logged
 */
import {
  EmailUnavailableError,
  alreadyHaveAccountEmail,
  resetEmail,
  signupEmail,
  type EmailSender,
  type ExistingMethod,
} from "./email";
import {
  RESET_TOKEN_TTL_MS,
  SIGNUP_TOKEN_TTL_MS,
  hashToken,
  newToken,
} from "./secret-token";

export type FlowOutcome =
  | "sent"
  | "sent_existing"
  | "limited"
  | "no_base_url"
  | "no_account"
  | "email_unavailable";

export type SignupFlowDeps = {
  baseUrl: string | null;
  sender: EmailSender;
  now: () => number;
  consumeEmailSendLimit(email: string): Promise<boolean>;
  findVerifiedEmailOwner(email: string): Promise<string | null>;
  listProviders(userId: string): Promise<Array<"github" | "google" | "credentials">>;
  createSignupToken(t: {
    tokenHash: string;
    email: string;
    inviteId: string;
    expiresAt: Date;
  }): Promise<void>;
};

export async function signupEmailFlow(
  deps: SignupFlowDeps,
  input: { email: string; inviteId: string },
): Promise<FlowOutcome> {
  if (!deps.baseUrl) return "no_base_url";
  if (!(await deps.consumeEmailSendLimit(input.email))) return "limited";

  try {
    const ownerId = await deps.findVerifiedEmailOwner(input.email);
    if (ownerId) {
      const providers = await deps.listProviders(ownerId);
      const methods: ExistingMethod[] = providers.map((p) =>
        p === "credentials" ? "password" : p,
      );
      await deps.sender.send({
        to: input.email,
        ...alreadyHaveAccountEmail(methods, `${deps.baseUrl}/reset`),
      });
      return "sent_existing";
    }

    const token = newToken();
    await deps.createSignupToken({
      tokenHash: hashToken(token),
      email: input.email,
      inviteId: input.inviteId,
      expiresAt: new Date(deps.now() + SIGNUP_TOKEN_TTL_MS),
    });
    await deps.sender.send({
      to: input.email,
      ...signupEmail(`${deps.baseUrl}/verify#t=${token}`),
    });
    return "sent";
  } catch (error) {
    if (error instanceof EmailUnavailableError) return "email_unavailable";
    throw error;
  }
}

export type ResetFlowDeps = {
  baseUrl: string | null;
  sender: EmailSender;
  now: () => number;
  consumeEmailSendLimit(email: string): Promise<boolean>;
  findCredentialsUser(
    email: string,
  ): Promise<{ userId: string; disabledAt: Date | null } | null>;
  createResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
};

export async function resetEmailFlow(
  deps: ResetFlowDeps,
  input: { email: string },
): Promise<FlowOutcome> {
  if (!deps.baseUrl) return "no_base_url";
  if (!(await deps.consumeEmailSendLimit(input.email))) return "limited";

  try {
    const user = await deps.findCredentialsUser(input.email);
    if (!user || user.disabledAt) return "no_account";

    const token = newToken();
    await deps.createResetToken(
      user.userId,
      hashToken(token),
      new Date(deps.now() + RESET_TOKEN_TTL_MS),
    );
    await deps.sender.send({
      to: input.email,
      ...resetEmail(`${deps.baseUrl}/reset/confirm#t=${token}`),
    });
    return "sent";
  } catch (error) {
    if (error instanceof EmailUnavailableError) return "email_unavailable";
    throw error;
  }
}
