export type Workspace = "rd" | "re";

export const WORKSPACES: Record<Workspace, { label: string; prefix: string }> = {
  rd: { label: "Recupero dati", prefix: "RD" },
  re: { label: "Riparazioni", prefix: "RE" },
};

/** Route-param guard: own keys only (`"constructor" in WORKSPACES` is true). */
export function isWorkspace(v: string): v is Workspace {
  return Object.hasOwn(WORKSPACES, v);
}

export type DeviceType = { key: string; label: string; multiDisk?: boolean };

export const DEVICE_TYPES: Record<Workspace, DeviceType[]> = {
  rd: [
    { key: "hdd", label: "HDD" },
    { key: "ssd", label: "SSD" },
    { key: "nas", label: "NAS", multiDisk: true },
    { key: "raid", label: "RAID", multiDisk: true },
    { key: "usb_sd", label: "USB/SD" },
    { key: "smartphone", label: "Smartphone" },
    { key: "server", label: "Server", multiDisk: true },
    { key: "altro", label: "Altro" },
  ],
  re: [
    { key: "pcb_hdd_ssd", label: "PCB HDD/SSD" },
    { key: "scheda_pc", label: "Scheda PC/notebook" },
    { key: "console", label: "Console" },
    { key: "smartphone_tablet", label: "Smartphone/tablet" },
    { key: "elettronica_varia", label: "Elettronica varia" },
  ],
};

const SYMPTOMS: Record<string, string[]> = {
  hdd: [
    "Non rilevato",
    "Rumori / ticchettii",
    "Caduto",
    "Lento / settori danneggiati",
    "Formattato per errore",
    "File cancellati",
    "Non si avvia (non gira)",
  ],
  ssd: [
    "Non rilevato",
    "Rilevato con capacità errata",
    "Sola lettura",
    "Lento / errori di lettura",
    "Formattato per errore",
    "File cancellati",
  ],
  nas: [
    "Volume degradato",
    "Disco guasto nel RAID",
    "Ricostruzione fallita",
    "Non accessibile in rete",
    "Non si avvia",
    "File cancellati",
  ],
  raid: [
    "Volume degradato",
    "Disco guasto nel RAID",
    "Ricostruzione fallita",
    "Array non rilevato",
    "Controller guasto",
    "Configurazione RAID persa",
  ],
  usb_sd: [
    "Non rilevato",
    "Chiede di formattare",
    "Capacità errata",
    "Danno fisico al connettore",
    "File cancellati",
    "Sola lettura",
  ],
  smartphone: [
    "Non si accende",
    "Schermo rotto",
    "Danno da liquido",
    "Bloccato / password dimenticata",
    "Memoria danneggiata",
    "File cancellati",
  ],
  server: [
    "Volume degradato",
    "Disco guasto nel RAID",
    "Ricostruzione fallita",
    "Non si avvia",
    "Controller RAID guasto",
    "File cancellati",
  ],
  altro: [
    "Non rilevato",
    "Danno fisico",
    "Danno da liquido",
    "File cancellati",
    "Malfunzionamento generico",
  ],
  pcb_hdd_ssd: [
    "Non si accende",
    "Corto circuito",
    "Componente bruciato",
    "Danno da liquido",
    "Non rilevato dopo sostituzione",
    "Firmware / ROM da trasferire",
  ],
  scheda_pc: [
    "Non si accende",
    "Corto circuito",
    "Componente bruciato",
    "Danno da liquido",
    "Nessuna immagine",
    "Si spegne da solo",
  ],
  console: [
    "Non si accende",
    "Nessuna immagine (HDMI)",
    "Surriscaldamento / si spegne",
    "Lettore disco guasto",
    "Danno da liquido",
    "Porta guasta",
  ],
  smartphone_tablet: [
    "Non si accende",
    "Schermo rotto",
    "Batteria da sostituire",
    "Non carica",
    "Danno da liquido",
    "Fotocamera / audio guasti",
  ],
  elettronica_varia: [
    "Non si accende",
    "Corto circuito",
    "Componente bruciato",
    "Danno da liquido",
    "Malfunzionamento intermittente",
  ],
};

/** Common symptoms for a device type key; unknown type gives []. */
export function symptomsFor(type: string): string[] {
  return Object.hasOwn(SYMPTOMS, type) ? [...SYMPTOMS[type]] : [];
}
