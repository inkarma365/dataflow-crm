"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Textarea } from "@/components/ui/textarea";
import type { IntakeDraft } from "@/domain/intake";
import { HIT_44 } from "@/lib/utils";
import { maskStyle } from "./field-styles";

type RecoveryKey = "priorityData" | "secret" | "destinationMedia";

/** Data recovery only: priority data, the device password (masked, never stored in clear) and the destination media. */
export function RecoveryFields({
  draft,
  set,
  hydrated,
}: {
  draft: Pick<IntakeDraft, RecoveryKey>;
  set: <K extends RecoveryKey>(key: K, value: IntakeDraft[K]) => void;
  hydrated: boolean;
}) {
  const [showSecret, setShowSecret] = useState(false);
  return (
    <>
      <Field>
        <FieldLabel htmlFor="priority">Dati prioritari</FieldLabel>
        <Textarea
          id="priority"
          value={draft.priorityData}
          onChange={(e) => set("priorityData", e.target.value)}
          placeholder="Es. cartella Foto 2024, file contabilità"
          rows={2}
          className="min-h-16 text-base md:text-sm"
        />
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="device-lock">Password / cifratura</FieldLabel>
          <InputGroup className="h-11 md:h-9">
            {/* Deliberately not type=password: the customer's secret must never be offered
                to the browser password manager. Masked via inline style (see maskStyle). */}
            <InputGroupInput
              id="device-lock"
              name="device-lock-note"
              type="text"
              value={draft.secret}
              onChange={(e) => set("secret", e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              data-form-type="other"
              data-masked={!showSecret}
              style={showSecret ? undefined : maskStyle(hydrated)}
              className="h-full"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-sm"
                aria-label={showSecret ? "Nascondi password" : "Mostra password"}
                aria-pressed={showSecret}
                onClick={() => setShowSecret((s) => !s)}
                className={HIT_44}
              >
                {showSecret ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <FieldDescription>Conservata cifrata, mai stampata in ricevuta.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="destination">Supporto di destinazione</FieldLabel>
          <Input
            id="destination"
            value={draft.destinationMedia}
            onChange={(e) => set("destinationMedia", e.target.value)}
            placeholder="Es. HDD esterno fornito dal cliente"
            className="h-11 md:h-9"
          />
        </Field>
      </div>
    </>
  );
}
