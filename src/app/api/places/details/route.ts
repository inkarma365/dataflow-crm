import { detailsRequest } from "@/server/places";
import { placesRoute } from "@/server/places-route";

/** GET /api/places/details (Google Places proxy, session required: see server/places.ts). */
export function GET(req: Request) {
  return placesRoute(req, detailsRequest);
}
