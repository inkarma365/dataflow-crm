"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { getDb } from "@/db/client";
import type { PinDirection, PinKind } from "@/domain/priority";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addTask, completeTask, deleteTask, reopenTask, type TaskInput } from "@/server/tasks";
import { movePin, pinItem, unpinItem } from "@/server/todo";

/**
 * Home "Da fare" and job "Attività" actions. Every action re-checks the session (the layout is
 * not a data boundary); the services check who may act on a task (author, assignee, admin) and
 * that pins belong to the caller.
 */

type Fail = { ok: false; error: string; field?: string };
export type TodoActionResult = { ok: true } | Fail;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;
const isKind = (v: unknown): v is PinKind => v === "job" || v === "task";
const BAD: Fail = { ok: false, error: "Richiesta non valida" };

function fail(e: unknown, context: string): Fail {
  const field = e instanceof ZodError ? String(e.issues[0]?.path[0] ?? "") || undefined : undefined;
  return { ok: false, error: userMessage(e, context), field };
}

function revalidate(jobId: string | null | undefined) {
  revalidatePath("/");
  if (jobId) revalidatePath(`/pratiche/${jobId}`);
}

export async function addTaskAction(input: TaskInput): Promise<{ ok: true; id: string } | Fail> {
  const user = await requireUser();
  if (!input || typeof input !== "object") return BAD;
  try {
    const t = addTask(getDb(), input, user.id, getDeps());
    revalidate(t.jobId);
    return { ok: true, id: t.id };
  } catch (e) {
    return fail(e, "addTask");
  }
}

export async function completeTaskAction(id: string): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isId(id)) return BAD;
  try {
    const t = completeTask(getDb(), id, user.id, new Date());
    revalidate(t.jobId);
    return { ok: true };
  } catch (e) {
    return fail(e, "completeTask");
  }
}

export async function reopenTaskAction(id: string): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isId(id)) return BAD;
  try {
    const t = reopenTask(getDb(), id, user.id, new Date());
    revalidate(t.jobId);
    return { ok: true };
  } catch (e) {
    return fail(e, "reopenTask");
  }
}

export async function deleteTaskAction(id: string): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isId(id)) return BAD;
  try {
    const r = deleteTask(getDb(), id, user.id);
    revalidate(r.jobId);
    return { ok: true };
  } catch (e) {
    return fail(e, "deleteTask");
  }
}

export async function pinAction(kind: PinKind, refId: string, pinned: boolean): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isKind(kind) || !isId(refId) || typeof pinned !== "boolean") return BAD;
  try {
    if (pinned) pinItem(getDb(), user.id, kind, refId);
    else unpinItem(getDb(), user.id, kind, refId);
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return fail(e, "pinItem");
  }
}

export async function movePinAction(pinId: string, dir: PinDirection): Promise<TodoActionResult> {
  const user = await requireUser();
  if (!isId(pinId) || (dir !== "up" && dir !== "down")) return BAD;
  try {
    movePin(getDb(), user.id, pinId, dir);
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return fail(e, "movePin");
  }
}
