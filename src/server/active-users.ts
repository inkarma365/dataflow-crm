import { or, isNull, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { user } from "@/db/schema";

/** Ids of users whose `banned` flag is not true. */
export function getActiveUserIds(db: Db): string[] {
  return db
    .select({ id: user.id })
    .from(user)
    .where(or(isNull(user.banned), eq(user.banned, false)))
    .all()
    .map((u) => u.id);
}
