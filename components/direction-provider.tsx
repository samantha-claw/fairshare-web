"use client";

import { Direction } from "radix-ui";

/**
 * #503: Radix primitives that take a direction (Select, Tabs) read it from this context, not from the
 * `dir` attribute on `<html>`. Without a provider every Radix Select ran LTR in Arabic while its own
 * stylesheet followed the page: the item text and the check indicator landed on opposite sides, and
 * the arrow keys moved the highlight the wrong way.
 *
 * This wrapper exists so the client-only Radix package never enters the server graph: importing
 * `radix-ui` straight into `app/[locale]/layout.tsx` fails the build at page-data collection with
 * "n.createContext is not a function".
 */
export function DirectionProvider({
  dir,
  children,
}: {
  dir: "rtl" | "ltr";
  children: React.ReactNode;
}) {
  return <Direction.Provider dir={dir}>{children}</Direction.Provider>;
}
