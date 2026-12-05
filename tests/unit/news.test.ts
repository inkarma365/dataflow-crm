import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { LATEST_NEWS, NEWS, newsFor, unseenNews, type NewsRelease } from "@/domain/news";
import { lastSeenNews, markNewsSeen } from "@/server/news";

const RELEASES: NewsRelease[] = [
  { n: 3, date: "2026-12-06", title: "Solo amministratori", items: [{ title: "a", text: "a", adminOnly: true }] },
  { n: 2, date: "2026-12-05", title: "Per tutti", items: [{ title: "b", text: "b" }, { title: "c", text: "c", adminOnly: true }] },
  { n: 1, date: "2026-12-04", title: "Prima", items: [{ title: "d", text: "d" }] },
];

describe("news: what an account reads", () => {
  it("hides administrator items, and releases left empty, from operators", () => {
    expect(newsFor("user", RELEASES).map((r) => [r.n, r.items.map((i) => i.title)])).toEqual([
      [2, ["b"]],
      [1, ["d"]],
    ]);
    expect(newsFor("admin", RELEASES).map((r) => r.n)).toEqual([3, 2, 1]);
  });

  it("keeps only the releases after the last one read", () => {
    expect(unseenNews(0, "admin", RELEASES).map((r) => r.n)).toEqual([3, 2, 1]);
    expect(unseenNews(2, "admin", RELEASES).map((r) => r.n)).toEqual([3]);
    expect(unseenNews(2, "user", RELEASES)).toEqual([]);
    expect(unseenNews(9, "admin", RELEASES)).toEqual([]);
  });
});

describe("news: the published list", () => {
  it("has strictly decreasing numbers, newest first, with valid dates and texts", () => {
    expect(LATEST_NEWS).toBe(NEWS[0].n);
    NEWS.forEach((r, i) => {
      if (i > 0) {
        expect(r.n).toBeLessThan(NEWS[i - 1].n);
        expect(r.date <= NEWS[i - 1].date).toBe(true);
      }
      expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.title.trim()).not.toBe("");
      expect(r.items.length).toBeGreaterThan(0);
      expect(new Set(r.items.map((x) => x.title)).size).toBe(r.items.length);
    });
  });

  it("is written for people who are not developers", () => {
    const jargon = /\b(commit|deploy|bug|fix|refactor|database|migrazion[ei]|server|endpoint|API|SMTP|backend|frontend|release|merge|cache|token)\b/i;
    for (const r of NEWS) {
      for (const text of [r.title, ...r.items.flatMap((i) => [i.title, i.text])]) expect(text).not.toMatch(jargon);
    }
  });
});

describe("news: what is remembered", () => {
  it("starts from nothing, moves forward only and never past the latest release", () => {
    const db = createTestDb();
    expect(lastSeenNews(db, "u1")).toBe(0);
    markNewsSeen(db, "u1", 1);
    expect(lastSeenNews(db, "u1")).toBe(1);
    markNewsSeen(db, "u1", LATEST_NEWS + 50);
    expect(lastSeenNews(db, "u1")).toBe(LATEST_NEWS);
    markNewsSeen(db, "u1", 1); // an old tab closing its window late
    expect(lastSeenNews(db, "u1")).toBe(LATEST_NEWS);
    expect(lastSeenNews(db, "u2")).toBe(0);
  });
});
