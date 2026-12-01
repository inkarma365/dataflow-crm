import { requireUser } from "@/lib/session";

export default async function OggiPage() {
  const user = await requireUser();
  return (
    <main className="p-4">
      <h1 className="text-2xl font-semibold">Oggi</h1>
      <p className="text-muted-foreground">Ciao {user.name}</p>
    </main>
  );
}
