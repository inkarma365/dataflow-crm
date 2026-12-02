import type { Db } from "@/db/client";
import { NO_EMAIL, receiptFilename } from "@/domain/documents";
import { renderReceipt } from "@/pdf/receipt";
import { requirePublicBaseUrl, type Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { SMTP_MISSING } from "@/server/mailer";
import { addNote } from "@/server/notes";
import { jobMessageContext } from "@/server/status";

export { NO_EMAIL };
export const RECEIPT_SEND_FAILED = "Invio della ricevuta non riuscito: riprova tra poco o consegnala stampata";

/**
 * Emails the customer copy of the receipt (`<code>-ricevuta.pdf`) and records an internal note
 * "Ricevuta inviata via email a <email>". Nothing is recorded when the send fails.
 */
export async function sendReceiptEmail(
  db: Db,
  input: { jobId: string; byUserId: string },
  deps: Deps,
): Promise<{ email: string }> {
  const ctx = jobMessageContext(db, input.jobId, deps.baseUrl);
  if (!ctx) throw new UserError("Pratica non trovata");
  const email = ctx.customer.email?.trim();
  if (!email) throw new UserError(NO_EMAIL);
  const { vars } = ctx;
  requirePublicBaseUrl(); // production without PUBLIC_BASE_URL: refuse to send a QR to localhost

  const pdf = await renderReceipt(db, input.jobId, { copies: "cliente", baseUrl: deps.baseUrl });
  try {
    await deps.mailer.send({
      to: email,
      subject: `Ricevuta di presa in carico — pratica ${vars.codice}`,
      text:
        `Gentile ${vars.cliente},\n\n` +
        `in allegato la ricevuta di presa in carico del suo ${vars.dispositivo} (pratica ${vars.codice}), ` +
        `con le condizioni di servizio.\n\n` +
        `Può seguire lo stato della pratica in qualsiasi momento qui: ${vars.link}\n\n` +
        `Un cordiale saluto,\n${vars.azienda}`,
      attachments: [{ filename: receiptFilename(vars.codice), content: pdf }],
    });
  } catch (e) {
    console.error("[sendReceiptEmail]", e);
    throw new UserError(e instanceof Error && e.message === SMTP_MISSING ? SMTP_MISSING : RECEIPT_SEND_FAILED);
  }
  addNote(db, { jobId: input.jobId, authorId: input.byUserId, body: `Ricevuta inviata via email a ${email}` }, deps.now());
  return { email };
}
