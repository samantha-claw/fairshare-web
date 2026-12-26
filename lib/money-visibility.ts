/**
 * Where the shared money-visibility preference lives in `localStorage`.
 *
 * It sits in a module of its own, with no `"use client"`, because two places need it and they run on
 * opposite sides of the boundary: the hook that reads and writes it, and the inline script in
 * `app/layout.tsx` that applies a stored "hidden" to `<html>` before first paint. That script is
 * server-rendered into the document, so it cannot import a value out of a client module - it would get
 * a client reference rather than the string.
 *
 * One constant rather than two literals is the whole point. Two literals that happen to match look
 * connected and are not: renaming one leaves the script reading a key nothing writes, the pre-paint
 * attribute never lands, and the money paints for a frame on a screen the user thought was hidden. No
 * test would fail, because both strings are still valid on their own. Interpolating this constant into
 * the script's source makes a rename change both or fail to build.
 */
export const MONEY_VISIBILITY_STORAGE_KEY = "fairshare.moneyVisible";
