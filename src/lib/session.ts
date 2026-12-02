import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { auth } from "./auth";
import { loginUrl, NEXT_PATH_HEADER } from "./safe-next";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
};

/** Current user from the session cookie, or null. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const u = session.user;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role === "admin" ? "admin" : "user",
  };
}

/**
 * Real session check (the proxy only checks cookie presence). Without a session it redirects
 * to `/login?next=<current path>` (path forwarded by the proxy, sanitized by safeNext).
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(loginUrl((await headers()).get(NEXT_PATH_HEADER)));
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "admin") forbidden();
  return user;
}
