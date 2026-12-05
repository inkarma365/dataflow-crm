import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";
import { isExposedAuthRoute } from "@/lib/auth-routes";

const handler = toNextJsHandler(auth);

const exposedOnly = (handle: (request: Request) => Promise<Response>) => async (request: Request) =>
  isExposedAuthRoute(request.method, new URL(request.url).pathname) ? handle(request) : new Response("Not Found", { status: 404 });

export const GET = exposedOnly(handler.GET);
export const POST = exposedOnly(handler.POST);
