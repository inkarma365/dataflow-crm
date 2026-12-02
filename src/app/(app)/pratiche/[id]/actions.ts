"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { STATUS_LABELS, STATUSES, type Status } from "@/domain/status";
import { requireUser } from "@/lib/session";
import { saveAttachment } from "@/server/attachments";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { addNote } from "@/server/notes";
import { revealSecret } from "@/server/secrets";
import { changeStatus, markWhatsAppClicked, type EmailStatus } from "@/server/status";

/** Every action re-checks the session (the layout is not a data boundary). */

type Fail = { ok: false; error: string };
export type ActionResult<T extends object = object> = ({ ok: true } & T) | Fail;

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;

export async function addNoteAction(jobId: string, body: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!isId(jobId) || typeof body !== "string") return { ok: false, error: "Richiesta non valida" };
  try {
    addNote(getDb(), { jobId, authorId: user.id, body });
  } catch (e) {
    return { ok: false, error: userMessage(e, "addNote") };
  }
  revalidatePath(`/pratiche/${jobId}`);
  return { ok: true };
}

export type StatusChangeOk = {
  eventId: string;
  label: string;
  emailStatus: EmailStatus;
  whatsappUrl: string | null;
};

export async function changeStatusAction(
  jobId: string,
  to: string,
  sendEmail: boolean,
): Promise<ActionResult<StatusChangeOk>> {
  const user = await requireUser();
  if (!isId(jobId) || !STATUSES.some((s) => s.key === to)) return { ok: false, error: "Richiesta non valida" };
  try {
    const r = await changeStatus(
      getDb(),
      { jobId, to: to as Status, byUserId: user.id, sendEmail: sendEmail === true },
      getDeps(),
    );
    revalidatePath(`/pratiche/${jobId}`);
    return {
      ok: true,
      eventId: r.event.id,
      label: STATUS_LABELS[to as Status],
      emailStatus: r.emailStatus,
      whatsappUrl: r.whatsappUrl,
    };
  } catch (e) {
    return { ok: false, error: userMessage(e, "changeStatus") };
  }
}

export async function markWhatsAppClickedAction(eventId: string): Promise<void> {
  await requireUser();
  if (!isId(eventId)) return;
  try {
    markWhatsAppClicked(getDb(), eventId);
  } catch (e) {
    userMessage(e, "markWhatsAppClicked");
  }
}

/** FormData: `file` (Blob). Photos are resized in the browser before upload. */
export async function uploadPhotoAction(jobId: string, form: FormData): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser();
  const file = form.get("file");
  if (!isId(jobId) || !(file instanceof Blob)) return { ok: false, error: "Richiesta non valida" };
  try {
    const a = saveAttachment(
      getDb(),
      { jobId, kind: "foto", file: { buffer: Buffer.from(await file.arrayBuffer()), mime: file.type } },
      user.id,
    );
    revalidatePath(`/pratiche/${jobId}`);
    return { ok: true, id: a.id };
  } catch (e) {
    return { ok: false, error: userMessage(e, "uploadPhoto") };
  }
}

/** The only path by which the RD secret reaches the browser; every call is logged in secret_reveal. */
export async function revealSecretAction(jobId: string): Promise<ActionResult<{ secret: string | null }>> {
  const user = await requireUser();
  if (!isId(jobId)) return { ok: false, error: "Richiesta non valida" };
  try {
    return { ok: true, secret: revealSecret(getDb(), jobId, user.id) };
  } catch (e) {
    return { ok: false, error: userMessage(e, "revealSecret") };
  }
}
