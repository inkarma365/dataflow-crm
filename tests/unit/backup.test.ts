import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  backupDate, datesToKeep, isSunday, latestBackup, planRotation, romeDate, runBackup, runRestore,
} from "../../scripts/backup.mjs";

/** `n` consecutive dates ending at `last` (inclusive), newest first. */
function daysBack(last: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(`${last}T12:00:00Z`);
  for (let i = 0; i < n; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

describe("backup rotation (7 daily + 4 Sunday)", () => {
  it("knows its Sundays", () => {
    expect(isSunday("2026-12-06")).toBe(true);
    expect(isSunday("2026-12-07")).toBe(false);
    expect(isSunday("2026-11-29")).toBe(true);
  });

  it("parses only the two backup file names", () => {
    expect(backupDate("crm-2026-12-03.sqlite")).toBe("2026-12-03");
    expect(backupDate("uploads-2026-12-03.tar.gz")).toBe("2026-12-03");
    expect(backupDate("crm-2026-12-03.tar.gz")).toBeNull();
    expect(backupDate("uploads-2026-12-03.sqlite")).toBeNull();
    expect(backupDate("crm-2026-12-03.sqlite.tmp-123")).toBeNull();
    expect(backupDate("backup.log")).toBeNull();
    expect(backupDate("pre-deploy-2026-12-03.sqlite")).toBeNull();
  });

  it("keeps everything while there are 7 days or fewer", () => {
    const dates = daysBack("2026-12-03", 7);
    expect([...datesToKeep(dates)].sort()).toEqual([...dates].sort());
  });

  it("after 60 nightly runs keeps the last 7 days and the 4 Sundays before them", () => {
    // 2026-12-03 is a Thursday: the daily window is 27/11 → 03/12 (it contains Sunday 29/11)
    const keep = [...datesToKeep(daysBack("2026-12-03", 60))].sort();
    expect(keep).toEqual([
      "2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", // the 4 Sundays older than the window
      "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03",
    ]);
  });

  it("does not depend on input order or duplicates", () => {
    const dates = daysBack("2026-12-03", 40);
    const shuffled = [...dates].reverse().concat(dates.slice(0, 5));
    expect([...datesToKeep(shuffled)].sort()).toEqual([...datesToKeep(dates)].sort());
  });

  it("with missed nights keeps the 7 most recent backups, not the last 7 calendar days", () => {
    const dates = ["2026-12-03", "2026-11-20", "2026-11-19", "2026-11-18", "2026-11-17", "2026-11-16", "2026-11-15", "2026-11-14", "2026-11-08"];
    const keep = datesToKeep(dates);
    expect(keep.has("2026-11-15")).toBe(true); // 7th most recent (and a Sunday)
    expect(keep.has("2026-11-14")).toBe(false); // 8th, a Saturday
    expect(keep.has("2026-11-08")).toBe(true); // older Sunday
    expect(keep.size).toBe(8);
  });

  it("plans removal of both files of a dropped day and never touches other files", () => {
    const dates = daysBack("2026-12-03", 60);
    const names = [
      ...dates.flatMap((d) => [`crm-${d}.sqlite`, `uploads-${d}.tar.gz`]),
      "backup.log", "crm-2026-12-03.sqlite.tmp-99", "notes.txt",
    ];
    const { keep, remove } = planRotation(names);
    expect(keep).toHaveLength(22); // 11 dates × 2 files
    expect(remove).toHaveLength(98); // 49 dates × 2 files
    expect(remove).toContain("crm-2026-11-26.sqlite");
    expect(remove).toContain("uploads-2026-11-26.tar.gz");
    expect(keep).toContain("uploads-2026-11-01.tar.gz");
    expect(remove).not.toContain("backup.log");
    expect(remove).not.toContain("notes.txt");
    expect(remove).not.toContain("crm-2026-12-03.sqlite.tmp-99");
  });

  it("names the file with the Rome date (a run just after midnight in Italy)", () => {
    expect(romeDate(new Date("2026-12-02T23:30:00Z"))).toBe("2026-12-03"); // 00:30 in Rome
    expect(romeDate(new Date("2026-07-01T22:15:00Z"))).toBe("2026-07-02"); // 00:15 CEST
    expect(romeDate(new Date("2026-12-03T02:15:00Z"))).toBe("2026-12-03"); // 03:15 cron
  });
});

describe("backup and restore on disk", () => {
  let root = "";
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function hasTar(): boolean {
    try {
      execFileSync("tar", ["--version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  }

  it.runIf(hasTar())("backs up a WAL database and uploads, restores them after a wipe, keeps the old data aside", () => {
    root = mkdtempSync(path.join(os.tmpdir(), "crm-backup-"));
    const dataDir = path.join(root, "data");
    const backupDir = path.join(root, "backups");
    mkdirSync(path.join(dataDir, "uploads", "job1"), { recursive: true });
    writeFileSync(path.join(dataDir, "uploads", "job1", "a.webp"), "photo-bytes");

    const live = new DatabaseSync(path.join(dataDir, "crm.sqlite"));
    live.exec("PRAGMA journal_mode=WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('prima');");
    // an old backup that rotation must drop (8+ days old, not a Sunday) and one it must keep
    mkdirSync(backupDir);
    for (const d of daysBack("2026-12-02", 20)) writeFileSync(path.join(backupDir, `crm-${d}.sqlite`), "");

    const line = runBackup({ dataDir, backupDir, now: new Date("2026-12-03T02:15:00Z") });
    expect(line).toMatch(/^\[backup\] .* ok db=crm-2026-12-03\.sqlite .*uploads=uploads-2026-12-03\.tar\.gz/);
    expect(line.split("\n")).toHaveLength(1);
    const files = readdirSync(backupDir);
    expect(files).toContain("crm-2026-12-03.sqlite");
    expect(files).toContain("uploads-2026-12-03.tar.gz");
    expect(files).toContain("crm-2026-11-22.sqlite"); // older Sunday
    expect(files).not.toContain("crm-2026-11-23.sqlite"); // older Monday
    expect(files.filter((f) => f.startsWith("crm-"))).toHaveLength(9); // 7 days + Sundays 22/11 and 15/11
    expect(latestBackup(backupDir)).toBe("2026-12-03");

    // data written after the backup, then the data folder is lost
    live.exec("INSERT INTO t VALUES ('dopo')");
    live.close();
    rmSync(path.join(dataDir, "uploads"), { recursive: true });

    const restored = runRestore({ dataDir, backupDir, date: "2026-12-03", now: new Date("2026-12-04T08:00:00Z") });
    expect(restored).toMatch(/^\[restore\] .* ok db da crm-2026-12-03\.sqlite, uploads da uploads-2026-12-03\.tar\.gz/);
    const db = new DatabaseSync(path.join(dataDir, "crm.sqlite"));
    expect(db.prepare("SELECT v FROM t ORDER BY rowid").all().map((r) => r.v)).toEqual(["prima"]);
    db.close();
    expect(readFileSync(path.join(dataDir, "uploads", "job1", "a.webp"), "utf8")).toBe("photo-bytes");
    const aside = readdirSync(dataDir).find((n) => n.startsWith("pre-restore-"));
    expect(aside).toBeDefined();
    expect(existsSync(path.join(dataDir, aside!, "crm.sqlite"))).toBe(true);
  });

  it("refuses to restore a date without a backup", () => {
    root = mkdtempSync(path.join(os.tmpdir(), "crm-backup-"));
    mkdirSync(path.join(root, "backups"));
    expect(() => runRestore({ dataDir: path.join(root, "data"), backupDir: path.join(root, "backups"), date: "2026-01-01" }))
      .toThrow(/backup non trovato/);
  });
});
