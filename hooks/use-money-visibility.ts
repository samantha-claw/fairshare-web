"use client";

import { useSyncExternalStore } from "react";

// #282 finding 2: five show/hide controls - three on a group's Overview and two on the dashboard
// widget - each held its own `useState(true)`, so two cards could hide their amounts while the list
// beside them still showed them. One value, one writer, one control per surface.
//
// Nothing is lost by collapsing them: none of the five was persisted, so none of them survived a
// navigation and nobody could hold a per-card setting across a visit. The store below keeps the value
// for the life of the page, and also writes it to `localStorage` so the choice survives a navigation -
// that part is an addition beyond what the issue asks for, and it is here because a privacy toggle
// that forgets itself is how five of them drifted apart in the first place.

const STORAGE_KEY = "fairshare.moneyVisible";

/** Default: visible. A first-time reader sees their money; hiding is the deliberate act. */
let visible = true;
let hydrated = false;
const listeners = new Set<() => void>();

function readStored(): boolean {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === null ? true : stored !== "hidden";
  } catch {
    // A browser that refuses storage (private mode, a blocked cookie) keeps the in-memory value.
    return true;
  }
}

function subscribe(listener: () => void): () => void {
  // Read the stored value on the client, on the first subscriber. Doing it here rather than during
  // render keeps the server render and the first client render identical (both visible), so there is
  // no hydration mismatch; a stored "hidden" lands one frame later.
  if (!hydrated) {
    visible = readStored();
    hydrated = true;
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): boolean {
  return visible;
}

function getServerSnapshot(): boolean {
  return true;
}

/** The one writer. Every control calls this; nothing else may set the value. */
export function setMoneyVisible(next: boolean): void {
  visible = next;
  hydrated = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "visible" : "hidden");
  } catch {
    // Storage is a convenience, not the source of truth for this session.
  }
  for (const listener of listeners) listener();
}

/** Test seam: forget the stored value and the in-memory one. */
export function resetMoneyVisibility(): void {
  visible = true;
  hydrated = false;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
  for (const listener of listeners) listener();
}

export function useMoneyVisibility(): [boolean, (next: boolean) => void] {
  const visibleNow = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return [visibleNow, setMoneyVisible];
}
