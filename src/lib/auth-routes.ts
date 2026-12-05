/**
 * The only Better Auth endpoints reachable over HTTP: login, logout and the session check of the
 * release smoke test. Everything else answers 404: users are managed by server actions through
 * `auth.api`, where the rules live (never yourself or the last administrator, users are never
 * deleted), and the admin plugin's own HTTP endpoints would skip them.
 */
const EXPOSED = new Set(["POST /api/auth/sign-in/email", "POST /api/auth/sign-out", "GET /api/auth/get-session"]);

export const isExposedAuthRoute = (method: string, pathname: string): boolean => EXPOSED.has(`${method} ${pathname}`);
