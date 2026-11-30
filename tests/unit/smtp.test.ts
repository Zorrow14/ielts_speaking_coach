/**
 * The hand-written SMTP client, against a local fake server on plain `net`
 * (no TLS, no network, no provider). The production factory is tls.connect;
 * the client takes the socket factory as a parameter for exactly this.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { EmailUnavailableError, UnavailableEmailSender, getEmailSender } from "../../lib/auth/email";
import {
  GmailSmtpSender,
  SmtpError,
  buildMessage,
  sendMail,
  toDataBlock,
  type SocketFactory,
} from "../../lib/auth/smtp";
import { summariseAuthError } from "../../lib/auth/auth-log";

type Script = Partial<Record<"greeting" | "EHLO" | "AUTH" | "MAIL" | "RCPT" | "DATA" | "END" | "QUIT", string | null>>;

const DEFAULT_SCRIPT: Required<Script> = {
  greeting: "220 smtp.test ready\r\n",
  EHLO: "250-smtp.test hello\r\n250-SIZE 35882577\r\n250 AUTH PLAIN LOGIN\r\n",
  AUTH: "235 2.7.0 Accepted\r\n",
  MAIL: "250 OK\r\n",
  RCPT: "250 OK\r\n",
  DATA: "354 go ahead\r\n",
  END: "250 queued\r\n",
  QUIT: "221 bye\r\n",
};

const servers: net.Server[] = [];
after(() => servers.forEach((s) => s.close()));

/** A fake SMTP server. A null reply means "stay silent". */
async function fakeServer(script: Script = {}) {
  const reply = { ...DEFAULT_SCRIPT, ...script };
  const commands: string[] = [];
  let data = "";
  const server = net.createServer((socket) => {
    let buffer = "";
    let inData = false;
    const say = (text: string | null) => {
      if (text !== null) socket.write(text);
    };
    say(reply.greeting);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (inData) {
        const end = buffer.indexOf("\r\n.\r\n");
        if (end === -1) return;
        data = buffer.slice(0, end);
        buffer = "";
        inData = false;
        commands.push("<message>");
        say(reply.END);
        return;
      }
      let eol: number;
      while ((eol = buffer.indexOf("\r\n")) !== -1 && !inData) {
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        commands.push(line);
        if (line.startsWith("EHLO")) say(reply.EHLO);
        else if (line.startsWith("AUTH PLAIN")) say(reply.AUTH);
        else if (line.startsWith("MAIL FROM")) say(reply.MAIL);
        else if (line.startsWith("RCPT TO")) say(reply.RCPT);
        else if (line === "DATA") {
          say(reply.DATA);
          inData = true;
        } else if (line === "QUIT") {
          say(reply.QUIT);
          socket.end();
        }
      }
    });
    socket.on("error", () => {});
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  const sockets: net.Socket[] = [];
  let opened = 0;
  const factory: SocketFactory = () => {
    opened += 1;
    const socket = net.connect(port, "127.0.0.1");
    sockets.push(socket);
    return socket;
  };
  return { factory, commands, sockets, data: () => data, opened: () => opened };
}

const CONFIG = { user: "sender@gmail.test", password: "app-pass-word-1234", timeoutMs: 2000 };
const MESSAGE = { to: "learner@example.test", subject: "Hello there", text: "Line one\nLine two" };

describe("smtp: happy path", () => {
  it("sends the exact command sequence", async () => {
    const server = await fakeServer();
    await sendMail(CONFIG, MESSAGE, server.factory);
    assert.deepEqual(server.commands, [
      "EHLO speaking-coach.invalid",
      `AUTH PLAIN ${Buffer.from("\0sender@gmail.test\0app-pass-word-1234").toString("base64")}`,
      "MAIL FROM:<sender@gmail.test>",
      "RCPT TO:<learner@example.test>",
      "DATA",
      "<message>",
      "QUIT",
    ]);
    assert.ok(server.sockets[0].destroyed, "the socket is destroyed on the success path");
  });

  it("produces a well-formed plain-text, base64 message", async () => {
    const server = await fakeServer();
    await sendMail({ ...CONFIG, fromName: "Speaking Coach" }, { ...MESSAGE, text: "x".repeat(200) + "\n.dotted line" }, server.factory);
    const [head, ...bodyParts] = server.data().split("\r\n\r\n");
    const headers = Object.fromEntries(head.split("\r\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 2)]));
    assert.equal(headers["From"], "Speaking Coach <sender@gmail.test>");
    assert.equal(headers["To"], "learner@example.test");
    assert.equal(headers["Subject"], "Hello there");
    assert.match(headers["Message-ID"], /^<[0-9a-f]{24}@gmail\.test>$/);
    assert.match(headers["Date"], /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/);
    assert.equal(headers["MIME-Version"], "1.0");
    assert.equal(headers["Content-Type"], "text/plain; charset=utf-8");
    assert.equal(headers["Content-Transfer-Encoding"], "base64");
    const lines = bodyParts.join("\r\n\r\n").split("\r\n");
    assert.ok(lines.every((l) => l.length <= 76), "76-character lines");
    assert.equal(Buffer.from(lines.join(""), "base64").toString("utf8"), "x".repeat(200) + "\n.dotted line");
  });

  it("encodes a non-ASCII subject and from name as RFC 2047 and the body as UTF-8", () => {
    const raw = buildMessage({
      from: "sender@gmail.test",
      fromName: "Café Coach",
      to: "learner@example.test",
      subject: "Bonjour à tous — 你好",
      text: "Voilà \u{1F600}",
    });
    const subject = /^Subject: ([\s\S]*?)\r\nDate:/m.exec(raw)![1];
    assert.match(subject, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=(\r\n =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=)*$/);
    const decoded = subject
      .split("\r\n ")
      .map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8"))
      .join("");
    assert.equal(decoded, "Bonjour à tous — 你好");
    assert.match(raw, /^From: =\?UTF-8\?B\?/m);
    const body = raw.split("\r\n\r\n")[1].replace(/\r\n/g, "");
    assert.equal(Buffer.from(body, "base64").toString("utf8"), "Voilà \u{1F600}");
  });

  it("dot-stuffs any DATA line that starts with a dot", () => {
    assert.equal(toDataBlock("a\r\n.b\r\n..c"), "a\r\n..b\r\n...c\r\n.\r\n");
  });
});

describe("smtp: replies", () => {
  it("parses multi-line replies: 250- continues, 250 ends", async () => {
    const server = await fakeServer({
      greeting: "220-first line\r\n220 smtp.test ready\r\n",
      EHLO: "250-a\r\n250-b\r\n250-c\r\n250 d\r\n",
    });
    await sendMail(CONFIG, MESSAGE, server.factory);
    assert.equal(server.commands.at(-1), "QUIT");
  });

  it("handles replies split across TCP chunks", async () => {
    const server = await fakeServer({ greeting: "220 sm" });
    // The rest of the greeting arrives later through a second write.
    const factory: SocketFactory = (o) => {
      const socket = server.factory(o);
      setTimeout(() => socket.emit("data", Buffer.from("tp.test ready\r\n")), 50);
      return socket;
    };
    await sendMail(CONFIG, MESSAGE, factory);
  });

  it("a 535 on AUTH throws a fixed error carrying only the code, and never the server text", async () => {
    const server = await fakeServer({ AUTH: "535 5.7.8 Username and Password not accepted for secret@example.test\r\n" });
    await assert.rejects(
      () => sendMail(CONFIG, MESSAGE, server.factory),
      (error: unknown) => {
        assert.ok(error instanceof SmtpError);
        assert.equal(error.smtpKind, "reply");
        assert.equal(error.smtpCode, 535);
        const everything = `${error.message} ${error.name} ${JSON.stringify(error)} ${error.stack}`;
        assert.doesNotMatch(everything, /secret@example\.test|Username|Password not accepted/);
        assert.doesNotMatch(everything, /app-pass-word-1234|learner@example\.test/);
        return true;
      },
    );
    assert.deepEqual(server.commands.slice(-1)[0].startsWith("AUTH PLAIN"), true, "nothing is sent after a failed AUTH");
    assert.ok(server.sockets[0].destroyed);
  });

  it("an unexpected code at any step throws with that code", async () => {
    for (const [step, bad, code] of [
      ["RCPT", "550 no such user\r\n", 550],
      ["MAIL", "553 bad sender\r\n", 553],
      ["DATA", "554 no\r\n", 554],
      ["END", "452 insufficient storage\r\n", 452],
      ["EHLO", "502 unimplemented\r\n", 502],
      ["greeting", "421 busy\r\n", 421],
    ] as const) {
      const server = await fakeServer({ [step]: bad });
      await assert.rejects(
        () => sendMail(CONFIG, MESSAGE, server.factory),
        (e: unknown) => e instanceof SmtpError && e.smtpCode === code,
        step,
      );
    }
  });

  it("garbage instead of a reply is a protocol error with no code", async () => {
    const server = await fakeServer({ greeting: "hello, not SMTP\r\n" });
    await assert.rejects(
      () => sendMail(CONFIG, MESSAGE, server.factory),
      (e: unknown) => e instanceof SmtpError && e.smtpKind === "protocol" && e.smtpCode === undefined,
    );
  });
});

describe("smtp: timeout and connection failure", () => {
  it("a silent server hits the timeout and the socket is destroyed", async () => {
    const server = await fakeServer({ greeting: null });
    const started = Date.now();
    await assert.rejects(
      () => sendMail({ ...CONFIG, timeoutMs: 150 }, MESSAGE, server.factory),
      (e: unknown) => e instanceof SmtpError && e.smtpKind === "timeout",
    );
    assert.ok(Date.now() - started < 1500);
    assert.ok(server.sockets[0].destroyed);
  });

  it("a refused connection is a connection error, not a hang", async () => {
    const closed = net.createServer();
    await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
    const { port } = closed.address() as net.AddressInfo;
    await new Promise<void>((r) => closed.close(() => r()));
    await assert.rejects(
      () => sendMail(CONFIG, MESSAGE, () => net.connect(port, "127.0.0.1")),
      (e: unknown) => e instanceof SmtpError && e.smtpKind === "connection",
    );
  });
});

describe("smtp: injection is refused before any connection", () => {
  const attempts: Array<[string, typeof MESSAGE, Partial<typeof CONFIG & { fromName: string }>]> = [
    ["CRLF in the subject", { ...MESSAGE, subject: "Hi\r\nBcc: attacker@example.test" }, {}],
    ["LF in the subject", { ...MESSAGE, subject: "Hi\nBcc: attacker@example.test" }, {}],
    ["NUL in the subject", { ...MESSAGE, subject: "Hi\0there" }, {}],
    ["CRLF in to", { ...MESSAGE, to: "a@example.test\r\nRCPT TO:<b@example.test>" }, {}],
    ["LF in to", { ...MESSAGE, to: "a@example.test\nBcc: b@example.test" }, {}],
    ["NUL in to", { ...MESSAGE, to: "a@example.test\0" }, {}],
    ["two addresses, comma", { ...MESSAGE, to: "a@example.test,b@example.test" }, {}],
    ["two addresses, semicolon", { ...MESSAGE, to: "a@example.test;b@example.test" }, {}],
    ["two addresses, space", { ...MESSAGE, to: "a@example.test b@example.test" }, {}],
    ["angle brackets", { ...MESSAGE, to: "<a@example.test>" }, {}],
    ["display name form", { ...MESSAGE, to: "Name <a@example.test>" }, {}],
    ["a comment", { ...MESSAGE, to: "a@example.test (comment)" }, {}],
    ["quoted local part", { ...MESSAGE, to: "\"a b\"@example.test" }, {}],
    ["not an address", { ...MESSAGE, to: "nope" }, {}],
    ["CRLF in the from name", MESSAGE, { fromName: "Coach\r\nBcc: x@example.test" }],
    ["NUL in the from name", MESSAGE, { fromName: "Coach\0" }],
    ["CRLF in the sender", MESSAGE, { user: "s@gmail.test\r\nX: y" }],
    ["an over-long subject", { ...MESSAGE, subject: "s".repeat(500) }, {}],
    ["NUL in the body", { ...MESSAGE, text: "a\0b" }, {}],
    ["an empty password", MESSAGE, { password: "" }],
  ];

  for (const [name, message, config] of attempts) {
    it(`refuses ${name} without opening a connection`, async () => {
      const server = await fakeServer();
      await assert.rejects(
        () => sendMail({ ...CONFIG, ...config }, message, server.factory),
        (e: unknown) => e instanceof SmtpError && e.smtpKind === "invalid_message",
      );
      assert.equal(server.opened(), 0);
      assert.deepEqual(server.commands, []);
    });
  }
});

describe("GmailSmtpSender and getEmailSender", () => {
  it("sends through the injected socket factory", async () => {
    const server = await fakeServer();
    await new GmailSmtpSender(CONFIG, server.factory).send(MESSAGE);
    assert.equal(server.commands[0], "EHLO speaking-coach.invalid");
  });

  it("is chosen only when GMAIL_USER and GMAIL_APP_PASSWORD are both set", () => {
    assert.ok(getEmailSender({ GMAIL_USER: "a@gmail.test", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" }) instanceof GmailSmtpSender);
    for (const env of [{}, { GMAIL_USER: "a@gmail.test" }, { GMAIL_APP_PASSWORD: "x" }, { GMAIL_USER: " ", GMAIL_APP_PASSWORD: "x" }, { GMAIL_USER: "a@gmail.test", GMAIL_APP_PASSWORD: "  " }]) {
      assert.ok(getEmailSender(env) instanceof UnavailableEmailSender, JSON.stringify(env));
    }
  });

  it("strips the spaces Google shows in an app password", async () => {
    const server = await fakeServer();
    const sender = getEmailSender({ GMAIL_USER: "sender@gmail.test", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" });
    assert.ok(sender instanceof GmailSmtpSender);
    await new GmailSmtpSender({ user: "sender@gmail.test", password: "abcdefghijklmnop" }, server.factory).send(MESSAGE);
    assert.equal(
      server.commands[1],
      `AUTH PLAIN ${Buffer.from("\0sender@gmail.test\0abcdefghijklmnop").toString("base64")}`,
    );
  });

  it("the refusing sender still refuses with its fixed error", async () => {
    await assert.rejects(() => new UnavailableEmailSender().send(), EmailUnavailableError);
  });
});

describe("smtp: what a log may carry", () => {
  it("the auth logger summary has the kind and numeric code only", () => {
    const summary = summariseAuthError(new SmtpError("reply", 535));
    assert.deepEqual(summary, { kind: "SmtpError", smtp_kind: "reply", smtp_code: 535 });
  });
});

describe("smtp: source rules", () => {
  const dir = join(process.cwd(), "lib", "auth");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));

  it("never turns certificate verification off, anywhere in lib/auth", () => {
    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8");
      assert.doesNotMatch(source, /rejectUnauthorized\s*:\s*false/, file);
      assert.doesNotMatch(source, /NODE_TLS_REJECT_UNAUTHORIZED/, file);
    }
  });

  it("connects with tls.connect and sets servername", () => {
    const source = readFileSync(join(dir, "smtp.ts"), "utf8");
    assert.match(source, /tls\.connect\(\{ host, port, servername \}\)/);
    assert.match(source, /DEFAULT_HOST = "smtp\.gmail\.com"/);
    assert.match(source, /DEFAULT_PORT = 465/);
  });

  it("the client never puts the recipient, subject, body, password or server text in an error", () => {
    const source = readFileSync(join(dir, "smtp.ts"), "utf8");
    const throws = source.match(/new SmtpError\([^)]*\)/g) ?? [];
    assert.ok(throws.length > 0);
    for (const t of throws) assert.match(t, /^new SmtpError\("[a-z_]+"(, (code|\d+))?\)$|^new SmtpError\(smtpKind, smtpCode\)$/, t);
    assert.match(source, /super\("SMTP delivery failed\."\)/);
  });
});
