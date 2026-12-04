"use client";

import { createContext, useContext, useMemo } from "react";
import type { AddressParts } from "@/domain/address";
import type { AddressSuggestion } from "./street-combobox";

/**
 * Hook of the address autocomplete: the "Via" input becomes a combobox that calls `search` and
 * fills the fields with `resolve` (source "google").
 */
export type AddressSuggestProvider = {
  search: (query: string, signal: AbortSignal) => Promise<AddressSuggestion[]>;
  resolve: (s: AddressSuggestion, signal: AbortSignal) => Promise<AddressParts>;
  /** The search was abandoned ("Inserisci a mano"): the next one starts a new Google session. */
  reset?: () => void;
};

/** The server has no Places key: the field stays manual, silently. */
export class SuggestDisabledError extends Error {}

const Enabled = createContext(false);

/** Set by the app layout from the server's environment: without a key no request is ever made. */
export function PlacesEnabledProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return <Enabled.Provider value={enabled}>{children}</Enabled.Provider>;
}

/** Google ends an autocomplete session after a few minutes: a token older than this is not reused. */
const SESSION_TTL_MS = 2 * 60_000;

const newToken = () => globalThis.crypto?.randomUUID?.() ?? `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

/** POST with a JSON body: the typed address never goes in a URL (access logs keep URLs). */
async function post<T>(url: string, body: Record<string, string>, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { method: "POST", signal, headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.status === 503) throw new SuggestDisabledError();
  if (!res.ok) throw new Error(`places ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Client of `/api/places/*`. One session token covers a search and the pick that ends it (billed as
 * one session by Google); the next search gets a new one.
 */
export function createPlacesSuggest(now: () => number = Date.now): AddressSuggestProvider {
  let token: string | null = null;
  let startedAt = 0;
  return {
    async search(query, signal) {
      // an old session (abandoned search) would be billed request by request: start a new one
      if (!token || now() - startedAt > SESSION_TTL_MS) {
        token = newToken();
        startedAt = now();
      }
      return (await post<{ suggestions: AddressSuggestion[] }>("/api/places/autocomplete", { q: query.slice(0, 120), s: token }, signal)).suggestions;
    },
    reset() {
      token = null;
    },
    async resolve(suggestion, signal) {
      const s = token ?? newToken();
      token = null;
      return (await post<{ address: AddressParts }>("/api/places/details", { id: suggestion.id, s }, signal)).address;
    },
  };
}

/** The Places provider of one address field, or undefined when suggestions are off. */
export function usePlacesSuggest(): AddressSuggestProvider | undefined {
  const enabled = useContext(Enabled);
  return useMemo(() => (enabled ? createPlacesSuggest() : undefined), [enabled]);
}
