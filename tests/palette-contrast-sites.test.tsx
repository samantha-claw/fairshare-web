// @vitest-environment jsdom
// #525: two palette sites that the #518 sweep left failing beside a colour it had fixed - the
// language switcher's target-locale colour (text-blue-500) and the toast icons. This file measures the
// rendered classes instead of asserting them as strings: the Tailwind palette is oklch, the class a
// component carries is read off the DOM, and the contrast is computed here, so a change back to a
// failing colour fails the file whatever way the class is written.
//
// The surfaces are the ones each site actually sits on, not just --surface:
//   - the landing header at rest is the page background, and its scrolled state is bg-surface/80
//     composited over that background;
//   - the mobile menu is --surface;
//   - a hover is a surface change of its own (hover:bg-surface-2);
//   - a toast card does not flip with the theme, so its wash is the same pastel in both.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/en" }));

import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { ToastContainer } from "@/components/ui/toast-container";
import type { Toast } from "@/hooks/use-toast";

/* ── oklch -> sRGB, the same conversion the browser does for these palette values ───────────── */
function oklchToSrgb(value: string): [number, number, number] {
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
}

const palette = (() => {
  const css = readFileSync(join(process.cwd(), "node_modules/tailwindcss/theme.css"), "utf8");
  const map = new Map<string, [number, number, number]>();
  for (const m of css.matchAll(/--color-([a-z]+-\d{2,3}):\s*(oklch\([^)]*\));/g)) {
    map.set(m[1], oklchToSrgb(m[2]));
  }
  return map;
})();

const hex = (h: string): [number, number, number] => {
  const n = h.replace("#", "");
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)];
};

const mix = (top: [number, number, number], alpha: number, under: [number, number, number]) =>
  top.map((v, i) => Math.round(v * alpha + under[i] * (1 - alpha))) as [number, number, number];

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

/* ── The surfaces, from app/[locale]/globals.css ─────────────────────────────────────────────── */
const LIGHT = { background: hex("#F2F2F2"), surface: hex("#FFFFFF"), surface2: hex("#F7F7F7") };
const DARK = { background: hex("#141414"), surface: hex("#1C1C1C"), surface2: hex("#222222") };
const scrolled = (t: typeof LIGHT) => mix(t.surface, 0.8, t.background);

/** Every surface the switcher's own colour lands on, per theme. */
const switcherSurfaces = (t: typeof LIGHT) => [
  ["page background", t.background],
  ["scrolled header (surface/80)", scrolled(t)],
  ["mobile menu surface", t.surface],
  ["hover surface", t.surface2],
] as const;

const colourClasses = (className: string) =>
  className.split(/\s+/).filter((c) => /^(dark:)?text-[a-z]+-\d{2,3}$/.test(c));

const paletteFor = (classes: string[], dark: boolean) => {
  const picked = dark ? classes.find((c) => c.startsWith("dark:")) : classes.find((c) => !c.startsWith("dark:"));
  if (!picked) throw new Error(`no ${dark ? "dark" : "light"} colour in: ${classes.join(" ")}`);
  const value = palette.get(picked.replace(/^dark:text-/, "").replace(/^text-/, ""));
  if (!value) throw new Error(`no palette value for ${picked}`);
  return value;
};

const TOASTS: Toast[] = [
  { id: "1", type: "success", message: "saved" },
  { id: "2", type: "error", message: "failed" },
  { id: "3", type: "info", message: "note" },
];
const WASH = { success: hex("#ECFDF5"), error: hex("#FEF2F2"), info: hex("#EFF6FF") };

afterEach(cleanup);

describe("#525 the palette sites #518 left beside its fixes", () => {
  it("clears 4.5:1 for the switcher's target-locale colour on every surface it appears on", () => {
    const { container } = render(<LanguageSwitcher />);
    const classes = colourClasses(container.querySelector("a")!.className);

    for (const [theme, surfaces] of [["light", LIGHT], ["dark", DARK]] as const) {
      const colour = paletteFor(classes, theme === "dark");
      for (const [name, surface] of switcherSurfaces(surfaces)) {
        const measured = ratio(colour, surface);
        expect(measured, `${theme} / ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears 3:1 for each toast icon on its own wash, in both themes", () => {
    const { container } = render(<ToastContainer toasts={TOASTS} onDismiss={() => {}} />);
    // The type icon is the toast row's own child; the dismiss X sits inside its button.
    const icons = [...container.querySelectorAll('[role="alert"] > svg')];

    expect(icons.length).toBe(TOASTS.length);
    for (const [index, toast] of TOASTS.entries()) {
      const classes = colourClasses(icons[index].getAttribute("class") ?? "");
      // The card does not flip, so an icon that flips paints the dark-theme colour onto a light wash.
      expect(classes.filter((c) => c.startsWith("dark:")), `${toast.type} icon carries a dark: variant`).toEqual([]);
      const colour = paletteFor(classes, false);
      expect(ratio(colour, WASH[toast.type]), `${toast.type} icon on its wash`).toBeGreaterThanOrEqual(3);
    }
  });
});
