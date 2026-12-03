/**
 * Internal header carrying the client IP computed by `clientIp` in the proxy (src/proxy.ts). The
 * proxy always overwrites it (or removes it), so a client-sent copy never arrives. Better Auth reads
 * the client IP from this header only (auth-core.ts): rate limiting and sessions follow the same rule.
 */
export const TRUSTED_IP_HEADER = "x-dataflow-client-ip";

/**
 * Client IP, as evidence for quote answers and link signatures and as Better Auth's rate-limit key
 * (never for authorisation). Exactly one source is trusted, chosen by `TRUSTED_PROXY_HOPS`:
 * - unset (or empty): `X-Real-IP`, which our nginx sets to `$remote_addr`, overwriting any client
 *   value (`proxy_set_header X-Real-IP $remote_addr;` is required). `X-Forwarded-For` is ignored.
 * - `N` ≥ 1: the `X-Forwarded-For` entry appended by the Nth trusted proxy from the right (1 = nginx
 *   only, 2 = a CDN in front of nginx). `X-Real-IP` is ignored: in this mode nobody overwrites it.
 * - `0`: no proxy in front of the app. No header is trusted, the IP is unknown (null).
 * - anything else: misconfigured, nothing is trusted (the production start-up check refuses it).
 */
export function clientIp(
  h: { get(name: string): string | null },
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw) {
    const real = h.get("x-real-ip")?.trim();
    return real ? real.slice(0, 64) : null;
  }
  if (!/^\d+$/.test(raw)) return null;
  const hops = Number(raw);
  if (hops === 0) return null;
  const chain = (h.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const ip = chain[chain.length - hops];
  return ip ? ip.slice(0, 64) : null;
}
