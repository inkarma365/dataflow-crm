/** Replaces {{key}} placeholders; unknown keys become "". */
export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, k: string) =>
    Object.hasOwn(vars, k) ? vars[k] : "",
  );
}
