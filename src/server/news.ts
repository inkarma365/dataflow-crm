import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { newsSeen } from "@/db/schema";
import { LATEST_NEWS } from "@/domain/news";

/** The last release the account has read; 0 when it has read none. */
export function lastSeenNews(db: Db, userId: string): number {
  return db.select({ n: newsSeen.lastSeen }).from(newsSeen).where(eq(newsSeen.userId, userId)).get()?.n ?? 0;
}

/**
 * Remembers that the account has read up to release `n`. It never goes back (an old tab closing
 * its window late) and never past the latest release (the next one must still show up).
 */
export function markNewsSeen(db: Db, userId: string, n: number, now: Date = new Date()): void {
  const lastSeen = Math.min(n, LATEST_NEWS);
  db.insert(newsSeen)
    .values({ userId, lastSeen, seenAt: now })
    .onConflictDoUpdate({
      target: newsSeen.userId,
      set: { lastSeen: sql`max(${newsSeen.lastSeen}, ${lastSeen})`, seenAt: now },
    })
    .run();
}
