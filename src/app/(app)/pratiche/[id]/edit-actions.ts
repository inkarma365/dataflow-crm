"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addAssignee, editJob, removeAssignee, type JobEditPatch } from "@/server/job-edit";

/** Task 12b (I4): "Modifica pratica" and the "Assegnatari" card. Every action re-checks the session. */

type Result = { ok: true } | { ok: false; error: string };
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

/** `expectedUpdatedAt`: job.updatedAt (epoch ms) when the dialog opened; changed meanwhile → "ricarica". */
export async function editJobAction(jobId: string, patch: JobEditPatch, expectedUpdatedAt: number): Promise<Result> {
  const user = await requireUser();
  if (!isId(jobId) || typeof patch !== "object" || patch === null || !Number.isSafeInteger(expectedUpdatedAt)) {
    return { ok: false, error: "Richiesta non valida" };
  }
  try {
    editJob(getDb(), jobId, patch, { byUserId: user.id, expectedUpdatedAt }, getDeps());
  } catch (e) {
    return { ok: false, error: userMessage(e, "editJob") };
  }
  revalidatePath(`/pratiche/${jobId}`);
  return { ok: true };
}

export async function addAssigneeAction(jobId: string, userId: string): Promise<Result> {
  const user = await requireUser();
  if (!isId(jobId) || !isId(userId)) return { ok: false, error: "Richiesta non valida" };
  try {
    addAssignee(getDb(), jobId, userId, user.id, getDeps());
  } catch (e) {
    return { ok: false, error: userMessage(e, "addAssignee") };
  }
  revalidatePath(`/pratiche/${jobId}`);
  return { ok: true };
}

export async function removeAssigneeAction(jobId: string, userId: string): Promise<Result> {
  const user = await requireUser();
  if (!isId(jobId) || !isId(userId)) return { ok: false, error: "Richiesta non valida" };
  try {
    removeAssignee(getDb(), jobId, userId, user.id);
  } catch (e) {
    return { ok: false, error: userMessage(e, "removeAssignee") };
  }
  revalidatePath(`/pratiche/${jobId}`);
  return { ok: true };
}
