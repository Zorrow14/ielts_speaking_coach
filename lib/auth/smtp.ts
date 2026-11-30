/**
 * A minimal SMTP client for Gmail, on node:tls. No library: the owner decided
 * against nodemailer because its Auth.js-compatible versions carry
 * high-severity advisories.
 *
 * Scope is deliberately tiny: implicit TLS (port 465), AUTH PLAIN, one
 * plain-text message to one recipient. The certificate is always verified
 * (the default of tls.connect; `rejectUnauthorized` is never set, and a test
 * reads this file to prove it), and `servername` is set for SNI.
 *
 * What may reach an error or a log: a fixed kind and, at most, the numeric
 * SMTP reply code. NEVER the server's reply text (it can echo addresses), the
 * password, the recipient, the subject or the body.
 *
 * Injection: to / subject / from name / user are checked for CR, LF and NUL
 * BEFORE any connection is opened, and `to` must be one plain address (no
 * commas, angle brackets, quotes, parentheses or comments).
 */
import { randomBytes } from "node:crypto";
import tls from "node:tls";
import type { Duplex } from "node:stream";
import type { EmailMessage, EmailSender } from "./email";
import { normaliseEmail } from "./forms";

export type SmtpErrorKind =
  | "invalid_message" // rejected before connecting
  | "connection" // socket error or closed early
  | "timeout"
  | "reply" // an unexpected SMTP code
  | "protocol"; // unparseable or oversized reply

/** Fixed text on purpose: nothing about the message, server or recipient. */
export class SmtpError extends Error {
  readonly smtpKind: SmtpErrorKind;
  readonly smtpCode?: number;
  constructor(smtpKind: SmtpErrorKind, smtpCode?: number) {
    super("SMTP delivery failed.");
    this.name = "SmtpError";
    this.smtpKind = smtpKind;
    this.smtpCode = smtpCode;
  }
}

export type SmtpConfig = {
  user: string;
  password: string;
  host?: string;
  port?: number;
  fromName?: string;
  /** Hostname announced in EHLO. Fixed, never derived from a request. */
  ehloName?: string;
  timeoutMs?: number;
};

export type ConnectOptions = { host: string; port: number; servername: string };
/** Opens the connection. Production uses tls.connect; tests pass a plain net socket. */
export type SocketFactory = (options: ConnectOptions) => Duplex;

export const DEFAULT_HOST = "smtp.gmail.com";
export const DEFAULT_PORT = 465;
export const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_FROM_NAME = "Speaking Coach";
const DEFAULT_EHLO = "speaking-coach.invalid";
const MAX_REPLY_BYTES = 64 * 1024;

export const tlsFactory: SocketFactory = ({ host, port, servername }) =>
  // Certificate verification is on by default; do not add rejectUnauthorized.
  tls.connect({ host, port, servername });

// ---------------------------------------------------------------------------
// Message building
// ---------------------------------------------------------------------------

const CONTROL = /[\r\n\0]/;
const PLAIN_ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/;
const ASCII_PRINTABLE = /^[\x20-\x7e]*$/;

function reject(): never {
  throw new SmtpError("invalid_message");
}

/** One plain address, lower-cased, or throws. */
export function checkAddress(address: unknown): string {
  if (typeof address !== "string" || CONTROL.test(address)) reject();
  const normalised = normaliseEmail(address);
  if (normalised === null || address.trim() !== address || !PLAIN_ADDRESS.test(normalised)) {
    reject();
  }
  return normalised;
}

/** RFC 2047 encoded-words, split so no word exceeds 75 characters. */
function encodeWords(text: string): string {
  const points = [...text];
  const words: string[] = [];
  for (let i = 0; i < points.length; i += 20) {
    words.push(`=?UTF-8?B?${Buffer.from(points.slice(i, i + 20).join(""), "utf8").toString("base64")}?=`);
  }
  return words.join("\r\n ");
}

function headerText(value: string, max: number): string {
  if (typeof value !== "string" || CONTROL.test(value) || value.length > max) reject();
  return ASCII_PRINTABLE.test(value) ? value : encodeWords(value);
}

export function buildMessage(
  input: { from: string; fromName: string; to: string; subject: string; text: string },
  now: Date = new Date(),
  messageIdRandom: string = randomBytes(12).toString("hex"),
): string {
  const from = checkAddress(input.from);
  const to = checkAddress(input.to);
  if (typeof input.fromName !== "string" || CONTROL.test(input.fromName) || input.fromName.length > 80) {
    reject();
  }
  if (typeof input.text !== "string" || input.text.includes("\0")) reject();

  const name = /^[A-Za-z0-9 ._-]+$/.test(input.fromName)
    ? input.fromName
    : encodeWords(input.fromName);
  const subject = headerText(input.subject, 200);
  const domain = from.split("@")[1];

  const body = Buffer.from(input.text, "utf8").toString("base64").match(/.{1,76}/g) ?? [];
  const headers = [
    `From: ${name} <${from}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${messageIdRandom}@${domain}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
  ];
  return [...headers, "", ...body].join("\r\n");
}

/** Dot-stuffs each line and adds the terminator. Base64 lines never start with ".", but headers could. */
export function toDataBlock(message: string): string {
  const stuffed = message
    .split("\r\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
  return `${stuffed}\r\n.\r\n`;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

type Reply = { code: number };

/** Reads SMTP replies from a stream. `250-` continues, `250 ` ends. Keeps only the code. */
class ReplyReader {
  private buffer = "";
  private pendingCode: number | null = null;
  private queue: Reply[] = [];
  private waiter: { resolve: (r: Reply) => void; reject: (e: SmtpError) => void } | null = null;
  private failure: SmtpError | null = null;

  feed(chunk: Buffer) {
    this.buffer += chunk.toString("latin1");
    if (this.buffer.length > MAX_REPLY_BYTES) return this.fail(new SmtpError("protocol"));
    let end: number;
    while ((end = this.buffer.indexOf("\r\n")) !== -1) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const match = /^(\d{3})([ -])/.exec(line);
      if (!match) return this.fail(new SmtpError("protocol"));
      const code = Number(match[1]);
      if (this.pendingCode !== null && this.pendingCode !== code) {
        return this.fail(new SmtpError("protocol"));
      }
      if (match[2] === "-") this.pendingCode = code;
      else {
        this.pendingCode = null;
        this.push({ code });
      }
    }
  }

  private push(reply: Reply) {
    if (this.waiter) {
      const { resolve } = this.waiter;
      this.waiter = null;
      resolve(reply);
    } else this.queue.push(reply);
  }

  fail(error: SmtpError) {
    if (this.failure) return;
    this.failure = error;
    if (this.waiter) {
      const { reject: rejectWaiter } = this.waiter;
      this.waiter = null;
      rejectWaiter(error);
    }
  }

  next(): Promise<Reply> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, rejectNext) => {
      this.waiter = { resolve, reject: rejectNext };
    });
  }
}

export async function sendMail(
  config: SmtpConfig,
  message: { to: string; subject: string; text: string },
  connect: SocketFactory = tlsFactory,
): Promise<void> {
  // Everything that can be wrong with the message is found before connecting.
  if (typeof config.password !== "string" || config.password === "" || CONTROL.test(config.password)) {
    reject();
  }
  const from = checkAddress(config.user);
  const to = checkAddress(message.to);
  const raw = buildMessage({
    from,
    fromName: config.fromName ?? DEFAULT_FROM_NAME,
    to,
    subject: message.subject,
    text: message.text,
  });
  const ehlo = config.ehloName ?? DEFAULT_EHLO;
  const host = config.host ?? DEFAULT_HOST;

  const socket = connect({ host, port: config.port ?? DEFAULT_PORT, servername: host });
  const reader = new ReplyReader();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<never>((_, rejectTimeout) => {
    timer = setTimeout(
      () => rejectTimeout(new SmtpError("timeout")),
      config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
  });

  socket.on("data", (chunk: Buffer) => reader.feed(chunk));
  socket.on("error", () => reader.fail(new SmtpError("connection")));
  socket.on("close", () => reader.fail(new SmtpError("connection")));

  const expect = async (codes: number[]) => {
    const { code } = await reader.next();
    if (!codes.includes(code)) throw new SmtpError("reply", code);
  };
  const command = async (line: string, codes: number[]) => {
    socket.write(`${line}\r\n`);
    await expect(codes);
  };

  const conversation = (async () => {
    await expect([220]);
    await command(`EHLO ${ehlo}`, [250]);
    await command(
      `AUTH PLAIN ${Buffer.from(`\0${from}\0${config.password}`, "utf8").toString("base64")}`,
      [235],
    );
    await command(`MAIL FROM:<${from}>`, [250]);
    await command(`RCPT TO:<${to}>`, [250, 251]);
    await command("DATA", [354]);
    socket.write(toDataBlock(raw));
    await expect([250]);
    // The message is accepted. A failed QUIT changes nothing.
    try {
      await command("QUIT", [221]);
    } catch {
      /* ignored */
    }
  })();

  try {
    await Promise.race([conversation, timeout]);
  } finally {
    clearTimeout(timer);
    socket.destroy();
    // If the timeout won, the conversation may still reject later; do not leave it unhandled.
    conversation.catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// The sender
// ---------------------------------------------------------------------------

export class GmailSmtpSender implements EmailSender {
  constructor(
    private readonly config: SmtpConfig,
    private readonly connect: SocketFactory = tlsFactory,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    await sendMail(this.config, message, this.connect);
  }
}
