/** The "Modifica cliente" form as the dialog holds it. */
export type CustomerFormValues = {
  kind: "privato" | "azienda";
  name: string;
  companyName: string;
  taxCode: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  privacyAccepted: boolean;
};

/**
 * What the dialog sends. A private customer has no company name (the field is hidden, its value
 * must not linger). The consent is sent only when the checkbox differs from `consentWhenOpened`,
 * the value captured when the dialog opened (not fresher page data): an untouched box never
 * revokes a consent recorded meanwhile, e.g. by the customer signing the receipt.
 */
export function customerFormPayload(form: CustomerFormValues, consentWhenOpened: boolean): Omit<CustomerFormValues, "privacyAccepted"> & { privacyAccepted?: boolean } {
  const { privacyAccepted, ...fields } = form;
  return {
    ...fields,
    companyName: form.kind === "azienda" ? form.companyName : "",
    ...(privacyAccepted !== consentWhenOpened ? { privacyAccepted } : {}),
  };
}
