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
import { GROUP_NAME_MAX_LENGTH } from "@/lib/validations";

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

    expect(nameInput(container).getAttribute("maxLength")).toBe(String(GROUP_NAME_MAX_LENGTH));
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
