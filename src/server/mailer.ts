import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import type { Mailer } from "./deps";

export type MailMessage = Parameters<Mailer["send"]>[0];

/** `${DATA_DIR}/outbox`: the test "SMTP" (one JSON file per message). */
export function outboxDir(): string {
  return path.join(path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data"), "outbox");
}

function mailFrom(): string {
  return process.env.MAIL_FROM || process.env.SMTP_USER || "Dataflow <noreply@localhost>";
}

/**
 * Writes each message to `<dir>/<epoch-ms>-<rand>.json` (attachments as name + size only).
 * Used in tests/e2e and whenever SMTP is not configured.
 */
export function outboxMailer(dir: string = outboxDir()): Mailer {
  return {
    async send(msg) {
      mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
      const now = new Date();
      const record = {
        date: now.toISOString(),
        from: mailFrom(),
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        ...(msg.html ? { html: msg.html } : {}),
        attachments: (msg.attachments ?? []).map((a) => ({ filename: a.filename, size: a.content.length })),
      };
      const file = path.join(dir, `${now.getTime()}-${randomUUID().slice(0, 8)}.json`);
      writeFileSync(/*turbopackIgnore: true*/ file, JSON.stringify(record, null, 2));
    },
  };
}

export type SmtpOptions = { host: string; port: number; user?: string; pass?: string; from: string };

export function smtpMailer(o: SmtpOptions): Mailer {
  const transporter = nodemailer.createTransport({
    host: o.host,
    port: o.port,
    secure: o.port === 465,
    auth: o.user ? { user: o.user, pass: o.pass ?? "" } : undefined,
  });
  return {
    async send(msg) {
      await transporter.sendMail({
        from: o.from,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        attachments: msg.attachments?.map((a) => ({ filename: a.filename, content: a.content })),
      });
    },
  };
}

const g = globalThis as { __crmMailer?: Mailer };

/**
 * Real mailer. `MAIL_TRANSPORT=outbox` → outbox; `smtp` (or unset) → nodemailer SMTP when
 * `SMTP_HOST` is set, otherwise the outbox with a warning in the log.
 */
export function getMailer(): Mailer {
  if (g.__crmMailer) return g.__crmMailer;
  const transport = process.env.MAIL_TRANSPORT ?? "smtp";
  const host = process.env.SMTP_HOST;
  if (transport === "outbox") {
    g.__crmMailer = outboxMailer();
  } else if (!host) {
    console.warn("[mailer] SMTP_HOST non configurato: le email vengono scritte in", outboxDir());
    g.__crmMailer = outboxMailer();
  } else {
    g.__crmMailer = smtpMailer({
      host,
      port: Number(process.env.SMTP_PORT) || 587,
      user: process.env.SMTP_USER || undefined,
      pass: process.env.SMTP_PASS || undefined,
      from: mailFrom(),
    });
  }
  return g.__crmMailer;
}
