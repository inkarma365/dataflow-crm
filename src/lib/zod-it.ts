import { z } from "zod";

// Italian default messages for every zod schema (user-facing validation).
// Imported for its side effect by the server schema modules.
z.config(z.locales.it());

export { z };
