// @vitest-environment jsdom
// #462: the negative net balance carried `text-red-600` with no dark counterpart, so it was chosen for
// a white surface and landed on the dark one at 3.57:1 - one legible amount and one not, on the same
// row, while the label directly under it already used the app's negative-text token.
//
// This measures the rendered class rather than asserting it: the colour is resolved from the DOM (the
// token, or the Tailwind palette converted from oklch) and the ratio is computed against --surface for
// both themes, so how the colour is written does not matter and a revert to a failing one fails here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("@/i18n/navigation", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { BalancesCard } from "@/app/[locale]/dashboard/groups/[id]/_components/balances-card";

const oklchToSrgb = (value: string): [number, number, number] => {
  const m = value.match(/oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)/);
  if (!m) throw new Error(`not an oklch colour: ${value}`);
  const L = Number(m[1]) / 100;
  const C = Number(m[2]);
  const h = (Number(m[3]) * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ];
  return lin.map((x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(x, 0), 1 / 2.4) - 0.055;
    return Math.min(255, Math.max(0, Math.round(v * 255)));
  }) as [number, number, number];
};

const palette = (() => {
  const css = readFileSync(join(process.cwd(), "node_modules/tailwindcss/theme.css"), "utf8");
  const map = new Map<string, [number, number, number]>();
  for (const m of css.matchAll(/--color-([a-z]+-\d{2,3}):\s*(oklch\([^)]*\));/g)) map.set(m[1], oklchToSrgb(m[2]));
  return map;
})();

const tokenHex = (theme: "light" | "dark", name: string): [number, number, number] => {
  const css = readFileSync(join(process.cwd(), "app/[locale]/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const start = css.indexOf(theme === "light" ? ":root" : "html.dark");
  const open = css.indexOf("{", start);
  let depth = 1;
  let i = open + 1;
  while (i < css.length && depth > 0) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") depth -= 1;
    i += 1;
  }
  const found = new RegExp(`--${name}:\\s*([^;]+);`).exec(css.slice(open + 1, i - 1));
  if (!found) throw new Error(`no --${name} in the ${theme} block`);
  const value = found[1].trim().replace("#", "");
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
};

const luminance = (c: [number, number, number]) => {
  const f = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
};

const ratio = (a: [number, number, number], b: [number, number, number]) => {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

/** The colour that wins on an element, from its class list: important, then a dark variant, then the last plain one. */
const resolvedColour = (className: string, theme: "light" | "dark"): [number, number, number] => {
  const candidates = className
    .split(/\s+/)
    .map((cls) => {
      const m = cls.match(/^(dark:)?text-([a-z]+(?:-[a-z0-9]+)*)(!)?$/);
      return m ? { name: m[2], dark: Boolean(m[1]), important: Boolean(m[3]) } : null;
    })
    .filter((c): c is { name: string; dark: boolean; important: boolean } => c !== null)
    .filter((c) => !c.dark || theme === "dark");

  if (candidates.length === 0) throw new Error(`no text colour in: ${className}`);
  const important = candidates.filter((c) => c.important);
  const dark = candidates.filter((c) => c.dark);
  const winner = important.at(-1) ?? dark.at(-1) ?? candidates.at(-1)!;

  if (/^(text-danger|text-primary|text-secondary|text-tertiary)$/.test(winner.name)) return tokenHex(theme, winner.name);
  const value = palette.get(winner.name);
  if (!value) throw new Error(`no colour for text-${winner.name}`);
  return value;
};

const balance = (userId: string, net: number) =>
  ({ user_id: userId, currency: "USD", net_balance: net } as never);

afterEach(cleanup);

describe("#462 the negative net balance reads in both themes", () => {
  it("keeps 4.5:1 against --surface for the negative amount, and for the positive one beside it", () => {
    const { container } = render(
      <BalancesCard
        balances={[balance("u1", -4000), balance("u2", 4000)]}
        currentUserId="u1"
        transfers={[]}
        members={[{ id: "u1", display_name: "Mu", username: "mu", full_name: "Mu" } as never, { id: "u2", display_name: "Sara", username: "sara", full_name: "Sara" } as never]}
        formerMembers={[]}
      />
    );

    // The net view is where the per-member amounts render.
    fireEvent.click(container.querySelectorAll("button")[1]);

    const amounts = [...container.querySelectorAll("span.tabular-nums")];
    expect(amounts.length).toBe(2);

    for (const theme of ["light", "dark"] as const) {
      const surface = tokenHex(theme, "surface");
      for (const amount of amounts) {
        const measured = ratio(resolvedColour(amount.className, theme), surface);
        expect(measured, `${theme} amount ${amount.textContent}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
