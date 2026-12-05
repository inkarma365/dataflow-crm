"use server";

import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { markNewsSeen } from "@/server/news";

/** "Ho capito": the signed-in account has read the news up to release `n`. */
export async function markNewsSeenAction(n: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  if (!Number.isSafeInteger(n) || n < 1) return { ok: false, error: "Richiesta non valida" };
  try {
    markNewsSeen(getDb(), user.id, n);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "markNewsSeen") };
  }
}
