import { getMailer } from "./mailer";

export type Mailer = {
  send(msg: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    attachments?: { filename: string; content: Buffer }[];
  }): Promise<void>;
};

export type NotifyPayload = {
  userIds: string[];
  title: string;
  body: string;
  url: string;
};

export type Deps = {
  now: () => Date;
  mailer: Mailer;
  notify: (p: NotifyPayload) => Promise<void>;
  baseUrl: string;
};

/** `PUBLIC_BASE_URL` without trailing slash (links in emails, QR codes). */
export function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

/** Real dependencies. `notify` is a logging stub until Task 13. */
export function getDeps(): Deps {
  return {
    now: () => new Date(),
    mailer: getMailer(),
    notify: async (p) => {
      console.log(`[notify:stub] ${p.userIds.join(",")} ${p.title}`);
    },
    baseUrl: publicBaseUrl(),
  };
}
