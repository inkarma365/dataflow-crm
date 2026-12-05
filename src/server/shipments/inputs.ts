/** Input schemas shared by the shipment services. */
import { z } from "@/lib/zod-it";
import { SHIPMENT_DIRECTIONS } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import { parcelSchema } from "@/server/settings";

const MAX_INSURANCE_CENTS = 5_000_000; // 50.000,00 €
export const MAX_PRICE_CENTS = 1_000_000; // 10.000,00 €

export const parcelsInput = z.array(parcelSchema, { error: "Colli non validi" }).min(1, "Aggiungi almeno un collo").max(10, "Al massimo 10 colli");
export const insuranceInput = z
  .number({ error: "Valore assicurato non valido" })
  .int("Valore assicurato non valido")
  .min(0, "Valore assicurato non valido")
  .max(MAX_INSURANCE_CENTS, `Il valore assicurato non può superare ${formatEuro(MAX_INSURANCE_CENTS)}`)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));
export const idInput = z.string().min(1).max(100);
export const directionInput = z.enum(SHIPMENT_DIRECTIONS, { error: "Tipo di spedizione non valido" });

export const idOnly = z.object({ shipmentId: idInput }).strict();
