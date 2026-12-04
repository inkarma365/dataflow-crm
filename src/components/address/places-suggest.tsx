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
};

/** The server has no Places key: the field stays manual, silently. */
export class SuggestDisabledError extends Error {}

const Enabled = createContext(false);

/** Set by the app layout from the server's environment: without a key no request is ever made. */
export function PlacesEnabledProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return <Enabled.Provider value={enabled}>{children}</Enabled.Provider>;
}

const newToken = () => globalThis.crypto?.randomUUID?.() ?? `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

async function get<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (res.status === 503) throw new SuggestDisabledError();
  if (!res.ok) throw new Error(`places ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Client of `/api/places/*`. One session token covers a search and the pick that ends it (billed as
 * one session by Google); the next search gets a new one.
 */
export function createPlacesSuggest(): AddressSuggestProvider {
  let token: string | null = null;
  return {
    async search(query, signal) {
      token ??= newToken();
      const q = new URLSearchParams({ q: query.slice(0, 120), s: token });
      return (await get<{ suggestions: AddressSuggestion[] }>(`/api/places/autocomplete?${q}`, signal)).suggestions;
    },
    async resolve(suggestion, signal) {
      const q = new URLSearchParams({ id: suggestion.id, s: token ?? newToken() });
      token = null;
      return (await get<{ address: AddressParts }>(`/api/places/details?${q}`, signal)).address;
    },
  };
}

/** The Places provider of one address field, or undefined when suggestions are off. */
export function usePlacesSuggest(): AddressSuggestProvider | undefined {
  const enabled = useContext(Enabled);
  return useMemo(() => (enabled ? createPlacesSuggest() : undefined), [enabled]);
}
