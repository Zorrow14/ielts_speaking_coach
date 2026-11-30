/**
 * SIGNUP_MODE, read fail-closed.
 *
 * Only the exact value "invite" opens sign-up. Missing, empty, "closed",
 * "open" (reserved, not implemented), a typo, or different casing all mean
 * "closed". A mistake in this variable can therefore only ever shut the door.
 *
 * Read on every call, never cached at module load, so flipping it in the
 * environment affects sign-ups that are already half-way through.
 */
export type SignupMode = "closed" | "invite";

export function signupMode(
  raw: string | undefined = process.env.SIGNUP_MODE,
): SignupMode {
  return raw === "invite" ? "invite" : "closed";
}
