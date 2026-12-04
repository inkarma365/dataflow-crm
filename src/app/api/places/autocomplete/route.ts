import { autocompleteRequest } from "@/server/places";
import { placesRoute } from "@/server/places-route";

/** POST /api/places/autocomplete (Google Places proxy, session required: see server/places.ts). */
export function POST(req: Request) {
  return placesRoute(req, autocompleteRequest);
}
