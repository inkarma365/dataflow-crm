/**
 * Client IP behind CloudPanel's nginx: the first entry of `x-forwarded-for`, else `x-real-ip`,
 * else null. Only used to record who answered a quote (not for authorisation).
 */
export function clientIp(h: { get(name: string): string | null }): string | null {
  const first = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = first || h.get("x-real-ip")?.trim() || "";
  return ip ? ip.slice(0, 64) : null;
}
