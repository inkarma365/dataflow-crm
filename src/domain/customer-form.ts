import { isAddressEmpty, type AddressParts } from "./address";

/** The "Modifica cliente" form as the dialog holds it. */
export type CustomerFormValues = {
  kind: "privato" | "azienda";
  name: string;
  companyName: string;
  taxCode: string;
  phone: string;
  email: string;
  /**
   * Legacy free-text address, "" when the customer has a structured one. Sent unchanged: the
   * server keeps it only while `addressParts` is empty.
   */
  address: string;
  /** Structured address being edited (an empty manual address when there is none). */
  addressParts: AddressParts;
  notes: string;
  privacyAccepted: boolean;
};

export type CustomerFormPayload = Omit<CustomerFormValues, "privacyAccepted" | "addressParts"> & {
  addressParts: AddressParts | null;
  privacyAccepted?: boolean;
};

/**
 * What the dialog sends. A private customer has no company name (the field is hidden, its value
 * must not linger). An address with nothing typed is sent as null (no structured address). The
 * consent is sent only when the checkbox differs from `consentWhenOpened`, the value captured
 * when the dialog opened (not fresher page data): an untouched box never revokes a consent
 * recorded meanwhile, e.g. by the customer signing the receipt.
 */
export function customerFormPayload(form: CustomerFormValues, consentWhenOpened: boolean): CustomerFormPayload {
  const { privacyAccepted, addressParts, ...fields } = form;
  return {
    ...fields,
    companyName: form.kind === "azienda" ? form.companyName : "",
    addressParts: isAddressEmpty(addressParts) ? null : addressParts,
    ...(privacyAccepted !== consentWhenOpened ? { privacyAccepted } : {}),
  };
}
