// @vitest-environment jsdom
// The create page's name field and its counter have to agree. The field's maxLength and the counter's
// denominator come from the same constant (#41), and these assertions read what the page actually
// renders rather than what the source says: "80/80" on a field that refuses the 81st character is the
// bug this replaces.
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";

vi.mock("@/i18n/navigation", () => {
  const router = { push: () => {}, replace: () => {}, refresh: () => {} };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/new", Link: "a" };
});

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${JSON.stringify(values)})` : key,
  useLocale: () => "en",
}));

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "or", "eq", "in"]) chain[method] = () => chain;
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve);
      return chain;
    },
    rpc: async () => ({ data: null, error: null }),
  };
  return { createClient: () => client };
});

import CreateGroupPage from "@/app/[locale]/dashboard/groups/new/page";
import { GROUP_NAME_MAX_LENGTH, countCharacters, createGroupSchema, pasteGuard } from "@/lib/validations";

function counter(container: HTMLElement): HTMLElement | undefined {
  return Array.from(container.querySelectorAll("span")).find((span) =>
    /^\d+\/\d+$/.test((span.textContent ?? "").trim())
  );
}

function nameInput(container: HTMLElement): HTMLInputElement {
  return container.querySelector("input[type=text]") as HTMLInputElement;
}

async function renderPage() {
  const { container } = render(<CreateGroupPage />);
  await act(async () => {
    await Promise.resolve();
  });
  return container;
}

describe("#41 the name field and its counter agree", () => {
  it("starts at zero and advertises the limit the field enforces", async () => {
    const container = await renderPage();

    // #639: the cap is a paste guard, not the constant - an HTML maxlength counts UTF-16 units while the
    // bound is code points, so a cap at the constant refuses astral names at half the stated length.
    expect(nameInput(container).getAttribute("maxLength")).toBe(String(pasteGuard(GROUP_NAME_MAX_LENGTH)));
    expect(counter(container)?.textContent?.trim()).toBe(`0/${GROUP_NAME_MAX_LENGTH}`);
  });

  it("reads the limit itself at the limit, and is not in its warning state there", async () => {
    const container = await renderPage();

    await act(async () => {
      fireEvent.change(nameInput(container), {
        target: { value: "a".repeat(GROUP_NAME_MAX_LENGTH) },
      });
    });

    const span = counter(container);
    expect(span?.textContent?.trim()).toBe(`${GROUP_NAME_MAX_LENGTH}/${GROUP_NAME_MAX_LENGTH}`);
    expect(span?.className).not.toContain("text-negative");
  });

  it("keeps counting past the limit without changing colour, because typing cannot reach it", async () => {
    // jsdom does not enforce maxLength, so this is the one way to get the value past the limit; in a
    // browser the field stops at the limit and the state is unreachable by typing.
    //
    // #297 ruled that the counter carries no warning colour at all: the state it used to warn in could
    // never fire, and this form's danger colour already means "this field is in error" - it comes with
    // aria-invalid and a message under the field. The count stays honest, the colour stays plain.
    const container = await renderPage();

    await act(async () => {
      fireEvent.change(nameInput(container), {
        target: { value: "a".repeat(GROUP_NAME_MAX_LENGTH + 1) },
      });
    });

    const span = counter(container);
    expect(span?.textContent?.trim()).toBe(`${GROUP_NAME_MAX_LENGTH + 1}/${GROUP_NAME_MAX_LENGTH}`);
    // #553: tertiary, the token the same counter uses on the profile page.
    expect(span?.className).toContain("text-text-tertiary");
    expect(span?.className).not.toContain("text-text-danger");
  });
});

describe("#639 the name counter counts characters, not UTF-16 units", () => {
  it("shows 40 for 40 emoji, where it used to show 80", async () => {
    const container = await renderPage();
    const value = "😀".repeat(40);
    expect(value.length, "the fixture has to be 80 UTF-16 units for this to prove anything").toBe(80);
    fireEvent.change(nameInput(container), { target: { value } });
    expect(counter(container)?.textContent?.trim()).toBe(`40/${GROUP_NAME_MAX_LENGTH}`);
  });

  it("counts a family emoji by code point", async () => {
    const container = await renderPage();
    const value = "👨‍👩‍👧‍👦".repeat(11);
    expect(value.length, "11 family sequences are 77 code points and 121 units").toBe(121);
    fireEvent.change(nameInput(container), { target: { value } });
    expect(counter(container)?.textContent?.trim()).toBe(`77/${GROUP_NAME_MAX_LENGTH}`);
  });

  it("holds the worst legal name whole, and caps the field only far above it", async () => {
    const container = await renderPage();
    const field = nameInput(container);
    const cap = Number(field.getAttribute("maxLength"));
    // 80 code points of astral text is the worst legal name: 160 UTF-16 units. A cap at or below that
    // refuses a legal value, which is what `maxLength={GROUP_NAME_MAX_LENGTH}` did at 40 emoji.
    const worst = "😀".repeat(GROUP_NAME_MAX_LENGTH);
    expect(worst.length).toBe(160);
    expect(cap, "a cap at or below the worst case refuses a legal name").toBeGreaterThan(worst.length);
    expect(cap).toBe(pasteGuard(GROUP_NAME_MAX_LENGTH));

    fireEvent.change(field, { target: { value: worst } });
    expect(countCharacters(field.value), "the field holds all 80 code points").toBe(GROUP_NAME_MAX_LENGTH);
    expect(counter(container)?.textContent?.trim()).toBe(`${GROUP_NAME_MAX_LENGTH}/${GROUP_NAME_MAX_LENGTH}`);

    // The schema is the bound and counts the same thing the counter does: the worst legal name passes,
    // one more code point does not.
    expect(createGroupSchema.safeParse({ name: worst, description: "" }).success).toBe(true);
    const refused = createGroupSchema.safeParse({ name: worst + "😀", description: "" });
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.error.issues[0].message).toBe(`Group name must be under ${GROUP_NAME_MAX_LENGTH} characters.`);
    }
  });
});

describe("#649 the name counter measures the trimmed value, like the schema and the function", () => {
  it("reads 80 for 80 characters plus trailing spaces", async () => {
    const container = await renderPage();
    // `.trim()` runs before `.max` in createGroupSchema and `create_group` stores `btrim(p_name)`, so
    // the trailing spaces are not part of the value either of them measures. The counter used to read
    // them: 80 characters and three spaces showed 83/80 on a name that saves fine.
    const value = "a".repeat(80) + "   ";
    expect(countCharacters(value)).toBe(83);
    fireEvent.change(nameInput(container), { target: { value } });
    expect(counter(container)?.textContent?.trim()).toBe(`${GROUP_NAME_MAX_LENGTH}/${GROUP_NAME_MAX_LENGTH}`);
    expect(createGroupSchema.safeParse({ name: value, description: "" }).success).toBe(true);
  });

  it("still reads 81 for 81 characters that are not spaces", async () => {
    const container = await renderPage();
    const value = "a".repeat(81);
    fireEvent.change(nameInput(container), { target: { value } });
    expect(counter(container)?.textContent?.trim()).toBe(`81/${GROUP_NAME_MAX_LENGTH}`);
    expect(createGroupSchema.safeParse({ name: value, description: "" }).success).toBe(false);
  });
});
