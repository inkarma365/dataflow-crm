import type { Deps, Mailer, NotifyPayload } from "@/server/deps";

type SentMail = Parameters<Mailer["send"]>[0];

/**
 * Test dependencies. `now` is fixed at 2026-12-02T09:00:00Z; the mailer and
 * notify record every call into `sent` / `notified`.
 * Usage: `const { deps, sent, notified } = testDeps({ baseUrl: "..." })`.
 */
export function testDeps(overrides: Partial<Deps> = {}): {
  deps: Deps;
  sent: SentMail[];
  notified: NotifyPayload[];
} {
  const sent: SentMail[] = [];
  const notified: NotifyPayload[] = [];
  const deps: Deps = {
    now: () => new Date("2026-12-02T09:00:00Z"),
    mailer: {
      async send(msg) {
        sent.push(msg);
      },
    },
    notify: async (p) => {
      notified.push(p);
    },
    baseUrl: "http://localhost:3000",
    ...overrides,
  };
  return { deps, sent, notified };
}
