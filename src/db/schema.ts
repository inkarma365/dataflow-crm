import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const STATUSES = [
  "preso_in_carico",
  "in_diagnosi",
  "preventivo_inviato",
  "approvato",
  "rifiutato",
  "in_lavorazione",
  "pronto",
  "riconsegnato",
  "annullato",
] as const;
export type JobStatus = (typeof STATUSES)[number];

export const URGENCIES = ["standard", "priorita", "emergenza"] as const;
export const INTAKE_MODES = ["banco", "corriere"] as const;
export const ATTACHMENT_KINDS = ["foto", "scansione_firma", "firma"] as const;
export const EMAIL_STATUSES = [
  "inviata",
  "non_inviata_no_email",
  "disattivata",
  "errore",
] as const;
export const EVENT_KINDS = [
  "consegna",
  "ritiro",
  "appuntamento",
  "scadenza",
  "promemoria",
] as const;

const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

// NOTE: columns referencing users (createdById, authorId, byUserId, userId,
// assignment_rule.userIds) are plain text with no FK: the Better Auth `user`
// table arrives in Task 3 and users are banned, never deleted.

export const customer = sqliteTable("customer", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["privato", "azienda"] }).notNull(),
  name: text("name").notNull(),
  companyName: text("companyName"),
  taxCode: text("taxCode"),
  phone: text("phone"),
  email: text("email"),
  address: text("address"),
  privacyAcceptedAt: ts("privacyAcceptedAt"),
  notes: text("notes"),
  createdAt: ts("createdAt").notNull(),
});

export const device = sqliteTable(
  "device",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    brand: text("brand"),
    model: text("model"),
    capacity: text("capacity"),
    serial: text("serial").notNull().unique(),
    serialGenerated: integer("serialGenerated", { mode: "boolean" })
      .notNull()
      .default(false),
    printedSerial: text("printedSerial"),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("device_printedSerial_idx").on(t.printedSerial)],
);

export type JobSignature = {
  name: string;
  dataUrl?: string;
  attachmentId?: string;
  signedAt: number;
  ip?: string;
  userAgent?: string;
};
export type QuoteResponse = {
  decision: "approvato" | "rifiutato";
  at: number;
  version: number;
  ip?: string;
  userAgent?: string;
};

export const job = sqliteTable(
  "job",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(),
    workspace: text("workspace", { enum: ["rd", "re"] }).notNull(),
    customerId: text("customerId")
      .notNull()
      .references(() => customer.id),
    status: text("status", { enum: STATUSES }).notNull(),
    urgency: text("urgency", { enum: URGENCIES }).notNull(),
    category: text("category"),
    symptoms: text("symptoms", { mode: "json" }).$type<string[]>().notNull(),
    description: text("description").notNull(),
    priorityData: text("priorityData"),
    secretEnc: text("secretEnc"),
    destinationMedia: text("destinationMedia"),
    accessories: text("accessories"),
    visualCondition: text("visualCondition"),
    intakeMode: text("intakeMode", { enum: INTAKE_MODES }).notNull(),
    tracking: text("tracking"),
    linkedJobId: text("linkedJobId").references((): AnySQLiteColumn => job.id),
    publicToken: text("publicToken").notNull().unique(),
    signToken: text("signToken"),
    signTokenExpiresAt: ts("signTokenExpiresAt"),
    signature: text("signature", { mode: "json" }).$type<JobSignature>(),
    quoteAmountCents: integer("quoteAmountCents"),
    quoteDescription: text("quoteDescription"),
    quoteVersion: integer("quoteVersion").notNull().default(0),
    quoteSentAt: ts("quoteSentAt"),
    quoteResponse: text("quoteResponse", {
      mode: "json",
    }).$type<QuoteResponse>(),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
    updatedAt: ts("updatedAt").notNull(),
    statusChangedAt: ts("statusChangedAt").notNull(),
  },
  (t) => [
    index("job_customerId_idx").on(t.customerId),
    index("job_status_idx").on(t.status),
    index("job_signToken_idx").on(t.signToken),
  ],
);

export const jobDevice = sqliteTable(
  "job_device",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    deviceId: text("deviceId")
      .notNull()
      .references(() => device.id),
    position: integer("position"),
  },
  (t) => [
    primaryKey({ columns: [t.jobId, t.deviceId] }),
    index("job_device_deviceId_idx").on(t.deviceId),
  ],
);

export const jobAssignee = sqliteTable(
  "job_assignee",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    userId: text("userId").notNull(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.userId] })],
);

export const note = sqliteTable(
  "note",
  {
    id: text("id").primaryKey(),
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    authorId: text("authorId").notNull(),
    body: text("body").notNull(),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("note_jobId_idx").on(t.jobId)],
);

export const attachment = sqliteTable(
  "attachment",
  {
    id: text("id").primaryKey(),
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    kind: text("kind", { enum: ATTACHMENT_KINDS }).notNull(),
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdById: text("createdById").notNull(),
    createdAt: ts("createdAt").notNull(),
  },
  (t) => [index("attachment_jobId_idx").on(t.jobId)],
);

export const statusEvent = sqliteTable(
  "status_event",
  {
    id: text("id").primaryKey(),
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    from: text("from", { enum: STATUSES }),
    to: text("to", { enum: STATUSES }).notNull(),
    byUserId: text("byUserId"),
    byCustomer: integer("byCustomer", { mode: "boolean" })
      .notNull()
      .default(false),
    at: ts("at").notNull(),
    emailStatus: text("emailStatus", { enum: EMAIL_STATUSES }).notNull(),
    whatsappClickedAt: ts("whatsappClickedAt"),
  },
  (t) => [index("status_event_jobId_idx").on(t.jobId)],
);

export const event = sqliteTable(
  "event",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    kind: text("kind", { enum: EVENT_KINDS }).notNull(),
    startsAt: ts("startsAt").notNull(),
    endsAt: ts("endsAt"),
    allDay: integer("allDay", { mode: "boolean" }).notNull().default(false),
    workspace: text("workspace", { enum: ["rd", "re"] }),
    jobId: text("jobId").references(() => job.id),
    notes: text("notes"),
    createdById: text("createdById").notNull(),
  },
  (t) => [index("event_startsAt_idx").on(t.startsAt)],
);

export const eventAssignee = sqliteTable(
  "event_assignee",
  {
    eventId: text("eventId")
      .notNull()
      .references(() => event.id),
    userId: text("userId").notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] })],
);

export const assignmentRule = sqliteTable("assignment_rule", {
  id: text("id").primaryKey(),
  workspace: text("workspace", { enum: ["rd", "re"] }).notNull(),
  deviceType: text("deviceType"),
  category: text("category"),
  urgency: text("urgency", { enum: URGENCIES }),
  userIds: text("userIds", { mode: "json" }).$type<string[]>().notNull(),
  position: integer("position").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
});

export const pushSubscription = sqliteTable("push_subscription", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: ts("createdAt").notNull(),
});

export const setting = sqliteTable("setting", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).$type<unknown>().notNull(),
});

export const sequence = sqliteTable("sequence", {
  name: text("name").primaryKey(),
  value: integer("value").notNull(),
});

export const secretReveal = sqliteTable(
  "secret_reveal",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => job.id),
    userId: text("userId").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [index("secret_reveal_jobId_idx").on(t.jobId)],
);
