import { autocompleteRequest } from "@/server/places";
import { placesRoute } from "@/server/places-route";

/** GET /api/places/autocomplete (Google Places proxy, session required: see server/places.ts). */
export function GET(req: Request) {
  return placesRoute(req, autocompleteRequest);
}
