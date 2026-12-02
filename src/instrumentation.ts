export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getDb } = await import("./db/client");
    const { runMigrations } = await import("./db/migrate");
    runMigrations(getDb());
    if (process.env.NODE_ENV === "production" && !process.env.PUBLIC_BASE_URL?.trim()) {
      // Not fatal (the rest of the CRM works), but receipts, labels and receipt emails refuse to render.
      console.error("[config] PUBLIC_BASE_URL non impostato: ricevute ed etichette non verranno generate.");
    }
  }
}
