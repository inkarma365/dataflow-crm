/**
 * Body of the "Il preventivo è stato aggiornato" banner on the public page. `amount` is the
 * formatted new amount, or "" when the job no longer has one: the sentence is then left out.
 */
export function staleQuoteBody(amount: string, canRespond: boolean): string {
  const lead = amount.trim() ? `Il nuovo importo è ${amount}. ` : "";
  return canRespond
    ? `${lead}Leggi il preventivo aggiornato qui sopra prima di rispondere.`
    : `${lead}Non è più in attesa di una tua risposta: lo stato aggiornato della pratica è indicato in alto.`;
}
