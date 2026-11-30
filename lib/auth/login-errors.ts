/**
 * Turns whatever Auth.js threw during a server-side signIn("credentials") into
 * one of three fixed codes for `/login?error=`.
 *
 * Duck-typed on `type` and `code` (Auth.js errors carry both) so this stays
 * pure and testable without importing next-auth.
 *
 *   credentials   every wrong email, wrong password, refused limit, or other
 *                 Auth.js refusal. The same for all, so the response never
 *                 says which part was wrong or whether the email exists.
 *   disabled      only ever produced after the correct password (authorize()).
 *   unavailable   anything that is not an Auth.js error: our own fault.
 */
export type LoginErrorCode = "credentials" | "disabled" | "unavailable";

export function classifyLoginError(error: unknown): LoginErrorCode {
  if (typeof error !== "object" || error === null) return "unavailable";
  const { type, code } = error as { type?: unknown; code?: unknown };
  if (typeof type !== "string") return "unavailable";
  if (type === "CredentialsSignin" && (code === "disabled" || code === "unavailable")) {
    return code;
  }
  return "credentials";
}
