// @vitest-environment jsdom
// #297: four counters across two forms compared `length > maxLength` under a `maxLength`, so their
// warning colour could never fire from the keyboard - the field refuses the character that would make
// the comparison true. Ruled: the count is information, not an error, and the danger colour in these
// forms already means "this field is in error" (it comes with `aria-invalid` and a message under the
// field). All four counters now render plain, in the normal colour for their form.
//
// This measures the rendered class rather than asserting it: the colour is resolved from the DOM (the
// token, or the Tailwind palette converted from oklch) and compared to the form's normal text token in
// both themes, so re-adding a warning colour - or a `dark:` one - fails here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${JSON.stringify(values)})` : key,
  useLocale: () => "en",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/en/dashboard/profile/edit",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/en/dashboard/groups/new", Link: "a" };
});
vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }),
      getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
    },
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "or", "eq", "in", "maybeSingle", "single", "order", "limit"]) chain[method] = () => chain;
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve);
      return chain;
    },
    rpc: async () => ({ data: null, error: null }),
  };
  return { createClient: () => client };
});
vi.mock("@/hooks/use-username-availability", () => ({
  useUsernameAvailability: () => ({ state: "idle", suggestions: [], check: vi.fn(), choose: vi.fn() }),
}));
vi.mock("@/hooks/use-auth", () => ({ generateCandidates: () => [] }));
vi.mock("@/hooks/use-profile-edit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-profile-edit")>();
  return {
    ...actual,
    useProfileEdit: () => ({
      // Both counters are pushed past their maximum, which typing cannot do: `maxLength` stops the
      // keystroke. That is the state the old warning colour was written for, and the one it could never
      // reach from the keyboard.
      formData: { display_name: "d".repeat(51), username: "u".repeat(31), full_name: "f".repeat(101), bio: "b".repeat(251), avatar_url: "" },
      errors: {},
      saving: false,
      saveSuccess: false,
      loading: false,
      avatarFileProblem: null,
      avatarUploading: false,
      setField: vi.fn(),
      setAvatarFile: vi.fn(),
      removeAvatar: vi.fn(),
      handleSave: vi.fn(),
      dirty: false,
    }),
  };
});

import CreateGroupPage from "@/app/[locale]/dashboard/groups/new/page";
import ProfileEditPage from "@/app/[locale]/dashboard/profile/edit/page";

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

const token = (theme: "light" | "dark", name: string): [number, number, number] => {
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

/** The colour that wins on an element: important, then a dark variant, then the last plain one. */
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
  if (/^(text-danger|text-primary|text-secondary|text-tertiary)$/.test(winner.name)) return token(theme, winner.name);
  const value = palette.get(winner.name);
  if (!value) throw new Error(`no colour for text-${winner.name}`);
  return value;
};

const counters = (container: HTMLElement) =>
  [...container.querySelectorAll("span")].filter((span) => /^\d+\/\d+$/.test((span.textContent ?? "").trim()));

afterEach(cleanup);

describe("#297 no counter carries a warning colour", () => {
  it("renders the create page's two counters in the form's normal text colour, both themes", async () => {
    const { container } = render(<CreateGroupPage />);
    // The page renders its skeleton until the session effect resolves.
    await act(async () => { await Promise.resolve(); });

    // Push both fields past their maximum. The name field's `maxLength` stops the keystroke, so a
    // keyboard cannot get there; the description field has carried no cap since #635, where the UTF-16
    // `maxLength` was removed for refusing text the function accepts. Setting both values directly is
    // the way to reach the state the old warning colour was written for, and it is where a re-added
    // conditional would show up.
    const [nameInput, descriptionInput] = [...container.querySelectorAll("input[type=text], textarea")] as
      | HTMLInputElement[]
      | HTMLTextAreaElement[];
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: "a".repeat(81) } });
      fireEvent.change(descriptionInput, { target: { value: "a".repeat(501) } });
    });

    const found = counters(container);
    // The name field and the description field, both reading past their limit.
    expect(found.map((c) => c.textContent?.trim())).toEqual(["81/80", "501/500"]);
    for (const theme of ["light", "dark"] as const) {
      // #553: the same element on the other page is tertiary, and this is the token it uses wherever it
      // appears - see the profile case below, which asserts the same one.
      const expected = token(theme, "text-tertiary");
      for (const counter of found) {
        expect(resolvedColour(counter.className, theme), `${theme} ${counter.textContent}`).toEqual(expected);
      }
    }
  });

  it("renders the profile edit page's counters in the form's normal text colour, both themes", () => {
    const { container } = render(<ProfileEditPage />);
    const found = counters(container);
    // Four counters on this page, all past their own maximum: display name (50), username (30), full
    // name (100) and the bio textarea (250) - the last one from a different component than the other
    // three, which is why a count alone would let a site go unexercised.
    expect(found.map((c) => c.textContent?.trim())).toEqual(["51/50", "31/30", "101/100", "251/250"]);
    for (const theme of ["light", "dark"] as const) {
      const expected = token(theme, "text-tertiary");
      for (const counter of found) {
        expect(resolvedColour(counter.className, theme), `${theme} ${counter.textContent}`).toEqual(expected);
      }
    }
  });

  // #553: the two pages are two renderings of one element, so the assertion that matters is that they
  // agree - not that each is internally consistent. Read both pages here and compare the colours.
  it("renders the counter in the same colour on both pages, both themes", async () => {
    const create = render(<CreateGroupPage />);
    // The create page renders its skeleton until the session effect resolves.
    await act(async () => { await Promise.resolve(); });
    const createCounters = counters(create.container);
    const profile = render(<ProfileEditPage />);
    const profileCounters = counters(profile.container);

    expect(createCounters.length).toBeGreaterThan(0);
    expect(profileCounters.length).toBeGreaterThan(0);

    for (const theme of ["light", "dark"] as const) {
      const onCreate = resolvedColour(createCounters[0].className, theme);
      const onProfile = resolvedColour(profileCounters[0].className, theme);
      expect(onCreate, `${theme}: create vs profile counter colour`).toEqual(onProfile);
    }
  });
});
