// @vitest-environment jsdom
// #383 — the currency picker has to be operable without a mouse: the list must be a listbox of
// options, Escape must close it and hand focus back to the trigger, and choosing an option must
// reach the page. These assertions drive the rendered page rather than reading its source, because
// the picker's ARIA comes from Radix Popover and would otherwise be a claim about a library.
import { describe, expect, it, vi, beforeAll, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";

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

// Nothing here unmounts for us: the config sets no globals and no setup file, so Testing Library's
// automatic cleanup never registers. Without this, every case in this file leaves its tree mounted
// and the document-level lookups below can find a previous case's listbox.
afterEach(() => {
  cleanup();
});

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
  const { container, unmount } = render(<CreateGroupPage />);
  await act(async () => {
    await Promise.resolve();
  });
  return { container, unmount };
}

function highlightedOption(container: HTMLElement): string | null {
  const search = container.ownerDocument.querySelector('input[role="combobox"]');
  const id = search?.getAttribute("aria-activedescendant");
  if (!id) return null;
  return container.ownerDocument.getElementById(id)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
}

describe("#383 the currency picker without a mouse", () => {
  it("opens onto a listbox of options, with focus in the search field", async () => {
    const { container } = await renderPage();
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
    const { container } = await renderPage();
    const button = trigger(container);
    button.focus();

    await act(async () => {
      fireEvent.keyDown(button, { key: "Enter", code: "Enter" });
    });

    expect(document.querySelector('[role="listbox"]'), "Enter did not open the picker").not.toBeNull();
    expect(trigger(container).getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.getAttribute("role")).toBe("combobox");
  });

  // The trigger shows USD. Opening must put the highlight on USD, or a keyboard user who opens
  // with Enter and presses Enter again silently changes the group's currency to the first row.
  it("highlights the currency already chosen, whichever way it was opened", async () => {
    const pointer = await renderPage();
    await act(async () => {
      fireEvent.click(trigger(pointer.container));
    });
    const afterPointer = highlightedOption(pointer.container);
    expect(afterPointer, "the pointer open highlighted nothing").not.toBeNull();
    expect(afterPointer).toContain("USD");
    pointer.unmount();

    const keyboard = await renderPage();
    const button = trigger(keyboard.container);
    button.focus();
    await act(async () => {
      fireEvent.keyDown(button, { key: "Enter", code: "Enter" });
    });
    const afterKeyboard = highlightedOption(keyboard.container);

    expect(afterKeyboard).toBe(afterPointer);
  });

  // The portal is the fix for the panel sitting behind the fixed bottom bar. Without these two
  // assertions the suite stays green if someone deletes Popover.Portal to simplify the JSX.
  it("keeps the list out of the page's own tree, and takes it with it on unmount", async () => {
    const { container, unmount } = await renderPage();
    await act(async () => {
      fireEvent.click(trigger(container));
    });

    const listbox = document.querySelector('[role="listbox"]');
    expect(listbox).not.toBeNull();
    expect(container.contains(listbox), "the list is rendered inside the page, not portalled").toBe(false);

    unmount();
    expect(document.querySelector('[role="listbox"]'), "the list outlived the page").toBeNull();
    expect(document.querySelector('[role="option"]')).toBeNull();
  });

  it("closes on Escape and gives focus back to the trigger", async () => {
    const { container } = await renderPage();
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

    // Radix restores focus in a timer, not in the same tick: in a browser the sequence is list
    // closed with focus on body, then focus on the trigger one macrotask later. Reading
    // activeElement straight after act() therefore races the restore and sees body on a slower
    // machine. This waits for the restore rather than assuming it already happened.
    await waitFor(() => {
      expect(document.activeElement).toBe(trigger(container));
    });
  });

  it("takes the highlighted option with Enter, and the trigger shows it", async () => {
    const { container } = await renderPage();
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
