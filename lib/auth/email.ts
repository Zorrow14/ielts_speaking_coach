/**
 * Sending email sits behind this small interface so tests use a fake and no
 * provider is installed until the owner chooses one (MULTI_USER.md section 3).
 *
 * Without Gmail credentials production gets UnavailableEmailSender, which refuses. Sign-up and
 * reset still answer "Check your inbox" (the answer must not depend on whether
 * an email can be sent or whether an account exists); the failure is logged as
 * `email_unavailable`, with no address and no token.
 *
 * There is deliberately NO sender that prints a message: a "dev sender" that
 * logged the link would put a live sign-up or reset token in the logs.
 */

import { GmailSmtpSender } from "./smtp";

export type EmailMessage = { to: string; subject: string; text: string };

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** Fixed text, so nothing about the message can leak through the error. */
export class EmailUnavailableError extends Error {
  constructor() {
    super("Email sending is not configured.");
    this.name = "EmailUnavailableError";
  }
}

export class UnavailableEmailSender implements EmailSender {
  async send(message?: EmailMessage): Promise<void> {
    void message; // never read: nothing about the message may reach an error or a log
    throw new EmailUnavailableError();
  }
}

/** Keeps messages in memory. For tests only; never constructed by app code. */
export class FakeEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  async send(message: EmailMessage): Promise<void> {
    this.sent.push({ ...message });
  }
}

/**
 * Gmail SMTP when GMAIL_USER and GMAIL_APP_PASSWORD are both set (server
 * environment only); otherwise the refusing sender. The app password is shown
 * by Google in groups separated by spaces, so whitespace is stripped.
 */
export function getEmailSender(env: Record<string, string | undefined> = process.env): EmailSender {
  const user = env.GMAIL_USER?.trim();
  const password = env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (user && password) return new GmailSmtpSender({ user, password });
  return new UnavailableEmailSender();
}

// ---------------------------------------------------------------------------
// Message text. Plain text only: no HTML means no link rewriting and no tracking
// pixel. The provider's click tracking must also be off for these (section 3).
// ---------------------------------------------------------------------------

export function signupEmail(link: string): Omit<EmailMessage, "to"> {
  return {
    subject: "Finish creating your Speaking Coach account",
    text: [
      "Someone asked to create a Speaking Coach account with this email address.",
      "",
      "To finish, open this link and choose a password. It works once and expires in 24 hours:",
      link,
      "",
      "If this was not you, ignore this email and nothing will happen.",
    ].join("\n"),
  };
}

export type ExistingMethod = "google" | "github" | "password";

export function alreadyHaveAccountEmail(
  methods: ExistingMethod[],
  resetPageUrl: string | null,
): Omit<EmailMessage, "to"> {
  const lines = [
    "Someone asked to create a Speaking Coach account with this email address, but you already have one.",
    "",
  ];
  if (methods.includes("google")) lines.push("You signed up with Google. Use Continue with Google to sign in.");
  if (methods.includes("github")) lines.push("You signed up with GitHub. Use Continue with GitHub to sign in.");
  if (methods.includes("password")) {
    lines.push("You signed up with a password. Sign in with it, or reset it here:");
    if (resetPageUrl) lines.push(resetPageUrl);
  }
  lines.push("", "If this was not you, you can ignore this email.");
  return { subject: "You already have a Speaking Coach account", text: lines.join("\n") };
}

export function resetEmail(link: string): Omit<EmailMessage, "to"> {
  return {
    subject: "Reset your Speaking Coach password",
    text: [
      "Someone asked to reset the password for this Speaking Coach account.",
      "",
      "Open this link to choose a new one. It works once and expires in 1 hour:",
      link,
      "",
      "Choosing a new password signs you out everywhere.",
      "If this was not you, ignore this email and your password stays as it is.",
    ].join("\n"),
  };
}
