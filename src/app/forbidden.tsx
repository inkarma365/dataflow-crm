import Link from "next/link";

export default function Forbidden() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-2xl font-semibold">Non hai i permessi</h1>
      <p className="text-muted-foreground">
        Questa sezione è riservata agli amministratori.
      </p>
      <Link href="/" className="underline">
        Torna alla home
      </Link>
    </main>
  );
}
