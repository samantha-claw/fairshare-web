"use client";

import { Direction } from "radix-ui";

/**
 * #503: Radix primitives that take a direction (Select, Tabs) read it from this context, not from the
 * `dir` attribute on `<html>`. Without a provider every Radix Select ran LTR in Arabic while its own
 * stylesheet followed the page, so the item text and the check indicator landed on opposite sides.
 *
 * What Select does with the direction is narrow, and the earlier draft of this comment got it wrong:
 * `@radix-ui/react-select` calls `useDirection` once, to put `dir` on its content element. It has no
 * direction-sensitive key handling. The arrow keys that follow the reading direction live in
 * `RovingFocusGroup`, which `Tabs` uses - that is why #498's explicit `dir` on the Tabs root fixed the
 * tab strip's arrows, and why this provider does not replace it.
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
