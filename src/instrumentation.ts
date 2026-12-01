export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getDb } = await import("./db/client");
    const { runMigrations } = await import("./db/migrate");
    runMigrations(getDb());
  }
}
