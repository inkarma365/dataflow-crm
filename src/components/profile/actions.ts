"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { PasswordChangeInput } from "@/domain/users";
import { auth } from "@/lib/auth";
import { requireUser } from "@/lib/session";
import { userMessage } from "@/server/errors";
import { changeOwnPassword, updateOwnName } from "@/server/users";

export type ProfileResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Changes the signed-in user's own name (shown in the shell, assignments, timeline). */
export async function updateProfileNameAction(name: string): Promise<ProfileResult<{ name: string }>> {
  await requireUser();
  try {
    const saved = await updateOwnName(auth.api, await headers(), name);
    revalidatePath("/", "layout");
    return { ok: true, name: saved };
  } catch (e) {
    return { ok: false, error: userMessage(e, "profile:name") };
  }
}

/** Changes the signed-in user's own password (current password required). */
export async function changePasswordAction(input: PasswordChangeInput): Promise<ProfileResult> {
  await requireUser();
  try {
    await changeOwnPassword(auth.api, await headers(), input);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessage(e, "profile:password") };
  }
}
