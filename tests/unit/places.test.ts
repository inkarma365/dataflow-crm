import { describe, expect, it, vi } from "vitest";
import { addressState } from "@/components/address/address-summary";
import { addressFieldErrors } from "@/domain/address";
import { missingParts, placeToAddress, type PlaceComponent } from "@/domain/places-mapping";
import { answersUnauthorizedJson, isPublicPath } from "@/lib/public-paths";
import { bodyParams } from "@/server/places-route";
import {
  AUTOCOMPLETE_FIELD_MASK,
  autocompleteRequest,
  createFakePlacesClient,
  createPlacesClient,
  createRateLimiter,
  detailsRequest,
  PLACES_UNAVAILABLE,
  placesClient,
  placesEnabled,
  type Fetch,
} from "@/server/places";

const part = (type: string, longText: string, shortText = longText): PlaceComponent => ({ types: [type], longText, shortText });
const GIOVECCA = [
  part("street_number", "47"),
  part("route", "Corso della Giovecca", "C.so della Giovecca"),
  part("locality", "Ferrara"),
  part("administrative_area_level_3", "Ferrara"),
  part("administrative_area_level_2", "Provincia di Ferrara", "FE"),
  part("country", "Italia", "IT"),
  part("postal_code", "44121"),
];
const TOKEN = "0b6a1c2e-token";

function fakeFetch(body: unknown, status = 200) {
  return vi.fn<Fetch>(async () => new Response(JSON.stringify(body), { status }));
}
const ctx = (client: ReturnType<typeof placesClient>, allow = createRateLimiter()) => ({ userId: "u1", client, allow, now: 0 });

describe("placeToAddress", () => {
  it("fills the structured address with the plate code and marks it from Google", () => {
    const a = placeToAddress(GIOVECCA, "pid", 123);
    expect(a).toMatchObject({ street: "Corso della Giovecca", number: "47", postalCode: "44121", city: "Ferrara", province: "FE", country: "IT", source: "google", placeId: "pid", verifiedAt: 123 });
    expect(addressFieldErrors(a)).toEqual({});
    expect(missingParts(a)).toEqual([]);
    expect(addressState(a)).toBe("verificato");
  });

  it("takes the comune over the frazione and converts a long province name", () => {
    const a = placeToAddress([part("locality", "Porotto"), part("administrative_area_level_3", "Ferrara"), part("administrative_area_level_2", "Città Metropolitana di Bologna")], "p", 1);
    expect(a.city).toBe("Ferrara");
    expect(a.province).toBe("BO");
  });

  it("reports what is missing", () => {
    const a = placeToAddress([part("route", "Via Bologna"), part("locality", "Ferrara"), part("country", "Italia", "IT")], "p", 1);
    expect(a.number).toBeNull();
    expect(missingParts(a)).toEqual(["number", "postalCode", "province"]);
    expect(addressState(a)).toBe("da_completare");
    expect(addressState({ ...a, number: "SNC", postalCode: "44124", province: "FE" })).toBe("verificato");
  });
});

describe("Places client", () => {
  it("autocompletes with the key in a header, a minimal field mask and Italy only", async () => {
    const fetch = fakeFetch({
      suggestions: [
        { placePrediction: { placeId: "a", text: { text: "Corso della Giovecca, 47, Ferrara" }, structuredFormat: { mainText: { text: "Corso della Giovecca, 47" }, secondaryText: { text: "Ferrara FE" } } } },
        { queryPrediction: {} },
      ],
    });
    const found = await createPlacesClient("secret", fetch).autocomplete({ input: "giovecca", sessionToken: TOKEN });
    expect(found).toEqual([{ id: "a", mainText: "Corso della Giovecca, 47", secondaryText: "Ferrara FE" }]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://places.googleapis.com/v1/places:autocomplete");
    expect(url).not.toContain("secret");
    expect(init.headers).toMatchObject({ "X-Goog-Api-Key": "secret", "X-Goog-FieldMask": AUTOCOMPLETE_FIELD_MASK });
    expect(JSON.parse(String(init.body))).toEqual({ input: "giovecca", sessionToken: TOKEN, languageCode: "it", regionCode: "it", includedRegionCodes: ["it"] });
  });

  it("closes the session with the details call and the Essentials field mask", async () => {
    const fetch = fakeFetch({ addressComponents: GIOVECCA, formattedAddress: "x" });
    const a = await createPlacesClient("secret", fetch, () => new Date(5)).details({ placeId: "pid", sessionToken: TOKEN });
    expect(a).toMatchObject({ province: "FE", verifiedAt: 5 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`https://places.googleapis.com/v1/places/pid?sessionToken=${TOKEN}&languageCode=it&regionCode=IT`);
    expect(init.headers).toMatchObject({ "X-Goog-FieldMask": "addressComponents,formattedAddress" });
  });

  it("exists only with a key (or the fake transport)", () => {
    expect(placesClient({})).toBeNull();
    expect(placesClient({ GOOGLE_PLACES_API_KEY: "  " })).toBeNull();
    expect(placesEnabled({})).toBe(false);
    expect(placesClient({ GOOGLE_PLACES_API_KEY: "k" })).not.toBeNull();
    expect(placesEnabled({ PLACES_TRANSPORT: "fake" })).toBe(true);
  });

  it("fake transport answers without network", async () => {
    const fake = createFakePlacesClient();
    const [first] = await fake.autocomplete({ input: "giovecca ferrara", sessionToken: TOKEN });
    expect((await fake.details({ placeId: first.id, sessionToken: TOKEN })).street).toBe("Corso della Giovecca");
  });
});

describe("/api/places requests", () => {
  const q = (s: Record<string, string>) => new URLSearchParams(s);

  it("answers 503 disabled without a key", async () => {
    expect(await autocompleteRequest(q({ q: "giovecca", s: TOKEN }), ctx(null))).toEqual({ status: 503, body: { disabled: true } });
  });

  it("refuses short or long text, a bad token and a bad place id without calling Google", async () => {
    const fetch = fakeFetch({});
    const c = ctx(createPlacesClient("k", fetch));
    for (const params of [{ q: "ab", s: TOKEN }, { q: "a".repeat(121), s: TOKEN }, { q: "giovecca", s: "x" }]) {
      expect((await autocompleteRequest(q(params), c)).status).toBe(400);
    }
    expect((await detailsRequest(q({ id: "../x", s: TOKEN }), c)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("limits a user to 30 requests in 10 seconds", async () => {
    const allow = createRateLimiter();
    const client = createFakePlacesClient();
    const at = (now: number, userId = "u1") => autocompleteRequest(q({ q: "giovecca", s: TOKEN }), { userId, client, allow, now });
    for (let i = 0; i < 30; i++) expect((await at(i)).status).toBe(200);
    expect((await at(31)).status).toBe(429);
    expect((await at(31, "u2")).status).toBe(200);
    expect((await at(10_001)).status).toBe(200);
  });

  it("turns a Google error into the manual-entry message, logging neither text nor key", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await autocompleteRequest(q({ q: "giovecca", s: TOKEN }), ctx(createPlacesClient("secret", fakeFetch({ error: {} }, 403))));
    expect(r).toEqual({ status: 502, body: { error: PLACES_UNAVAILABLE } });
    expect(log.mock.calls.flat().join(" ")).toBe("[places] Google Places HTTP 403");
    log.mockRestore();
  });

  it("reads the text from a small JSON body, never from the URL", async () => {
    const post = (body: string, url = "http://x/api/places/autocomplete") => new Request(url, { method: "POST", body });
    expect(Object.fromEntries((await bodyParams(post(JSON.stringify({ q: "via roma", s: TOKEN, x: "y", id: 3 }))))!)).toEqual({ q: "via roma", s: TOKEN });
    expect(Object.fromEntries((await bodyParams(post("{}", "http://x/api/places/autocomplete?q=via+roma")))!)).toEqual({});
    for (const bad of ["", "nope", "[1]", "null", JSON.stringify({ q: "a".repeat(3000) })]) expect(await bodyParams(post(bad))).toBeNull();
  });

  it("is not public, and without a session the proxy answers 401 JSON", () => {
    for (const path of ["/api/places/autocomplete", "/api/places/details"]) {
      expect(isPublicPath(path)).toBe(false);
      expect(answersUnauthorizedJson("POST", path)).toBe(true);
    }
  });
});
