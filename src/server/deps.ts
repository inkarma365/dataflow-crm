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

/** Real dependencies. Mailer and notify are logging stubs until Tasks 9 / 13. */
export function getDeps(): Deps {
  return {
    now: () => new Date(),
    mailer: {
      async send(msg) {
        console.log(`[mailer:stub] to=${msg.to} subject=${msg.subject}`);
      },
    },
    notify: async (p) => {
      console.log(`[notify:stub] ${p.userIds.join(",")} ${p.title}`);
    },
    baseUrl: process.env.PUBLIC_BASE_URL ?? "http://localhost:3000",
  };
}
