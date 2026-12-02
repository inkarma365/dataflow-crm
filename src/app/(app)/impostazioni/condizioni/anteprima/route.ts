import { z } from "zod";
import { getDb } from "@/db/client";
import { CONDITIONS_MAX, daysField } from "@/domain/settings-validation";
import { requireAdmin } from "@/lib/session";
import { renderConditionsPreview } from "@/pdf/conditions-preview";
import { publicBaseUrl } from "@/server/deps";
import { jsonError, renderPdf } from "@/server/pdf-response";

export const runtime = "nodejs";

const form = z.object({
  workspace: z.enum(["rd", "re"]),
  text: z.string().max(CONDITIONS_MAX),
  custodyDays: z.coerce.number().pipe(daysField("custodyDays")),
  workCopyDays: z.coerce.number().pipe(daysField("workCopyDays")),
});

/**
 * POST (form) → sample receipt with the posted, unsaved conditions text, marked "ANTEPRIMA".
 * Admin only; a POST body keeps the long text out of URLs and logs.
 */
export async function POST(req: Request) {
  await requireAdmin(); // 403 for operators (authInterrupts), login redirect without a session
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin && origin !== publicBaseUrl()) {
    return jsonError(403, "Origine non consentita");
  }
  let data: FormData;
  try {
    data = await req.formData();
  } catch {
    return jsonError(400, "Richiesta non valida");
  }
  const parsed = form.safeParse(Object.fromEntries(data));
  if (!parsed.success) return jsonError(422, parsed.error.issues[0]?.message ?? "Dati non validi");
  return renderPdf(
    () => renderConditionsPreview(getDb(), parsed.data, publicBaseUrl()),
    `anteprima-condizioni-${parsed.data.workspace}.pdf`,
    "conditions-preview",
  );
}
