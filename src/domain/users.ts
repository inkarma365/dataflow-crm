import { z } from "zod";

export type Role = "admin" | "user";
export const ROLES: Role[] = ["user", "admin"];
export const ROLE_LABELS: Record<Role, string> = { admin: "Amministratore", user: "Operatore" };

/** Better Auth's default minimum (emailAndPassword.minPasswordLength). */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const PASSWORD_SHORT = `La password deve avere almeno ${PASSWORD_MIN} caratteri`;
export const PASSWORD_LONG = `La password può avere al massimo ${PASSWORD_MAX} caratteri`;
export const passwordSchema = z.string().min(PASSWORD_MIN, PASSWORD_SHORT).max(PASSWORD_MAX, PASSWORD_LONG);

/** A person's display name: trimmed, inner spaces collapsed, 2–80 characters. */
export const personNameSchema = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, " "))
  .pipe(z.string().min(1, "Inserisci il nome").min(2, "Il nome è troppo corto").max(80, "Il nome è troppo lungo"));

export const newUserSchema = z.object({
  name: personNameSchema,
  email: z.string().trim().toLowerCase().pipe(z.email("Email non valida")),
  password: passwordSchema,
  role: z.enum(["admin", "user"], { error: "Ruolo non valido" }),
});
export type NewUserInput = z.input<typeof newUserSchema>;

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, "Inserisci la password attuale"),
    newPassword: passwordSchema,
    confirm: z.string(),
    revokeOtherSessions: z.boolean(),
  })
  .refine((v) => v.newPassword === v.confirm, { message: "Le due password non coincidono", path: ["confirm"] })
  .refine((v) => v.newPassword !== v.currentPassword, {
    message: "La nuova password deve essere diversa da quella attuale",
    path: ["newPassword"],
  });
export type PasswordChangeInput = z.input<typeof passwordChangeSchema>;

// No 0/O, 1/l/I: the password is read aloud or copied by hand.
const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Temporary password like "k7Rm-Pq2x-Wd9a" (≈71 bits), from the Web Crypto RNG. */
export function generatePassword(groups = 3, size = 4): string {
  const n = groups * size;
  const limit = 256 - (256 % ALPHABET.length); // rejection sampling: no modulo bias
  const out: string[] = [];
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (out.length === n) break;
      if (b < limit) out.push(ALPHABET[b % ALPHABET.length]);
    }
  }
  const parts: string[] = [];
  for (let g = 0; g < groups; g++) parts.push(out.slice(g * size, g * size + size).join(""));
  return parts.join("-");
}
