/**
 * Shipment services: quotes, drafts, the idempotent purchase (save → buy), labels, delivery and
 * cancellation. Purchase rules (spec "Flusso di acquisto"):
 * - one in-memory lock per shipment on globalThis (instrumentation and routes are separate bundles,
 *   one pm2 process): a second request while one runs gets SHIPMENT_BUSY;
 * - persistent markers committed before every external call (`saveStartedAt` → save →
 *   `pfShipmentId`; `buyStartedAt` → buy → `purchasedAt`). node:sqlite is synchronous, so no
 *   transaction is ever open during an HTTP call;
 * - a marker left without its result (crash, pm2 reload, network cut after the request left)
 *   moves the shipment to `errore`: `save` and `buy` are never retried automatically, and a
 *   shipment with `pfShipmentId` never calls `save` again;
 * - a label not ready is normal: retried with backoff, never an error.
 *
 * Modules: `core` (row helpers, lock, messages, notes, recovery), `inputs`, `quotes` (parties and
 * quotes), `view`, `messages` (WhatsApp and emails), `draft`, `purchase` (confirm, pay, rebook),
 * `labels`, `lifecycle` (email on request, delivered, cancelled, way out of `errore`).
 */
export {
  BILLING_MISSING,
  BUY_UNCERTAIN,
  OTHER_ACCOUNT,
  recoverInterruptedShipments,
  SAVE_UNCERTAIN,
  SHIPMENT_BUSY,
  ShipmentAddressError,
  shipmentFailure,
  SYSTEM_ACTOR,
  type ShipmentFieldErrors,
} from "./core";
export { ALREADY_ACTIVE, createDraft, type CreateDraftInput } from "./draft";
export { labelAbsPath, nextLabelAttempt, refreshLabel, workerLabelAttempt } from "./labels";
export { cancelShipment, CUSTOMER_WITHOUT_EMAIL, markDelivered, NO_SHIPMENT_EMAIL, resolveShipmentError, sendShipmentNotice, type ResolveShipmentErrorInput } from "./lifecycle";
export { shippingVars } from "./messages";
export {
  confirmShipment,
  PAY_CHANGED,
  payShipment,
  PICKUP_EXPIRED_BEFORE_BUY,
  PICKUP_GONE_NO_SERVICE,
  REBOOK_FAILED,
  SAVED_DIFFERENT,
  type ConfirmShipmentInput,
  type PayShipmentInput,
} from "./purchase";
export {
  LOCALITY_MISMATCH,
  quotePreview,
  quoteShipment,
  type QuotedService,
  type QuotePreviewInput,
  type QuotePreviewResult,
  type QuoteShipmentInput,
  type ShipmentQuote,
} from "./quotes";
export { listJobShipments, type PickupProposal, type ShipmentResult, type ShipmentView } from "./view";
