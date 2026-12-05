/**
 * Paccofacile REST API: request bodies (as the API wants them) and parsed results (our shape, cents).
 * Sources: skill `paccofacile-api`, references/*.md and risposte-verificate.md (real responses
 * observed in live on 2026-12-04). The success responses of save, buy, label and detail were never
 * observed: their parsed types keep `raw` and the parsers are defensive (see client.ts).
 */
import type { ShippingEnvironment } from "@/domain/shipping-types";

export type PaccofacileConfig = {
  environment: ShippingEnvironment;
  accountNumber: string;
  token: string;
  apiKey: string;
};

/** The subset of `fetch` the client uses (a fake in tests and e2e). */
export type Transport = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

/** Locality only: what `quote` needs (no personal data). */
export type PfLocality = {
  iso_code: string;
  postal_code: string;
  city: string;
  StateOrProvinceCode: string;
};

/** Full address for `save`: `building_number` or `km_number`. */
export type PfAddress = PfLocality & {
  header_name: string;
  address: string;
  building_number?: string;
  km_number?: string;
  phone: string;
  email: string;
  note: string;
};

export type PfMoney = { amount: number; currency: "EUR" };

export type PfParcel =
  | { shipment_type: 1; weight: number; dim1: number; dim2: number; dim3: number; accessory_assurance_amount?: PfMoney }
  | { shipment_type: 5; default_size: string; accessory_assurance_amount?: PfMoney };

/** Accessories we use: insurance only (service_id 7, total = sum of the parcels). No COD. */
export type PfAccessory = { service_id: 7; amount_total: PfMoney };

export type QuoteBody = {
  shipment_service: { parcels: PfParcel[]; accessories: PfAccessory[]; package_content_type: "GOODS" };
  pickup: PfLocality;
  destination: PfLocality;
};

export type SaveBody = {
  shipment_service: QuoteBody["shipment_service"] & { service_id: number; pickup_date: string; pickup_range: "AM" | "PM" };
  pickup: PfAddress;
  destination: PfAddress;
  additional_information: { reference: string; note: string; content: string };
};

/** billing_type 1 ricevuta / 2 fattura; billing_date "1" mensile / "2" singola (string, as in the docs). */
export type BuyBody = { shipments: number[]; billing_type: 1 | 2; billing_date: "1" | "2"; payment_method: "CREDIT" };

export type LocalityQuery = { isoCode: string; search: string; postalCode?: string };

// ---------------------------------------------------------------------------
// Parsed results (amounts in cents)
// ---------------------------------------------------------------------------

export type Account = {
  customerId: string;
  firstname: string;
  lastname: string;
  email: string | null;
  company: string | null;
};

export type Credit = { creditCents: number; currency: string; pfcoin: number };

export type Carrier = {
  serviceId: number;
  serviceName: string;
  carrierId: number;
  carrierName: string;
  /** 1 = national, 2 = abroad (deduced, see risposte-verificate.md §5). */
  dove: number | null;
  /** The service name as it appears in the quote (`name`). */
  boxType: string | null;
  pickupType: number | null;
};

export type Locality = {
  postalCode: string;
  city: string;
  province: string;
  isoCode: string;
  localityId: string | null;
};

export type QuoteAccessory = { accessoryId: number; name: string; priceCents: number };

export type QuoteService = {
  serviceId: number;
  carrier: string;
  name: string;
  /** `price_total.amount`: VAT and accessories included. */
  priceTotalCents: number;
  /** `price_service.amount`: without accessories. */
  priceServiceCents: number;
  vatCents: number;
  /** First valid pickup for `save`. */
  pickupDate: string | null;
  pickupRange: "AM" | "PM" | null;
  deliveryDays: number | null;
  firstDeliveryDate: string | null;
  accessories: QuoteAccessory[];
  printerRequired: boolean;
  customsRequired: boolean;
  availableForPrivateIndividuals: boolean;
  /** The element of `services_available` as received (stored as `quoteSnapshot`). */
  raw: unknown;
};

export type QuoteResult = { services: QuoteService[] };

export type SaveResult = { pfShipmentId: number; raw: unknown };

export type BuyResult = { raw: unknown };

export type LabelDocument = { kind: string; format: string; content: Buffer };

/** `ready: false` = not prepared yet (normal right after `buy`: retry later, never an error). */
export type LabelResult = { ready: boolean; documents: LabelDocument[] };

export type DetailResult = { trackingNumbers: string[]; raw: unknown };

export interface PaccofacileClient {
  readonly environment: ShippingEnvironment;
  /** Account number of the credentials in use. */
  readonly accountNumber: string;
  account(): Promise<Account>;
  credit(): Promise<Credit>;
  carriers(): Promise<Carrier[]>;
  validateLocality(q: LocalityQuery): Promise<Locality[]>;
  /** Cached 60 s per body; `fresh` skips the cache (the check right before `save` / `buy`). */
  quote(body: QuoteBody, opts?: { fresh?: boolean }): Promise<QuoteResult>;
  save(body: SaveBody): Promise<SaveResult>;
  buy(body: BuyBody): Promise<BuyResult>;
  label(pfShipmentId: number): Promise<LabelResult>;
  detail(pfShipmentId: number): Promise<DetailResult>;
}
