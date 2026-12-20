// @vitest-environment jsdom
// #383 — the currency picker has to be operable without a mouse: the list must be a listbox of
// options, Escape must close it and hand focus back to the trigger, and choosing an option must
// reach the page. These assertions drive the rendered page rather than reading its source, because
// the picker's ARIA comes from Radix Popover and would otherwise be a claim about a library.
import { describe, expect, it, vi, beforeAll } from "vitest";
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

// Radix's popper measures its anchor with ResizeObserver, which jsdom does not implement.
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.setPointerCapture = () => {};
  }
  Element.prototype.scrollIntoView = () => {};
});

function trigger(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector('button[aria-haspopup="listbox"]');
  if (!button) throw new Error("the currency trigger is missing");
  return button as HTMLButtonElement;
}

async function renderPage() {
  const { container } = render(<CreateGroupPage />);
  await act(async () => {
    await Promise.resolve();
  });
  return container;
}

describe("#383 the currency picker without a mouse", () => {
  it("opens onto a listbox of options, with focus in the search field", async () => {
    const container = await renderPage();
    const button = trigger(container);
    expect(button.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      fireEvent.click(button);
    });

    expect(trigger(container).getAttribute("aria-expanded")).toBe("true");

    const listbox = document.querySelector('[role="listbox"]');
    expect(listbox, "the open picker has no listbox").not.toBeNull();
    expect(listbox!.querySelectorAll('[role="option"]').length).toBe(20);

    const search = document.querySelector('input[role="combobox"]') as HTMLInputElement;
    expect(search, "the open picker has no search field").not.toBeNull();
    expect(document.activeElement).toBe(search);
    expect(search.getAttribute("aria-controls")).toBe(listbox!.id);
  });

  it("opens from the keyboard, which is how a keyboard user gets in at all", async () => {
    const container = await renderPage();
    const button = trigger(container);
    button.focus();

    await act(async () => {
      fireEvent.keyDown(button, { key: "Enter", code: "Enter" });
    });

    expect(document.querySelector('[role="listbox"]'), "Enter did not open the picker").not.toBeNull();
    expect(trigger(container).getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.getAttribute("role")).toBe("combobox");
  });

  it("closes on Escape and gives focus back to the trigger", async () => {
    const container = await renderPage();
    const button = trigger(container);

    await act(async () => {
      fireEvent.click(button);
    });
    const search = document.querySelector('input[role="combobox"]') as HTMLInputElement;
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();

    await act(async () => {
      fireEvent.keyDown(search, { key: "Escape", code: "Escape" });
    });

    expect(document.querySelector('[role="listbox"]'), "Escape left the list open").toBeNull();
    expect(trigger(container).getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger(container));
  });

  it("takes the highlighted option with Enter, and the trigger shows it", async () => {
    const container = await renderPage();
    const button = trigger(container);

    await act(async () => {
      fireEvent.click(button);
    });
    const search = document.querySelector('input[role="combobox"]') as HTMLInputElement;

    await act(async () => {
      fireEvent.change(search, { target: { value: "EGP" } });
    });

    const options = document.querySelectorAll('[role="option"]');
    expect(options.length).toBe(1);
    expect(options[0].textContent).toContain("EGP");

    await act(async () => {
      fireEvent.keyDown(search, { key: "Enter", code: "Enter" });
    });

    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger(container).textContent).toContain("EGP");
  });
});
