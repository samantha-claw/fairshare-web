"use client";

import { useSyncExternalStore } from "react";
import { MONEY_HIDDEN_ATTRIBUTE, MONEY_VISIBILITY_STORAGE_KEY } from "@/lib/money-visibility";

// #282 finding 2: five show/hide controls - three on a group's Overview and two on the dashboard
// widget - each held its own `useState(true)`, so two cards could hide their amounts while the list
// beside them still showed them. One value, one writer, one control per surface.
//
// Nothing is lost by collapsing them: none of the five was persisted, so none of them survived a
// navigation and nobody could hold a per-card setting across a visit. The store below keeps the value
// for the life of the page, and writes it to `localStorage` as well - that part is an addition beyond
// what the issue asks for, and it is here because a privacy toggle that forgets itself is how five of
// them drifted apart in the first place.
//
// The two lifetimes are different and the difference is the point: the module store survives a
// navigation within the tab, and `localStorage` is what survives a **reload or a new tab**. Hiding your
// balances before a screen share and reloading is exactly the case where only the second one helps,
// and it is the one that would silently fail if the storage path were dropped.

// The key is shared with the pre-paint script in `app/layout.tsx`, which is server-rendered and cannot
// import it from a client module - see `lib/money-visibility.ts` for why it is one constant and not two
// matching literals.
const STORAGE_KEY = MONEY_VISIBILITY_STORAGE_KEY;
/**
 * Set on `<html>` before first paint by the inline script in `app/layout.tsx`, and by
 * `setMoneyVisible` afterwards. CSS hides any `[data-money-amount]` while it is present, which is what
 * stops a stored "hidden" from painting the money for a frame while React hydrates.
 */
export { MONEY_HIDDEN_ATTRIBUTE };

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
    applyAttribute(!visible);
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): boolean {
  return visible;
}

function applyAttribute(hidden: boolean): void {
  try {
    if (hidden) document.documentElement.setAttribute(MONEY_HIDDEN_ATTRIBUTE, "");
    else document.documentElement.removeAttribute(MONEY_HIDDEN_ATTRIBUTE);
  } catch {
    // No document (a test rendering without a DOM): the value still travels through the store.
  }
}

function getServerSnapshot(): boolean {
  return true;
}

/** The one writer. Every control calls this; nothing else may set the value. */
export function setMoneyVisible(next: boolean): void {
  visible = next;
  hydrated = true;
  applyAttribute(!next);
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "visible" : "hidden");
  } catch {
    // Storage is a convenience, not the source of truth for this session.
  }
  for (const listener of listeners) listener();
}

/** Test seam: forget the in-memory value **and** the stored one. */
export function resetMoneyVisibility(): void {
  visible = true;
  hydrated = false;
  applyAttribute(false);
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
  for (const listener of listeners) listener();
}

/**
 * Test seam: forget the in-memory value only, leaving storage alone.
 *
 * This is what makes the persistence testable. Without it a test can only ever see the value it just
 * set in memory, so deleting every `localStorage` call from this file would leave the suite green - a
 * body promising persistence that nothing holds. With it, a test writes through `setMoneyVisible`,
 * drops the memory, and reads the value back: the only way that comes back hidden is storage.
 */
export function resetMoneyVisibilityMemoryOnly(): void {
  visible = true;
  hydrated = false;
  for (const listener of listeners) listener();
}

/** Test seam: what the browser would hand a fresh tab. */
export function readStoredMoneyVisibility(): boolean {
  return readStored();
}

export function useMoneyVisibility(): [boolean, (next: boolean) => void] {
  const visibleNow = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return [visibleNow, setMoneyVisible];
}
