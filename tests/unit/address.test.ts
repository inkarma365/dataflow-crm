import { describe, expect, it } from "vitest";
import {
  addressPartsSchema,
  emptyAddressParts,
  formatAddress,
  provinceCode,
  shippingPhone,
  validateForShipping,
  type AddressParts,
  type ShipmentParty,
} from "@/domain/address";
import { PROVINCES } from "@/domain/provinces";

const giovecca: AddressParts = {
  ...emptyAddressParts(),
  street: "Corso della Giovecca",
  number: "47/4",
  postalCode: "44121",
  city: "Ferrara",
  province: "FE",
};

const party = (over: Partial<ShipmentParty> = {}): ShipmentParty => ({
  ...giovecca,
  name: "Mario Rossi",
  phone: "+39 347 123 4567",
  email: "mario@example.com",
  ...over,
});

describe("provinceCode", () => {
  it("accepts a valid code, any case", () => {
    expect(provinceCode("FE")).toBe("FE");
    expect(provinceCode(" rm ")).toBe("RM");
  });
  it("rejects an unknown two-letter code", () => expect(provinceCode("XX")).toBeNull());
  it.each([
    ["Latina", "LT"],
    ["Città metropolitana di Milano", "MI"],
    ["Citta' metropolitana di Roma Capitale", "RM"],
    ["Provincia di Ferrara", "FE"],
    ["Bolzano/Bozen", "BZ"],
    ["Provincia autonoma di Bolzano - Alto Adige", "BZ"],
    ["Bozen", "BZ"],
    ["Valle d'Aosta/Vallée d'Aoste", "AO"],
    ["Provincia dell'Aquila", "AQ"],
    ["L’Aquila", "AQ"],
    ["Provincia della Spezia", "SP"],
    ["Forlì-Cesena", "FC"],
    ["Forli Cesena", "FC"],
    ["Provincia di Monza e della Brianza", "MB"],
    ["Libero consorzio comunale di Ragusa", "RG"],
    ["Metropolitan City of Rome", "RM"],
    ["Reggio nell'Emilia", "RE"],
    ["Città metropolitana di Reggio Calabria", "RC"],
    ["Barletta-Andria-Trani", "BT"],
    ["Sud Sardegna", "SU"],
  ])("%s → %s", (input, code) => expect(provinceCode(input)).toBe(code));
  it("returns null for unknown names and empty input", () => {
    expect(provinceCode("Atlantide")).toBeNull();
    expect(provinceCode("")).toBeNull();
    expect(provinceCode(null)).toBeNull();
  });
  it("covers every current province (107 plus the Sardinian codes)", () => {
    expect(Object.keys(PROVINCES).length).toBeGreaterThanOrEqual(107);
    for (const [code, p] of Object.entries(PROVINCES)) expect(provinceCode(p.name)).toBe(code);
  });
});

describe("formatAddress", () => {
  it("formats an Italian address", () => expect(formatAddress(giovecca)).toBe("Corso della Giovecca 47/4, 44121 Ferrara (FE)"));
  it("uses the road kilometre when there is no number", () =>
    expect(formatAddress({ ...giovecca, street: "Strada Statale 16", number: null, kmNumber: "120" })).toBe(
      "Strada Statale 16 km 120, 44121 Ferrara (FE)",
    ));
  it("formats a foreign address with the country name", () =>
    expect(formatAddress({ ...giovecca, street: "Bahnhofstrasse", number: "1", postalCode: "8001", city: "Zürich", province: "", country: "CH" })).toBe(
      "Bahnhofstrasse 1, 8001 Zürich, Svizzera",
    ));
  it("skips empty parts", () => expect(formatAddress({ ...emptyAddressParts(), city: "Ferrara", province: "FE" })).toBe("Ferrara (FE)"));
});

describe("addressPartsSchema", () => {
  it("accepts and normalizes a manual address", () => {
    const r = addressPartsSchema.parse({ ...giovecca, street: "  Corso della Giovecca ", province: "Provincia di Ferrara", country: "it", number: "snc" });
    expect(r.street).toBe("Corso della Giovecca");
    expect(r.province).toBe("FE");
    expect(r.country).toBe("IT");
    expect(r.number).toBe("SNC");
  });
  it("accepts an empty (optional) address", () => expect(addressPartsSchema.safeParse(emptyAddressParts()).success).toBe(true));
  it.each([
    ["street", "x".repeat(81)],
    ["city", "x".repeat(31)],
    ["number", "123456"],
    ["postalCode", "1".repeat(16)],
  ])("rejects %s over the Paccofacile limit", (field, value) =>
    expect(addressPartsSchema.safeParse({ ...giovecca, [field]: value }).success).toBe(false));
  it("rejects an unknown province and unknown keys", () => {
    expect(addressPartsSchema.safeParse({ ...giovecca, province: "Atlantide" }).success).toBe(false);
    expect(addressPartsSchema.safeParse({ ...giovecca, lat: 1 }).success).toBe(false);
  });
  it("turns empty optional strings into null", () => {
    const r = addressPartsSchema.parse({ ...giovecca, intercom: "  ", notes: "" });
    expect(r.intercom).toBeNull();
    expect(r.notes).toBeNull();
  });
});

describe("validateForShipping", () => {
  it("accepts a complete party", () => expect(validateForShipping(party())).toEqual({}));
  it("requires name and phone (Paccofacile save)", () => {
    const e = validateForShipping(party({ name: " ", phone: "" }));
    expect(e.name).toBeTruthy();
    expect(e.phone).toBe("Il corriere ha bisogno di un numero di telefono.");
  });
  it("requires the house number or the road kilometre, accepts SNC", () => {
    expect(validateForShipping(party({ number: null })).number).toBe("Manca il civico. Se non c'è, scrivi SNC.");
    expect(validateForShipping(party({ number: null, kmNumber: "12" }))).toEqual({});
    expect(validateForShipping(party({ number: "SNC" }))).toEqual({});
  });
  it("requires street, CAP, city and province code", () => {
    const e = validateForShipping(party({ street: "", postalCode: "", city: "", province: "" }));
    expect(Object.keys(e).sort()).toEqual(["city", "postalCode", "province", "street"]);
  });
  it("checks the Italian CAP shape, keeps a generic CAP", () => {
    expect(validateForShipping(party({ postalCode: "4412" })).postalCode).toBeTruthy();
    expect(validateForShipping(party({ postalCode: "00100" }))).toEqual({}); // generic Rome CAP: allowed
  });
  it("normalizes a long province name", () => expect(validateForShipping(party({ province: "Provincia di Ferrara" }))).toEqual({}));
  it("does not require a province abroad", () =>
    expect(validateForShipping(party({ country: "CH", province: "", postalCode: "8001", city: "Zürich" }))).toEqual({}));
  it("measures the phone without spaces (15 characters max)", () => {
    expect(shippingPhone("+39 351 335 7923")).toBe("+393513357923");
    expect(validateForShipping(party({ phone: "+39 0532 123 456 789 0" })).phone).toMatch(/troppo lungo/);
  });
  it("does not require the email", () => expect(validateForShipping(party({ email: null }))).toEqual({}));
});
