import type { Deps, Mailer, NotifyPayload } from "@/server/deps";
import { createFakePaccofacileClient, createFakeState, type FakePaccofacileState } from "@/server/paccofacile/fake";

type SentMail = Parameters<Mailer["send"]>[0];

/**
 * Test dependencies. `now` is fixed at 2026-12-02T09:00:00Z; the mailer and
 * notify record every call into `sent` / `notified`. `shipping` is a fresh in-memory Paccofacile
 * fake (`paccofacile`: credit, call counters, injected failures), always configured.
 * Usage: `const { deps, sent, notified, paccofacile } = testDeps({ baseUrl: "..." })`.
 */
export function testDeps(overrides: Partial<Deps> = {}): {
  deps: Deps;
  sent: SentMail[];
  notified: NotifyPayload[];
  paccofacile: FakePaccofacileState;
} {
  const sent: SentMail[] = [];
  const notified: NotifyPayload[] = [];
  const now = overrides.now ?? (() => new Date("2026-12-02T09:00:00Z"));
  const paccofacile = createFakeState({ now });
  const deps: Deps = {
    now,
    mailer: {
      async send(msg) {
        sent.push(msg);
      },
    },
    notify: async (p) => {
      notified.push(p);
    },
    baseUrl: "http://localhost:3000",
    shipping: () => createFakePaccofacileClient(paccofacile),
    places: null,
    ...overrides,
  };
  return { deps, sent, notified, paccofacile };
}
