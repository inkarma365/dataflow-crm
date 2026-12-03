import type { DatabaseSync, StatementSync } from "node:sqlite";

/**
 * C0 control characters except tab, line feed and carriage return (U+0009, U+000A, U+000D), plus
 * DEL. Nobody types them, but they arrive by paste or by a crafted request, and U+0000 is worse
 * than invisible: node:sqlite on Node 22 (production) truncates a bound string at the first NUL,
 * while newer Node versions store it whole, so the same input would be saved differently.
 */
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const HAS_CONTROL = new RegExp(CONTROLS.source); // no /g flag: .test() keeps no lastIndex

/** `s` without C0 controls (tab and line breaks are kept). */
export function stripControls(s: string): string {
  return HAS_CONTROL.test(s) ? s.replace(CONTROLS, "") : s;
}

/**
 * `v` with every string inside it (arrays and plain objects, at any depth) stripped of C0 controls.
 * For JSON columns: JSON.stringify turns a raw control into a `\u0000`-style escape, which the
 * bound-value check below can no longer see. Keys, numbers and other values are left as they are.
 */
export function deepStripControls<T>(v: T): T {
  if (typeof v === "string") return stripControls(v) as T;
  if (Array.isArray(v)) return v.map(deepStripControls) as T;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepStripControls(x)])) as T;
  }
  return v;
}

const clean = (v: unknown): unknown => {
  if (typeof v === "string") return stripControls(v);
  // named parameters: { $name: value }
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? stripControls(x) : x]));
  }
  return v;
};

const BINDING = new Set<PropertyKey>(["run", "get", "all", "iterate"]);

function wrapStatement(stmt: StatementSync): StatementSync {
  return new Proxy(stmt, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (BINDING.has(prop)) return (...params: unknown[]) => value.apply(target, params.map(clean));
      return value.bind(target);
    },
  });
}

/**
 * The single choke point for user text: every value bound to a statement of `client` (all
 * Drizzle queries, Better Auth included) loses its C0 controls first. Reads (WHERE, LIKE) are
 * cleaned the same way, so a search for pasted text still matches what was stored.
 */
export function withCleanParams(client: DatabaseSync): DatabaseSync {
  return new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (prop === "prepare") return (...args: Parameters<DatabaseSync["prepare"]>) => wrapStatement(target.prepare(...args));
      return value.bind(target);
    },
  });
}
