export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NODE_ENV === "production") {
      // fail fast (before the database is opened or created): pm2 shows the crash and the log says why
      const { productionEnvErrors } = await import("./lib/env-check");
      const errors = productionEnvErrors(process.env);
      if (errors.length > 0) {
        for (const e of errors) console.error(`[config] ${e}`);
        console.error("[config] Configurazione di produzione non valida: il CRM non parte. Correggi il file .env e riavvia.");
        process.exit(1);
      }
    }
    const { getDb } = await import("./db/client");
    const { runMigrations } = await import("./db/migrate");
    runMigrations(getDb());
    // label downloads and retention for Paccofacile shipments (off in e2e: "Riprova ora" drives it)
    if (process.env.SHIPPING_WORKER !== "off") {
      const { startShippingWorker } = await import("./server/shipping-worker");
      const { getDeps } = await import("./server/deps");
      startShippingWorker(getDb, getDeps);
    }
  }
}
