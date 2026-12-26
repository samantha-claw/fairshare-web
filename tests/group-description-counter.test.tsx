// @vitest-environment jsdom
// #635: the create form's description counter counted UTF-16 code units, so 250 emoji read as 500 and
// the field's `maxLength={500}` - also UTF-16 units - refused the 251st. The function counts characters
// (`char_length`), so the form refused text the database would have accepted, at half the stated length.
//
// Two things are asserted here, and they are different claims. The rendered half reads the counter out
// of the DOM for strings outside the basic plane, because that is where the wrong number was visible.
// The schema half asserts the counter and `createGroupSchema` agree about every fixture: the counter
// must never show a number inside the limit for a value the schema refuses, or outside it for a value
// the schema accepts. `tests/group-description-length.test.ts` holds the schema and the SQL bound equal;
// this file holds the counter and the schema equal, which is the pair that was broken.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/en/dashboard/groups/new",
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

import CreateGroupPage from "@/app/[locale]/dashboard/groups/new/page";
import {
  GROUP_DESCRIPTION_MAX_LENGTH,
  countCharacters,
  createGroupSchema,
} from "@/lib/validations";

/** One code point, two UTF-16 code units: the character that made the old counter read double. */
const EMOJI = "😀";
/** Seven code points, eleven UTF-16 code units. */
const FAMILY = "👨‍👩‍👧‍👦";
/** Two code points, four UTF-16 code units. */
const FLAG = "🇪🇬";
/** Two code points: the thumb and its skin-tone modifier. */
const SKIN = "👍🏽";

const accepts = (description: string) =>
  createGroupSchema.safeParse({ name: "Weekend trip", description }).success;

/** Renders the form and returns the description field and the counter above it. */
async function renderForm() {
  const { container } = render(<CreateGroupPage />);
  // The page renders its skeleton until the session effect resolves.
  await waitFor(() => expect(container.querySelector("#group-description")).not.toBeNull());
  const field = container.querySelector("#group-description") as HTMLTextAreaElement;
  // #633: the counter is a sibling of the label, not a child of it - inside the label it became part
  // of the field's accessible name. Its id is the contract now.
  const counter = container.querySelector("#group-description-count");
  if (!counter) throw new Error("no counter beside the description field");
  return { field, counter };
}

afterEach(cleanup);

describe("#635 the description counter counts characters, not UTF-16 units", () => {
  it("shows 250 for 250 emoji, where it used to show 500", async () => {
    const { field, counter } = await renderForm();
    const value = EMOJI.repeat(250);
    expect(value.length, "the fixture has to be 500 UTF-16 units for this to prove anything").toBe(500);
    fireEvent.change(field, { target: { value } });
    expect(counter.textContent?.trim()).toBe(`250/${GROUP_DESCRIPTION_MAX_LENGTH}`);
  });

  it("shows 315 for 45 family emoji, where it used to show 495", async () => {
    const { field, counter } = await renderForm();
    const value = FAMILY.repeat(45);
    expect(value.length, "the fixture has to be 495 UTF-16 units").toBe(495);
    fireEvent.change(field, { target: { value } });
    expect(counter.textContent?.trim()).toBe(`315/${GROUP_DESCRIPTION_MAX_LENGTH}`);
  });

  it("counts a skin-tone and a flag sequence by code point", async () => {
    const { field, counter } = await renderForm();
    fireEvent.change(field, { target: { value: SKIN.repeat(250) } });
    expect(counter.textContent?.trim()).toBe(`500/${GROUP_DESCRIPTION_MAX_LENGTH}`);
    fireEvent.change(field, { target: { value: FLAG.repeat(251) } });
    expect(counter.textContent?.trim()).toBe(`502/${GROUP_DESCRIPTION_MAX_LENGTH}`);
  });

  it("holds the worst legal value whole, and caps the field only far above it", async () => {
    const { field, counter } = await renderForm();
    const cap = Number(field.getAttribute("maxLength"));
    // The worst legal value is 500 code points of astral text: 1000 UTF-16 units. An HTML `maxlength` is
    // counted in units, so a cap at or below 1000 would refuse a legal value - which is what
    // `maxLength={500}` did, at 250 astral characters. The attribute is a paste guard and has to sit
    // far above the worst case; tightening it toward the bound reintroduces #635.
    const worst = EMOJI.repeat(GROUP_DESCRIPTION_MAX_LENGTH);
    expect(worst.length, "the worst case has to be 1000 UTF-16 units").toBe(1000);
    expect(cap, "a cap at or below the worst case refuses a legal value").toBeGreaterThan(worst.length);
    expect(cap).toBe(4000);

    fireEvent.change(field, { target: { value: worst } });
    expect([...field.value].length, "the field holds all 500 code points").toBe(GROUP_DESCRIPTION_MAX_LENGTH);
    expect(counter.textContent?.trim()).toBe(`500/${GROUP_DESCRIPTION_MAX_LENGTH}`);
    expect(accepts(worst), "the schema accepts the value the counter calls full").toBe(true);
  });
});

describe("#635 the counter and the schema agree about every fixture", () => {
  const fixtures: Array<[string, string]> = [
    ["empty", ""],
    ["ascii 499", "x".repeat(499)],
    ["ascii 500", "x".repeat(500)],
    ["ascii 501", "x".repeat(501)],
    ["arabic 500", "ع".repeat(500)],
    ["arabic 501", "ع".repeat(501)],
    ["astral 500", EMOJI.repeat(500)],
    ["astral 501", EMOJI.repeat(501)],
    ["family 71", FAMILY.repeat(71)],
    ["family 72", FAMILY.repeat(72)],
    ["flag 250", FLAG.repeat(250)],
    ["flag 251", FLAG.repeat(251)],
    ["skin 250", SKIN.repeat(250)],
    ["skin 251", SKIN.repeat(251)],
    ["combining 250", "e\u0301".repeat(250)],
    ["combining 500", "e\u0301".repeat(500)],
  ];

  it.each(fixtures)("counts %s the way the schema judges it", (_name, value) => {
    const shown = countCharacters(value);
    expect(shown <= GROUP_DESCRIPTION_MAX_LENGTH, `${_name}: counter says ${shown}/${GROUP_DESCRIPTION_MAX_LENGTH}, schema says ${accepts(value)}`).toBe(accepts(value));
  });

  it("refuses 501 code points with the sentence that names the limit", () => {
    const refused = createGroupSchema.safeParse({ name: "Weekend trip", description: EMOJI.repeat(501) });
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.error.issues[0].message).toBe(
        `Description must be under ${GROUP_DESCRIPTION_MAX_LENGTH} characters.`
      );
    }
  });

  // The schema's bound is only correct because zod 4 counts a string in code points. That is zod's
  // behaviour, not the language's, so it is pinned here: an upgrade that counted code units again would
  // refuse 500 astral characters (1000 units) and halve the limit, exactly as the counter did.
  it("pins zod counting code points rather than code units or grapheme clusters", () => {
    expect(EMOJI.repeat(500).length, "the fixture has to be 1000 UTF-16 units").toBe(1000);
    expect(accepts(EMOJI.repeat(500)), "500 code points must pass").toBe(true);
    expect(accepts(EMOJI.repeat(501)), "501 code points must fail").toBe(false);
    // 100 families is 100 grapheme clusters but 700 code points, so this is not counting graphemes.
    expect(accepts(FAMILY.repeat(100))).toBe(false);
    expect(countCharacters(FAMILY.repeat(100))).toBe(700);
  });
});

describe("#649 the description counter measures the trimmed value", () => {
  it("reads 500 for 500 characters plus a trailing space, and the schema accepts it", async () => {
    const { field, counter } = await renderForm();
    const value = "x".repeat(500) + " ";
    expect(countCharacters(value), "the raw value is over the bound").toBe(501);
    fireEvent.change(field, { target: { value } });
    expect(counter.textContent?.trim()).toBe(`500/${GROUP_DESCRIPTION_MAX_LENGTH}`);
    // The point of the issue: the function stores `nullif(btrim(...), '')`, which is 500 here, so the
    // form refusing it was refusing text the database would have kept.
    expect(accepts(value), "the schema must accept what the function stores").toBe(true);
  });

  it("still refuses 501 characters that are not spaces", () => {
    expect(accepts("x".repeat(501))).toBe(false);
    expect(countCharacters("x".repeat(501))).toBe(501);
  });
});
