import { detailsRequest } from "@/server/places";
import { placesRoute } from "@/server/places-route";

/** POST /api/places/details (Google Places proxy, session required: see server/places.ts). */
export function POST(req: Request) {
  return placesRoute(req, detailsRequest);
}
