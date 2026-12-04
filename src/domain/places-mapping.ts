/**
 * Google Places (New) `addressComponents` → the CRM's structured address (design spec "Google
 * Places"; research §3). Pure. Google does not document the Italian hierarchy: the comune is
 * `administrative_area_level_3` (else `locality`, which may be the frazione) and the province is
 * `administrative_area_level_2`, normalized to the plate code with `provinceCode` when it comes in
 * the long form. Every field stays editable after the pick.
 * TODO(task0): verificare il mapping su 15–20 indirizzi italiani reali.
 */
import { emptyAddressParts, NO_HOUSE_NUMBER, type AddressParts } from "./address";
import { isProvinceCode, provinceCode } from "./provinces";

export type PlaceComponent = { longText?: string; shortText?: string; types?: string[] };

export function placeToAddress(components: PlaceComponent[], placeId: string, verifiedAt: number): AddressParts {
  const get = (type: string) => components.find((c) => c.types?.includes(type));
  const long = (...types: string[]) => {
    for (const t of types) {
      const v = get(t)?.longText?.trim();
      if (v) return v;
    }
    return "";
  };
  const country = get("country")?.shortText?.trim().toUpperCase() || "IT";
  const area = get("administrative_area_level_2");
  const short = area?.shortText?.trim() ?? "";
  const province = country !== "IT" ? "" : isProvinceCode(short) ? short : (provinceCode(area?.longText) ?? provinceCode(short) ?? "");
  const number = long("street_number");
  return {
    ...emptyAddressParts(),
    street: long("route"),
    number: !number ? null : number.toUpperCase() === NO_HOUSE_NUMBER ? NO_HOUSE_NUMBER : number,
    postalCode: long("postal_code"),
    city: long("administrative_area_level_3", "locality", "postal_town"),
    province,
    country,
    source: "google",
    placeId,
    verifiedAt,
  };
}

export type RequiredPart = "street" | "number" | "postalCode" | "city" | "province";

/** What a shipment still needs after a pick, in the order of the fields. */
export function missingParts(p: AddressParts): RequiredPart[] {
  const out: RequiredPart[] = [];
  if (!p.street.trim()) out.push("street");
  if (!p.number?.trim() && !p.kmNumber?.trim()) out.push("number");
  if (!p.postalCode.trim()) out.push("postalCode");
  if (!p.city.trim()) out.push("city");
  if ((p.country || "IT") === "IT" && !p.province.trim()) out.push("province");
  return out;
}
