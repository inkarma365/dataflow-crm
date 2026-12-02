/**
 * Header our nginx sets to the address it received the request from (`$remote_addr`), replacing
 * whatever the client sent. Better Auth reads the client IP from the same header (auth-core.ts).
 */
export const CLIENT_IP_HEADER = "x-real-ip";

/**
 * Client IP behind CloudPanel's nginx, as evidence for quote answers and link signatures (never
 * for authorisation). Only what our proxies add is trusted:
 * - `x-real-ip` when present;
 * - otherwise the `x-forwarded-for` entry at `length - TRUSTED_PROXY_HOPS` (default 1): the hop
 *   appended by the last trusted proxy. The leftmost entries are whatever the client sent.
 * Returns null when nothing trustworthy is available.
 */
export function clientIp(
  h: { get(name: string): string | null },
  env: Record<string, string | undefined> = process.env,
): string | null {
  const real = h.get(CLIENT_IP_HEADER)?.trim();
  if (real) return real.slice(0, 64);
  const parsed = Number.parseInt(env.TRUSTED_PROXY_HOPS ?? "", 10);
  const hops = Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
  const chain = (h.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const ip = chain[chain.length - hops];
  return ip ? ip.slice(0, 64) : null;
}
