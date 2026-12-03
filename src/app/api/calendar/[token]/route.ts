import { getDb } from "@/db/client";
import { getDeps } from "@/server/deps";
import { calendarFeedResponse } from "@/server/events";

/**
 * Personal ICS feed (Google / Apple Calendar subscription). Public path (src/lib/public-paths.ts):
 * the random token is the only authorization, checked in calendarFeedResponse.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/calendar/[token]">) {
  const { token } = await ctx.params;
  return calendarFeedResponse(getDb(), token, getDeps());
}
