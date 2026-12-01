import { WORKSPACES, type Workspace } from "./catalog";

/** RD-2026-0001 (year at least 4 digits, counter min 4 digits). */
export function formatJobCode(ws: Workspace, year: number, n: number): string {
  return `${WORKSPACES[ws].prefix}-${year}-${String(n).padStart(4, "0")}`;
}

/** DF-000123 (counter min 6 digits). */
export function formatDeviceCode(n: number): string {
  return `DF-${String(n).padStart(6, "0")}`;
}
