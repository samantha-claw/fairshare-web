// @vitest-environment jsdom
// #475: a Latin group name with a bracket in it rendered with the bracket at the wrong end in the
// Arabic UI - `[E2E] UI check 23 Dec` read `UI check 23 Dec [E2E]` in the group header and in the
// type-to-confirm sentence. The bracket is a neutral character, so inside an RTL paragraph it takes
// the paragraph's direction and resolves to the far side of the run.
//
// Two render sites, two mechanisms, because they are different kinds of thing: the header holds the
// name in an element, so `<bdi>` isolates the run; the confirm sentence interpolates the name into a
// plain string, so the isolate characters U+2068 (FSI) / U+2069 (PDI) do it. FSI and not U+2066
// (LRI): LRI forces the run left-to-right, which fixes a Latin name and reverses an Arabic one.
//
// Everything here is asserted on what renders. jsdom has no bidi engine, so the glyph order itself is
// measured in a browser (see the PR capture); what these assert is that each site still hands the name
// to the layout isolated, which is the half a unit test can hold.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const FSI = "\u2068";
const PDI = "\u2069";
const NAME = "[E2E] UI check 23 Dec";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key}:${Object.values(values).join(",")}` : key,
  useLocale: () => "ar",
  useFormatter: () => ({ number: (n: number) => String(n) }),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "g1", locale: "ar" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard/groups/g1",
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}));

// The page's own data layer, replaced with one group whose name carries a bracket. Every field the
// page reads is present, so the header renders for the same reason it renders in the app.
const h = vi.hoisted(() => ({ description: undefined as string | null | undefined, name: undefined as string | undefined }));
// #478 part 2: the settings modal now reads the toast provider for its success sentence, and these
// cases render it without one. Mocked rather than wrapped, the same way the other modal harnesses do.
vi.mock("@/hooks/use-toast", () => ({
    useToast: () => ({ success: vi.fn(), error: vi.fn(), confirm: vi.fn() }),
}));

vi.mock("@/hooks/group", () => {
  const noop = () => {};
  // #474: the description is read from the hoisted slot so each case can set it, including null,
  // which is what the RPC returns for a group created without one.
  const group = { id: "g1", name: "[E2E] UI check 23 Dec", description: h.description, owner_id: "u1", currency: "USD", created_at: "2026-12-01T00:00:00Z" };
  const data = {
    group,
    members: [{ id: "u1", name: "Mu", balance: 0 }],
    otherMembers: [],
    expenses: [],
    balances: [],
    currencyBalances: [],
    simplifiedDebts: [],
    formerMembers: [],
    pendingSettlements: [],
    completedSettlements: [],
    allActivities: [],
    totalGroupExpensesMinor: 0,
    totalGroupExpensesSkipped: false,
    currentUser: "u1",
    isOwner: true,
    canLeave: false,
    myNetBalance: 0,
    invite: null,
    loading: false,
    error: null,
    refetch: noop,
  };
  return {
    // Read the description at call time: the mock module is built once, so a value captured at import
    // would ignore whatever each case sets.
    useGroupData: () => ({ ...data, group: { ...data.group, name: h.name ?? data.group.name, description: h.description } }),
    useGroupActivityLog: () => ({ activities: [], loading: false }),
    useGroupExpenses: () => ({
      category: "", editingExpenseId: null, expenseAmount: "", expenseName: "", initialAmount: "",
      initialSplits: [], isExpenseModalOpen: false, openAddExpenseModal: noop, openEditExpenseModal: noop,
      paidBy: "", setCategory: noop, setExpenseAmount: noop, setExpenseName: noop, setIsExpenseModalOpen: noop,
      setPaidBy: noop, splitType: "equal", submittingExpense: false, handleSaveExpense: noop, handleDeleteExpense: noop,
    }),
    useGroupSettlements: () => ({
      handleApproveSettlement: noop, handleDeleteSettlement: noop, handleInitiateSettlement: noop,
      handleRejectSettlement: noop, isSettleModalOpen: false, openSettleUpModal: noop, processingSettlementId: null,
      setIsSettleModalOpen: noop, setSettleAmount: noop, setSettleReceiver: noop, settleAmount: "", settleReceiver: "",
      submittingSettle: false,
    }),
    useGroupMembers: () => ({
      addingMember: false, handleAddMember: noop, handleRemoveMember: noop, invitableFriends: [],
      isMemberModalOpen: false, loadingFriends: false, openMemberModal: noop, searchTerm: "",
      setIsMemberModalOpen: noop, setSearchTerm: noop,
    }),
    useGroupSettings: () => ({
      deleteConfirmText: "", deleteError: null, deletingGroup: false, handleDeleteGroup: noop,
      handleLeaveGroup: noop, isSettingsModalOpen: false, leaveError: null, leavingGroup: false,
      setDeleteConfirmText: noop, setIsSettingsModalOpen: noop,
    }),
    useGroupRealtime: () => undefined,
  };
});

import GroupPage from "@/app/[locale]/dashboard/groups/[id]/page";
import { truncateToWidth } from "@/app/[locale]/dashboard/groups/[id]/_components/truncated-run";
import { firstStrongDirection } from "@/lib/text-direction";
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const ar = JSON.parse(read("messages/ar.json"));
const en = JSON.parse(read("messages/en.json"));

const fill = (tpl: string, values: Record<string, string>) =>
  tpl.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

const settingsGroup = { id: "g1", name: NAME, owner_id: "u1", created_at: "2026-12-01T00:00:00Z", currency: "USD" } as never;

const modalProps = {
  isOpen: true,
  onClose: () => {},
  group: settingsGroup,
  members: [],
  isOwner: true,
  canLeave: false,
  myNetBalance: 0,
  deleteConfirmText: "",
  onDeleteConfirmTextChange: () => {},
  deletingGroup: false,
  leavingGroup: false,
  transferring: false,
  onTransferOwnership: async () => null,
  onDeleteGroup: () => {},
  onLeaveGroup: () => {},
};

afterEach(() => {
  cleanup();
  // Every case that sets a name or a description resets it, so the mock's group does not leak.
  h.name = undefined;
  h.description = undefined;
});

describe("#475 a group name keeps its own direction inside the Arabic UI", () => {
  it("renders the header name inside a bdi", () => {
    const { container } = render(<GroupPage />);

    const heading = container.querySelector("header h1");
    expect(heading).not.toBeNull();
    // The name reaches the layout as one isolated run, and the heading itself keeps the paragraph's
    // direction: a `dir` attribute here would move a Latin name to the left edge of the RTL header.
    expect(heading?.querySelector("bdi")?.textContent).toBe(NAME);
    expect(heading?.getAttribute("dir")).toBeNull();
  });

  it("renders the confirm sentence with the name isolated", () => {
    render(<SettingsModal {...modalProps} />);

    const field = screen.getByLabelText(`typeToConfirm:${FSI}${NAME}${PDI}`) as HTMLInputElement;
    // The whole rendered label: the instruction, and the name wrapped once, bracket inside.
    expect(field.labels?.[0].textContent).toBe(`typeToConfirm:${FSI}${NAME}${PDI}`);
    expect(field.labels?.length).toBe(1);
  });

  // #537: the two name sites this modal renders outside the confirm sentence. Both are the same
  // defect as the header, in the same file, and both are asserted on what renders.
  it("renders the Group Info name inside a bdi", () => {
    render(<SettingsModal {...modalProps} />);

    const label = screen.getByText("groupNameLabel");
    const value = label.nextElementSibling;
    expect(value?.querySelector("bdi")?.textContent).toBe(NAME);
    // The paragraph keeps the page's direction; only the run inside it is isolated.
    expect(value?.getAttribute("dir")).toBeNull();
  });

  it("isolates the name in the delete-confirm placeholder", () => {
    render(<SettingsModal {...modalProps} />);

    const field = screen.getByLabelText(`typeToConfirm:${FSI}${NAME}${PDI}`) as HTMLInputElement;
    // A placeholder is an attribute value, so it carries the characters rather than an element.
    expect(field.placeholder).toBe(`${FSI}${NAME}${PDI}`);
  });

  it("uses the Arabic sentence the fix assumes", () => {
    const sentence = fill(ar.groupSettings.typeToConfirm, { name: `${FSI}${NAME}${PDI}` });

    expect(sentence).toContain(`${FSI}${NAME}${PDI}`);
    expect(sentence).toContain(`${FSI}[E2E]`);
    expect(sentence).toContain(`Dec${PDI}`);
    expect((sentence.match(new RegExp(FSI, "g")) ?? []).length).toBe(1);
    expect((sentence.match(new RegExp(PDI, "g")) ?? []).length).toBe(1);
  });

  it("leaves the English sentence alone", () => {
    const sentence = fill(en.groupSettings.typeToConfirm, { name: NAME });
    expect(sentence).toContain(`"${NAME}"`);
    expect(sentence).not.toContain(FSI);
  });
});

// #474: the description the create form asks for was stored and rendered nowhere. It now sits in the
// header under the members and currency line, clamped to two lines, isolated like the name. jsdom has
// no layout, so the clamp itself is measured in a browser (see the PR captures); what these assert is
// that the element is there, in the right place, with the clamp classes and the isolation, and that a
// group without a description renders nothing at all.
describe("#474 the group description renders in the header", () => {
  const DESCRIPTION = "[E2E] dinner club 23 Dec";

  afterEach(() => {
    h.description = undefined;
  });

  it("renders the description under the members and currency line", () => {
    h.description = DESCRIPTION;
    const { container } = render(<GroupPage />);

    const members = container.querySelector("header p");
    expect(members).not.toBeNull();
    const description = members?.nextElementSibling as HTMLElement | null;
    expect(description?.textContent).toBe(DESCRIPTION);
  });

  it("isolates the description, and takes its own direction so the cut follows the run", () => {
    h.description = DESCRIPTION;
    const { container } = render(<GroupPage />);

    const paragraph = container.querySelectorAll("header p")[1];
    expect(paragraph?.querySelector("bdi")?.textContent).toBe(DESCRIPTION);
    // #593: the direction is set explicitly from the text's first strong character rather than left
    // to `dir="auto"`, which cannot see through the `<bdi>` inside it.
    expect(paragraph?.getAttribute("dir")).toBe("ltr");
  });

  it("clamps to two lines so a long description cannot push the header down", () => {
    h.description = "x ".repeat(400);
    const { container } = render(<GroupPage />);

    const paragraph = container.querySelectorAll("header p")[1];
    expect(paragraph?.className).toContain("line-clamp-2");
    // A single unbroken run must wrap rather than widen the header.
    expect(paragraph?.className).toContain("break-words");
  });

  it.each([
    ["absent", undefined],
    ["null, which is what the RPC returns", null],
    ["an empty string", ""],
  ])("renders nothing when the description is %s", (_label, value) => {
    h.description = value as string | null | undefined;
    const { container } = render(<GroupPage />);

    // The members line is the last paragraph in the header's text block, and nothing follows it.
    const members = container.querySelector("header p");
    expect(members?.nextElementSibling?.tagName).not.toBe("P");
  });
});

// #587: the heading's own truncation used to cut a Latin name from its start, because
// `text-overflow: ellipsis` marks the cut at the block's inline end. The placement stays RTL and the
// cut is made in script instead, against the run's direction. jsdom has no layout, so what is tested
// here is the pure cut and the fallback; the rendered geometry is measured in a browser.
describe("#587 the heading is cut against the run's direction", () => {
  // A stub that charges 10px per character, so the arithmetic is readable in the assertions.
  const measure = (candidate: string) => candidate.length * 10;

  it("leaves text that fits exactly as it is", () => {
    expect(truncateToWidth("dinner club", 110, measure)).toBe("dinner club");
  });

  it("keeps the beginning and puts the ellipsis at the end", () => {
    // 11 characters fit in 110px including the ellipsis: 10 characters plus "…".
    const cut = truncateToWidth("[UI TEST] header desc bidi", 110, measure);
    expect(cut).toBe("[UI TEST] …");
    expect(cut.startsWith("[UI")).toBe(true);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("never returns more than the width allows", () => {
    for (const width of [10, 20, 37, 55, 90, 140, 260]) {
      const cut = truncateToWidth("a name long enough to need cutting somewhere", width, measure);
      expect(measure(cut)).toBeLessThanOrEqual(width);
    }
  });

  it("returns nothing when even the ellipsis does not fit", () => {
    expect(truncateToWidth("anything", 5, measure)).toBe("");
    expect(truncateToWidth("anything", 0, measure)).toBe("");
  });

  it("cuts the rendered heading once there is something to measure with", () => {
    // Give jsdom the two things it lacks, so the component's own wiring runs: a canvas that charges
    // 10px per character, a ResizeObserver that fires once, and a non-zero clientWidth.
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 130 });
    const getContext = HTMLCanvasElement.prototype.getContext;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (HTMLCanvasElement.prototype as any).getContext = () => ({
      font: "",
      measureText: (text: string) => ({ width: text.length * 10 }),
    });
    const observed: Array<() => void> = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).ResizeObserver = class {
      constructor(callback: () => void) {
        observed.push(callback);
      }
      observe() {}
      disconnect() {}
    };

    try {
      const { container } = render(<GroupPage />);
      const heading = container.querySelector("header h1");
      // 13 characters including the ellipsis fit in 130px, so the head of the name survives and the
      // cut is marked at its end - the defect was the opposite way round.
      expect(heading?.querySelector("bdi")?.textContent).toBe("[E2E] UI ch…");
      expect(observed.length).toBe(1);
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      delete (globalThis as any).ResizeObserver;
    }
  });

  it("falls back to the full name when there is nothing to measure with", () => {
    // jsdom has no canvas context and no ResizeObserver, which is the path a test renders through.
    const { container } = render(<GroupPage />);
    const heading = container.querySelector("header h1");
    expect(heading?.querySelector("bdi")?.textContent).toBe(NAME);
  });
});

// #587 review: the cut is computed from canvas metrics at render time, so a webfont arriving after
// that leaves it measured against the fallback - too long, and the heading's own `truncate` then
// clips it with the browser's ellipsis at the block's inline end, which is the wrong-end marker this
// whole change removes. A font swap does not necessarily change the box, so the ResizeObserver cannot
// see it; the component re-fits when `document.fonts.ready` resolves and on `loadingdone`.
describe("#587 the cut is recomputed when the font arrives", () => {
  const withStubs = async (
    perCharacter: () => number,
    fonts: { ready: Promise<void>; addEventListener?: () => void; removeEventListener?: () => void },
    run: () => Promise<void> | void
  ) => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 200 });
    const getContext = HTMLCanvasElement.prototype.getContext;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (HTMLCanvasElement.prototype as any).getContext = () => ({
      font: "",
      measureText: (text: string) => ({ width: text.length * perCharacter() }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const previousObserver = (globalThis as any).ResizeObserver;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const previousFonts = (document as any).fonts;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (document as any).fonts = fonts;

    try {
      await run();
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).ResizeObserver = previousObserver;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (document as any).fonts = previousFonts;
    }
  };

  it("re-cuts once the real font is ready instead of keeping the fallback's measurement", async () => {
    // 14px per character while the fallback is in use, 10px once the real font loads.
    let perCharacter = 14;
    let resolveReady: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });

    await withStubs(
      () => perCharacter,
      { ready },
      async () => {
        const { container } = render(<GroupPage />);
        const heading = container.querySelector("header h1 bdi");
        // Fallback metrics, measured against the box minus the pixel of slack the fit keeps, so the
        // cut is short.
        expect(heading?.textContent).toBe("[E2E] UI chec…");

        perCharacter = 10;
        resolveReady();
        await act(async () => {
          await ready;
        });

        // Real metrics: the same width now fits more of the name, and the cut is recomputed rather
        // than left where the fallback put it.
        expect(heading?.textContent).toBe("[E2E] UI check 23 …");
      }
    );
  });

  it("does not touch the cut when the fonts API is absent", async () => {
    await withStubs(
      () => 14,
      undefined as never,
      () => {
        const { container } = render(<GroupPage />);
        expect(container.querySelector("header h1 bdi")?.textContent).toBe("[E2E] UI chec…");
      }
    );
  });
});

// #590: canvas `measureText` is not the layout's arithmetic, so its cut can be a few pixels wider than
// the box. On the deployed build that showed up at 1280 - h1 clientWidth 598 against scrollWidth 604 -
// where the heading's own overflow clipped the run again and the browser drew its own ellipsis at the
// block's inline end. This case stages exactly that: canvas reports a narrower width than the layout
// does, and the fit has to notice and shrink rather than trust it.
describe("#590 the cut fits the rendered box, not just the canvas measurement", () => {
  const NAME_LONG = "[UI TEST] Latin truncation sample with a name long enough to cut";

  const withLayout = async (run: () => Promise<void> | void) => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 598 });
    // A "layout" that charges 10px per character, while canvas below charges 9: the canvas answer is
    // therefore about 10% wider than the box once it is rendered.
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get() {
        const bdi = (this as HTMLElement).querySelector?.("bdi");
        return (bdi?.textContent?.length ?? 0) * 10;
      },
    });
    const getContext = HTMLCanvasElement.prototype.getContext;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (HTMLCanvasElement.prototype as any).getContext = () => ({
      font: "",
      measureText: (text: string) => ({ width: text.length * 9 }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const previousObserver = (globalThis as any).ResizeObserver;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    try {
      await run();
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
      if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollWidth", scroll);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).ResizeObserver = previousObserver;
    }
  };

  it("shrinks the cut until it fits the box, with one ellipsis at its end", async () => {
    await withLayout(() => {
      h.name = NAME_LONG;
      const { container } = render(<GroupPage />);
      const cut = container.querySelector("header h1 bdi")?.textContent ?? "";

      // The canvas answer would have been ~66 characters; the box holds 59.
      expect(cut.length * 10).toBeLessThanOrEqual(597);
      expect(cut.endsWith("…")).toBe(true);
      expect(cut.match(/…/g)?.length).toBe(1);
      // And it is still a prefix of the name, so the start survives.
      expect(NAME_LONG.startsWith(cut.slice(0, -1))).toBe(true);
    });
  });
});

// #593: `dir="auto"` on the description paragraph could not see through its own `<bdi>` - a bdi
// carries its own auto directionality - so it fell back to LTR and every native Arabic description
// rendered left-aligned on the Arabic page. The direction is now computed from the first strong
// character. jsdom has no bidi engine, so what these assert is the attribute the layout is given; the
// right-edge geometry is measured in a browser.
describe("#593 the description takes its direction from its own text", () => {
  const ARABIC = "ملاحظات التخطيط الربعي لرحلة الفريق: يُتابع السفر والإقامة والوجبات المشتركة هنا.";

  afterEach(() => {
    h.description = undefined;
  });

  it("sets rtl for a native Arabic description", () => {
    h.description = ARABIC;
    const { container } = render(<GroupPage />);

    const paragraph = container.querySelectorAll("header p")[1];
    expect(paragraph?.getAttribute("dir")).toBe("rtl");
    // Never `auto`: that is the value that fell back to LTR and put the text on the left.
    expect(paragraph?.getAttribute("dir")).not.toBe("auto");
  });

  it("sets ltr for a Latin description", () => {
    h.description = "[E2E] dinner club 23 Dec";
    const { container } = render(<GroupPage />);

    expect(container.querySelectorAll("header p")[1]?.getAttribute("dir")).toBe("ltr");
  });

  it("leaves a description with no strong character to inherit the page", () => {
    h.description = "2026 · 12 · 25";
    const { container } = render(<GroupPage />);

    expect(container.querySelectorAll("header p")[1]?.getAttribute("dir")).toBeNull();
  });

  it("reads the first strong character, not the first character", () => {
    h.description = "123 — " + ARABIC;
    const { container } = render(<GroupPage />);

    expect(container.querySelectorAll("header p")[1]?.getAttribute("dir")).toBe("rtl");
  });
});

describe("#593 firstStrongDirection", () => {
  it.each([
    ["ملاحظات", "rtl"],
    ["dinner club", "ltr"],
    ["[Q1] offsite", "ltr"],
    ["123 456", null],
    ["", null],
    ["— · —", null],
  ])("%j resolves to %j", (text, expected) => {
    expect(firstStrongDirection(text)).toBe(expected);
  });

  it("takes the first strong character even when neutrals lead", () => {
    expect(firstStrongDirection("[E2E] عشاء")).toBe("ltr");
    expect(firstStrongDirection("«عشاء» dinner")).toBe("rtl");
  });
});

// #589: the font re-fit adds three paths and only the `fonts.ready` one was guarded. These cover the
// other two, each proven by removing the mechanism it guards.
describe("#589 the late-font and unmount paths of the re-fit", () => {
  const install = (fonts: { ready: Promise<void>; listeners?: Record<string, () => void> }) => {
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 200 });
    const getContext = HTMLCanvasElement.prototype.getContext;
    const state = { perCharacter: 14, measureCalls: 0 };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (HTMLCanvasElement.prototype as any).getContext = () => ({
      font: "",
      measureText: (text: string) => {
        state.measureCalls += 1;
        return { width: text.length * state.perCharacter };
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const previousObserver = (globalThis as any).ResizeObserver;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const previousFonts = (document as any).fonts;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (document as any).fonts = {
      ready: fonts.ready,
      addEventListener: (type: string, handler: () => void) => {
        if (fonts.listeners) fonts.listeners[type] = handler;
      },
      removeEventListener: () => {},
    };
    const restore = () => {
      HTMLCanvasElement.prototype.getContext = getContext;
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).ResizeObserver = previousObserver;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (document as any).fonts = previousFonts;
    };
    return { state, restore };
  };

  it("re-cuts when loadingdone fires, not only when fonts.ready resolves", async () => {
    const listeners: Record<string, () => void> = {};
    const { state, restore } = install({ ready: new Promise<void>(() => {}), listeners });
    try {
      const { container } = render(<GroupPage />);
      const heading = container.querySelector("header h1 bdi");
      expect(heading?.textContent).toBe("[E2E] UI chec…");

      // The real font arrives and only `loadingdone` says so: a component that listens to `ready`
      // alone keeps the fallback's cut.
      state.perCharacter = 10;
      await act(async () => {
        listeners.loadingdone?.();
      });

      expect(heading?.textContent).toBe("[E2E] UI check 23 …");
    } finally {
      restore();
    }
  });

  it("does not measure again after unmount", async () => {
    const listeners: Record<string, () => void> = {};
    const { state, restore } = install({ ready: new Promise<void>(() => {}), listeners });
    try {
      const view = render(<GroupPage />);
      view.unmount();
      const afterUnmount = state.measureCalls;

      await act(async () => {
        listeners.loadingdone?.();
      });

      // Nothing re-fitted into a dead tree, and nothing threw.
      expect(state.measureCalls).toBe(afterUnmount);
    } finally {
      restore();
    }
  });
});

// #590 review: the predicate used to compare `scrollWidth` - which includes the padding box and is
// never less than `clientWidth` - against a content-box budget, so it was false whenever there was
// any content and every heading shrank to a single ellipsis. The suite missed it because the stub
// reported `scrollWidth` as content-only, a value no browser produces. These cases use browser-true
// values: `scrollWidth` is `max(clientWidth, content + padding)`.
describe("#590 review the overflow test agrees with the box it measures", () => {
  const NAME_LONG = "[UI TEST] Latin truncation sample with a name long enough to cut";

  /**
   * `clientWidth` 598. Canvas charges `canvasPerChar`; the layout charges `layoutPerChar` on the
   * content plus the padding, which is what a browser reports as `scrollWidth`.
   */
  const install = (options: { canvasPerChar: number; layoutPerChar: number; padding: number; clientWidth?: number }) => {
    const clientWidth = options.clientWidth ?? 598;
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: clientWidth });
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get() {
        const bdi = (this as HTMLElement).querySelector?.("bdi");
        const content = (bdi?.textContent?.length ?? 0) * options.layoutPerChar + options.padding * 2;
        return Math.max(clientWidth, content);
      },
    });
    const getContext = HTMLCanvasElement.prototype.getContext;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (HTMLCanvasElement.prototype as any).getContext = () => ({
      font: "",
      measureText: (text: string) => ({ width: text.length * options.canvasPerChar }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const previousObserver = (globalThis as any).ResizeObserver;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    const previousStyle = window.getComputedStyle;
    window.getComputedStyle = ((element: Element) => {
      const real = previousStyle(element);
      return new Proxy(real, {
        get(target, property: string) {
          if (property === "paddingLeft" || property === "paddingRight") return `${options.padding}px`;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const value = (target as any)[property];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }) as typeof window.getComputedStyle;

    return () => {
      HTMLCanvasElement.prototype.getContext = getContext;
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
      if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollWidth", scroll);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).ResizeObserver = previousObserver;
      window.getComputedStyle = previousStyle;
    };
  };

  const cutFor = (options: { canvasPerChar: number; layoutPerChar: number; padding: number }) => {
    const restore = install(options);
    try {
      h.name = NAME_LONG;
      const { container } = render(<GroupPage />);
      return container.querySelector("header h1 bdi")?.textContent ?? "";
    } finally {
      restore();
    }
  };

  it("keeps the whole cut when the content fits with no padding", () => {
    // 40 characters at 10px = 400px of content in a 598px box: fits, so nothing is shrunk.
    const cut = cutFor({ canvasPerChar: 9, layoutPerChar: 10, padding: 0 });
    expect(cut.length * 10).toBeLessThanOrEqual(598);
    expect(cut.length).toBeGreaterThan(40);
  });

  it("shrinks when the content overflows with no padding", () => {
    const cut = cutFor({ canvasPerChar: 9, layoutPerChar: 10, padding: 0 });
    const width = (cut.length - 1) * 10;
    expect(width).toBeLessThanOrEqual(598);
    // The broken predicate shrank to a single ellipsis on every heading, which also "fits": the cut
    // has to be close to the box, not merely inside it.
    expect(cut.length).toBeGreaterThan(40);
  });

  it("keeps the whole cut when it fits inside the padding box", () => {
    const cut = cutFor({ canvasPerChar: 9, layoutPerChar: 10, padding: 10 });
    // 20px of padding, so the content may be at most 578: the cut has to respect the padding.
    expect((cut.length - 1) * 10 + 20).toBeLessThanOrEqual(598);
    expect(cut.length).toBeGreaterThan(40);
  });

  it("shrinks when the content overflows a padded box", () => {
    const cut = cutFor({ canvasPerChar: 9, layoutPerChar: 10, padding: 10 });
    expect((cut.length - 1) * 10 + 20).toBeLessThanOrEqual(598);
    expect(cut.length).toBeGreaterThan(40);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut.match(/…/g)?.length).toBe(1);
  });
});

// #596: the canvas budget used to subtract the padding, which is a second box in the same function -
// the thing that produced the #590 review defect. The loop is the arbiter now, and this is the
// configuration where the difference shows: a canvas that reports text WIDER than the layout does.
// A pessimistic search under-offers, and the loop can only shrink, so the padding subtraction cost
// characters that would have fitted. Removing it lengthens the cut and the loop still lands inside
// the box.
describe("#596 one box: a pessimistic canvas no longer costs characters", () => {
  const NAME_LONG = "[UI TEST] Latin truncation sample with a name long enough to cut";

  const cutWith = (padding: number) => {
    const clientWidth = 598;
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: clientWidth });
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get() {
        const bdi = (this as HTMLElement).querySelector?.("bdi");
        // Browser-true: the padding box, never less than clientWidth.
        return Math.max(clientWidth, (bdi?.textContent?.length ?? 0) * 10 + padding * 2);
      },
    });
    const getContext = HTMLCanvasElement.prototype.getContext;
    // Canvas charges 12 where the layout charges 10: the search thinks the text is wider than it is.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (HTMLCanvasElement.prototype as any).getContext = () => ({
      font: "",
      measureText: (text: string) => ({ width: text.length * 12 }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const previousObserver = (globalThis as any).ResizeObserver;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    const previousStyle = window.getComputedStyle;
    window.getComputedStyle = ((element: Element) => {
      const real = previousStyle(element);
      return new Proxy(real, {
        get(target, property: string) {
          if (property === "paddingLeft" || property === "paddingRight") return `${padding}px`;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const value = (target as any)[property];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }) as typeof window.getComputedStyle;
    try {
      h.name = NAME_LONG;
      const { container } = render(<GroupPage />);
      return container.querySelector("header h1 bdi")?.textContent ?? "";
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
      if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollWidth", scroll);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).ResizeObserver = previousObserver;
      window.getComputedStyle = previousStyle;
    }
  };

  it("offers the whole box to a pessimistic search, and the loop keeps it inside", () => {
    const cut = cutWith(20);
    // 597px of budget at 12px per character fits 49 characters including the ellipsis; subtracting
    // 40px of padding first would have offered only 46.
    expect(cut.length).toBe(49);
    // And the loop's own check still holds: content plus padding fits the box.
    expect((cut.length - 1) * 10 + 40).toBeLessThanOrEqual(598);
  });
});

// #601: the three header buttons render an icon plus a `<span className="hidden sm:inline">` label, so
// below 640px the label is not rendered at all and the only thing left is a `title`. That is not an
// accessible name on touch and not the name every assistive technology exposes, so each button now
// carries one explicitly. jsdom applies no breakpoints, so this asserts the name exists rather than
// that it is the only thing left at 390 - the width was measured on the deployed page.
describe("#601 every header button has a name of its own", () => {
  it("names the share, settings and export buttons", () => {
    const { container } = render(<GroupPage />);

    const buttons = Array.from(container.querySelectorAll("header button"));
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const button of buttons) {
      const name = button.getAttribute("aria-label");
      expect(name, `button with title "${button.getAttribute("title")}" has no aria-label`).toBeTruthy();
    }
  });

  // #605: this case used to assert `getAttribute("aria-label")?.trim()` was not `""`, which an absent
  // attribute satisfies (`undefined !== ""`), so it could not tell a missing name from a blank one and
  // the case above was the only one that bit. It now asserts presence and then non-blankness, so it
  // fails on the thing its name claims.
  it("never leaves a header button's name absent or blank", () => {
    const { container } = render(<GroupPage />);

    for (const button of Array.from(container.querySelectorAll("header button"))) {
      const title = button.getAttribute("title");
      const name = button.getAttribute("aria-label");
      expect(name, `button with title "${title}" carries no aria-label at all`).toBeTruthy();
      expect(name?.trim(), `button with title "${title}" carries a blank aria-label`).not.toBe("");
    }
  });
});
