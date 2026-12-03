import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { user } from "@/db/schema";

export type NotificationPrefs = { notifyPush: boolean; notifyEmail: boolean };

export const notificationPrefsPatch = z
  .object({ notifyPush: z.boolean(), notifyEmail: z.boolean() })
  .partial()
  .strict();

/** The user's team-notification channels (both on by default). */
export function getNotificationPrefs(db: Db, userId: string): NotificationPrefs {
  const row = db
    .select({ notifyPush: user.notifyPush, notifyEmail: user.notifyEmail })
    .from(user)
    .where(eq(user.id, userId))
    .get();
  return { notifyPush: row?.notifyPush ?? true, notifyEmail: row?.notifyEmail ?? true };
}

/** Changes one or both switches of the user's own profile. */
export function updateNotificationPrefs(db: Db, userId: string, patch: Partial<NotificationPrefs>): NotificationPrefs {
  const set = notificationPrefsPatch.parse(patch);
  if (Object.keys(set).length > 0) {
    db.update(user)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(user.id, userId))
      .run();
  }
  return getNotificationPrefs(db, userId);
}
