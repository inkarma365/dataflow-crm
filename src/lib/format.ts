const TZ = "Europe/Rome";
const dateFmt = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

/** dd/MM/yyyy in Europe/Rome. */
export function formatDate(d: Date | string): string {
  return dateFmt.format(new Date(d));
}

/** dd/MM/yyyy HH:mm in Europe/Rome. */
export function formatDateTime(d: Date | string): string {
  const x = new Date(d);
  return `${dateFmt.format(x)} ${timeFmt.format(x)}`;
}
