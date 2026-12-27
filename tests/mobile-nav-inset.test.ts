// #170: the mobile bottom bar clears the home indicator.
//
// What this file can prove: that the bar asks for the inset with a `0px` fallback rather than a bare
// `bottom-4`, that the shell still reserves the same inset so the scroll area clears the raised bar, and
// that neither has drifted. What it cannot prove: the raised position itself. `env(safe-area-inset-bottom)`
// is `0` in every browser without a cutout, including every desktop and the CI browser, so the branch
// where the bar moves up is unobservable here - the rendered case in `e2e/mobile-nav-inset.spec.ts` pins
// the fallback path instead, and the inset path is a stated gap rather than a claim.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const nav = readFileSync("components/layout/mobile-nav.tsx", "utf8");
const shell = readFileSync("components/layout/dashboard-shell.tsx", "utf8");

describe("#170 the mobile nav clears the home indicator", () => {
  it("asks for the inset with a zero fallback", () => {
    expect(nav).toContain("bottom-[calc(1rem_+_env(safe-area-inset-bottom,0px))]");
  });

  it("no longer pins the bar with a bare bottom utility", () => {
    expect(nav).not.toMatch(/className="fixed bottom-4 /);
  });

  it("keeps the shell's own reservation, so the scroll area still clears the bar", () => {
    expect(shell).toContain("pb-[calc(6.75rem_+_env(safe-area-inset-bottom))]");
  });

  it("does not carry the inset twice on the bar", () => {
    // One inset, in the position. A second on the bar itself (a padding, a margin) would double it on a
    // device that has one, which is the failure a fallback of `0px` hides everywhere else.
    const bar = nav.split("\n").find((line) => line.includes("bottom-[calc(1rem_")) ?? "";
    expect(bar.match(/safe-area-inset-bottom/g)?.length).toBe(1);
  });
});
