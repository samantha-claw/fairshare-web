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
  // #597: the direction the component lays the run out in comes from the locale, so a case has to be
  // able to render the same header in either one. Defaults to Arabic, which is what every other case
  // here was written against.
  useLocale: () => h.locale ?? "ar",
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
const h = vi.hoisted(() => ({ description: undefined as string | null | undefined, name: undefined as string | undefined, locale: undefined as string | undefined }));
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
    // #615: the overview lists rows recorded in another currency beside the group's total.
    totalGroupExpensesByCurrency: [],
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
import {
  MEASURER_ATTRIBUTE,
  truncateToWidth,
} from "@/app/[locale]/dashboard/groups/[id]/_components/truncated-run";
import { firstStrongDirection, hasStrongLtr, hasStrongRtl } from "@/lib/text-direction";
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
  h.locale = undefined;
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
    render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...modalProps} />);

    const field = screen.getByLabelText(`typeToConfirm:${FSI}${NAME}${PDI}`) as HTMLInputElement;
    // The whole rendered label: the instruction, and the name wrapped once, bracket inside.
    expect(field.labels?.[0].textContent).toBe(`typeToConfirm:${FSI}${NAME}${PDI}`);
    expect(field.labels?.length).toBe(1);
  });

  // #537: the two name sites this modal renders outside the confirm sentence. Both are the same
  // defect as the header, in the same file, and both are asserted on what renders.
  it("renders the Group Info name inside a bdi", () => {
    render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...modalProps} />);

    const label = screen.getByText("groupNameLabel");
    const value = label.nextElementSibling;
    expect(value?.querySelector("bdi")?.textContent).toBe(NAME);
    // The paragraph keeps the page's direction; only the run inside it is isolated.
    expect(value?.getAttribute("dir")).toBeNull();
  });

  it("isolates the name in the delete-confirm placeholder", () => {
    render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...modalProps} />);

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

// The fit measures a hidden `<bdi>` of its own rather than canvas or `scrollWidth`. This is that
// element's layout as a browser reports it: the width of its own text, with no floor and no padding.
// `perChar` is a linear model of the font - enough to pin the search's arithmetic, not real glyph
// metrics, which are measured on the deployed page rather than here.
const installMeasureLayout = (options: {
  clientWidth?: number;
  perChar: () => number;
  padding?: number;
}) => {
  const clientWidth = options.clientWidth ?? 598;
  const padding = options.padding ?? 0;
  const clientWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: clientWidth });

  // Both layout reads are counted, the measurer's rect and the old instrument's scrollWidth, so the
  // cost of one fit is comparable between the two.
  const state = { rectReads: 0, scrollReads: 0 };
  const scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get(this: HTMLElement) {
      state.scrollReads += 1;
      return scrollDescriptor?.get ? scrollDescriptor.get.call(this) : clientWidth;
    },
  });

  const realRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.hasAttribute(MEASURER_ATTRIBUTE)) {
      state.rectReads += 1;
      const width = (this.textContent?.length ?? 0) * options.perChar();
      return {
        width,
        height: 20,
        top: 0,
        left: 0,
        right: width,
        bottom: 20,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    }
    return realRect.call(this);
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

  const fits: Array<() => void> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const previousObserver = (globalThis as any).ResizeObserver;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).ResizeObserver = class {
    constructor(callback: () => void) {
      fits.push(callback);
    }
    observe() {}
    disconnect() {}
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const previousFonts = (document as any).fonts;

  return {
    state,
    fits,
    setFonts(fonts: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (document as any).fonts = fonts;
    },
    measurers: () => document.querySelectorAll(`[${MEASURER_ATTRIBUTE}]`).length,
    restore() {
      if (clientWidthDescriptor) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidthDescriptor);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      else delete (HTMLElement.prototype as any).clientWidth;
      if (scrollDescriptor) Object.defineProperty(HTMLElement.prototype, "scrollWidth", scrollDescriptor);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      else delete (HTMLElement.prototype as any).scrollWidth;
      HTMLElement.prototype.getBoundingClientRect = realRect;
      window.getComputedStyle = previousStyle;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (globalThis as any).ResizeObserver = previousObserver;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (document as any).fonts = previousFonts;
    },
  };
};

// #587: the heading's own truncation used to cut a Latin name from its start, because
// `text-overflow: ellipsis` marks the cut at the block's inline end. The placement stays RTL and the
// cut is made in script instead, against the run's direction. jsdom has no layout, so what is tested
// here is the pure cut, the wiring against a measuring element, and the fallback; the rendered
// geometry is measured on the deployed page.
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

  it("cuts the rendered heading against the content box", () => {
    const layout = installMeasureLayout({ clientWidth: 130, perChar: () => 10 });
    try {
      const { container } = render(<GroupPage />);
      const heading = container.querySelector("header h1 bdi");
      // 130px at 10px per character is 13 characters: twelve of the name plus the ellipsis, so the
      // head of the name survives and the cut is marked at its end - the defect was the opposite way.
      expect(heading?.textContent).toBe("[E2E] UI che…");
      expect(layout.fits.length).toBe(1);
      // The measurement happened in the measurer, which is not in the heading.
      expect(layout.measurers()).toBe(1);
    } finally {
      layout.restore();
    }
  });

  it("falls back to the full name when there is nothing to measure with", () => {
    // jsdom has no layout: a zero content box means there is nothing to fit against, so the name is
    // shown whole rather than cut against a box that does not exist.
    const { container } = render(<GroupPage />);
    const heading = container.querySelector("header h1");
    expect(heading?.querySelector("bdi")?.textContent).toBe(NAME);
  });
});

// #587 review: the cut is computed from the font in use at the time, so a webfont arriving after that
// leaves it measured against the fallback - too long, and the heading's own `truncate` then clips it
// with the browser's ellipsis at the block's inline end, which is the wrong-end marker this whole
// change removes. A font swap does not necessarily change the box, so the ResizeObserver cannot see
// it; the component re-fits when `document.fonts.ready` resolves and on `loadingdone`.
describe("#587 the cut is recomputed when the font arrives", () => {
  const withLayout = async (
    perCharacter: () => number,
    fonts: { ready: Promise<void>; addEventListener?: () => void; removeEventListener?: () => void } | undefined,
    run: () => Promise<void> | void
  ) => {
    const layout = installMeasureLayout({ clientWidth: 200, perChar: perCharacter });
    layout.setFonts(fonts);
    try {
      await run();
    } finally {
      layout.restore();
    }
  };

  it("re-cuts once the real font is ready instead of keeping the fallback's measurement", async () => {
    // 14px per character while the fallback is in use, 10px once the real font loads.
    let perCharacter = 14;
    let resolveReady: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });

    await withLayout(
      () => perCharacter,
      { ready },
      async () => {
        const { container } = render(<GroupPage />);
        const heading = container.querySelector("header h1 bdi");
        // Fallback metrics in a 200px box: thirteen characters of the name plus the ellipsis.
        expect(heading?.textContent).toBe("[E2E] UI chec…");

        perCharacter = 10;
        resolveReady();
        await act(async () => {
          await ready;
        });

        // Real metrics: the same box now holds nineteen characters of the name instead of thirteen, so
        // the cut is recomputed rather than left where the fallback put it.
        expect(heading?.textContent).toBe("[E2E] UI check 23 D…");
      }
    );
  });

  it("does not touch the cut when the fonts API is absent", async () => {
    await withLayout(
      () => 14,
      undefined,
      () => {
        const { container } = render(<GroupPage />);
        expect(container.querySelector("header h1 bdi")?.textContent).toBe("[E2E] UI chec…");
      }
    );
  });
});

// #590: the deployed defect was a cut a few pixels wider than the box, because canvas `measureText`
// approximates the layout's arithmetic instead of sharing it. The fit no longer approximates: it
// measures an element laid out with the heading's own font, so the width it searches against is the
// width the run will have. This case pins the outcome the defect broke - one ellipsis, at the run's
// end, inside the box.
describe("#590 the cut fits the rendered box", () => {
  const NAME_LONG = "[UI TEST] Latin truncation sample with a name long enough to cut";

  it("keeps the cut inside the box with one ellipsis at its end", () => {
    const layout = installMeasureLayout({ clientWidth: 598, perChar: () => 10 });
    try {
      h.name = NAME_LONG;
      const { container } = render(<GroupPage />);
      const cut = container.querySelector("header h1 bdi")?.textContent ?? "";

      expect(cut.length * 10).toBeLessThanOrEqual(598);
      expect(cut.endsWith("…")).toBe(true);
      expect(cut.match(/…/g)?.length).toBe(1);
      // Still a prefix of the name, so the start survives.
      expect(NAME_LONG.startsWith(cut.slice(0, -1))).toBe(true);
      // Close to the box rather than merely inside it: a fit that collapses to one ellipsis also fits.
      expect(cut.length).toBeGreaterThan(40);
    } finally {
      layout.restore();
    }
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

describe("#659 hasStrongRtl", () => {
  it.each([
    ["ملاحظات", true],
    ["[E2E] UI check عربي", true],
    ["عشاء dinner", true],
    ["dinner club", false],
    ["[E2E] UI check 23 Dec", false],
    ["123 456", false],
    ["", false],
  ])("%j is %j", (text, expected) => {
    expect(hasStrongRtl(text)).toBe(expected);
  });

  it("differs from firstStrongDirection exactly where the mixed case lives", () => {
    // The one string that made #597 visible: first strong is Latin, and it still contains Arabic.
    expect(firstStrongDirection("[E2E] UI check عربي")).toBe("ltr");
    expect(hasStrongRtl("[E2E] UI check عربي")).toBe(true);
  });
});

// The second half of the mixed test. Its own cases, including the ones where the two detectors
// disagree, because "both" is the condition and a detector that answered true too often would put a
// single-script run on the block's direction - the case that was never broken.
describe("#659 hasStrongLtr", () => {
  it.each([
    ["dinner club", true],
    ["[E2E] UI check عربي", true],
    ["عشاء dinner", true],
    ["ملاحظات", false],
    ["مجموعة العائلة", false],
    ["123 456", false],
    ["", false],
  ])("%j is %j", (text, expected) => {
    expect(hasStrongLtr(text)).toBe(expected);
  });

  it("is true only for the mixed strings, which is what narrows the rule", () => {
    for (const text of ["[E2E] UI check عربي", "عشاء dinner"]) {
      expect(hasStrongRtl(text) && hasStrongLtr(text), text).toBe(true);
    }
    for (const text of ["[E2E] UI check 23 Dec", "مجموعة العائلة", "123 456"]) {
      expect(hasStrongRtl(text) && hasStrongLtr(text), text).toBe(false);
    }
  });
});

// #589: the font re-fit adds three paths and only the `fonts.ready` one was guarded. These cover the
// `loadingdone` path and the unmount path, both through the measuring element the fit now uses.
describe("#589 the late-font and unmount paths of the re-fit", () => {
  const install = (fonts: { ready: Promise<void>; listeners?: Record<string, () => void> }) => {
    const state = { perCharacter: 14 };
    const layout = installMeasureLayout({ clientWidth: 200, perChar: () => state.perCharacter });
    layout.setFonts({
      ready: fonts.ready,
      addEventListener: (type: string, handler: () => void) => {
        if (fonts.listeners) fonts.listeners[type] = handler;
      },
      removeEventListener: () => {},
    });
    return { state, layout };
  };

  it("re-cuts when loadingdone fires, not only when fonts.ready resolves", async () => {
    const listeners: Record<string, () => void> = {};
    const { state, layout } = install({ ready: new Promise<void>(() => {}), listeners });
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

      expect(heading?.textContent).toBe("[E2E] UI check 23 D…");
    } finally {
      layout.restore();
    }
  });

  it("does not measure again after unmount", async () => {
    const listeners: Record<string, () => void> = {};
    const { layout } = install({ ready: new Promise<void>(() => {}), listeners });
    try {
      const view = render(<GroupPage />);
      view.unmount();
      const afterUnmount = layout.state.rectReads;

      await act(async () => {
        listeners.loadingdone?.();
      });

      // Nothing re-fitted into a dead tree, and the measurer left with it rather than staying in the
      // body.
      expect(layout.state.rectReads).toBe(afterUnmount);
      expect(layout.measurers()).toBe(0);
    } finally {
      layout.restore();
    }
  });
});

// #599: the fit limit is the content box. The old predicate asked `scrollWidth <= clientWidth`, which
// is the padding box and is never less than `clientWidth`, so it could not express "the run fits the
// content box" at all; with padding, a run could take the inset.
describe("#599 the fit limit is the content box", () => {
  const NAME_LONG = "[UI TEST] Latin truncation sample with a name long enough to cut";

  const cutWith = (padding: number) => {
    const layout = installMeasureLayout({ clientWidth: 598, perChar: () => 10, padding });
    try {
      h.name = NAME_LONG;
      const { container } = render(<GroupPage />);
      return container.querySelector("header h1 bdi")?.textContent ?? "";
    } finally {
      layout.restore();
    }
  };

  it("stops the run at the content box rather than the padding box", () => {
    const unpadded = cutWith(0);
    const padded = cutWith(40);

    // 40px of padding each side leaves 518px of content in a 598px box, and the run has to fit it.
    expect((padded.length - 1) * 10).toBeLessThanOrEqual(518);
    expect(padded.endsWith("…")).toBe(true);
    expect(padded.length).toBeGreaterThan(40);
    // The inset costs characters rather than being used by the run.
    expect(padded.length).toBeLessThan(unpadded.length);
  });
});

// #595: the fit used to verify by writing candidate strings into the rendered `<bdi>` and reading
// `scrollWidth` after each one - a write into React-owned DOM and a layout per character. It now
// measures a hidden element of its own, and the search over the string is binary.
describe("#595 the fit measures outside React and costs a logarithmic number of layouts", () => {
  const NAME_LONG = "[UI TEST] Latin truncation sample with a name long enough to cut";

  it("reads the layout a logarithmic number of times, not once per character", () => {
    const layout = installMeasureLayout({ clientWidth: 598, perChar: () => 10 });
    try {
      h.name = NAME_LONG;
      render(<GroupPage />);

      const reads = layout.state.rectReads + layout.state.scrollReads;
      // log2(63) is six steps, plus the two ends of the search measured before the loop starts. The
      // per-character loop this replaces read the layout once per character, so it could not be
      // under this bound.
      expect(reads).toBeGreaterThan(0);
      expect(reads).toBeLessThanOrEqual(10);
    } finally {
      layout.restore();
    }
  });

  it("does not write into the rendered bdi when a re-fit produces the same cut", async () => {
    const layout = installMeasureLayout({ clientWidth: 598, perChar: () => 10 });
    try {
      h.name = NAME_LONG;
      const { container } = render(<GroupPage />);
      const bdi = container.querySelector("header h1 bdi") as HTMLElement;
      const cut = bdi.textContent;

      const mutations: MutationRecord[] = [];
      const observer = new MutationObserver((records) => mutations.push(...records));
      observer.observe(bdi, { characterData: true, childList: true, subtree: true });

      // The same box, so the same cut. An instrument that verifies by writing into this node leaves it
      // changed even though React has nothing to render.
      await act(async () => {
        layout.fits[0]?.();
      });
      await Promise.resolve();
      observer.disconnect();

      expect(bdi.textContent).toBe(cut);
      expect(mutations.length).toBe(0);
    } finally {
      layout.restore();
    }
  });
});

// #611: the heading is `whitespace-nowrap`, which collapses a run of spaces to one. The measurer laid
// out with `white-space: pre`, which keeps every space, so it reported a wider run than the page would
// render and a name with a doubled space was cut early - 4.44px per extra space at 16px Arial,
// measured in Chromium. jsdom has no layout, so what this pins is the property the measurer is given;
// the pixels are measured in a browser.
describe("#611 the measurer collapses spaces the way the heading does", () => {
  it("lays the measurer out with nowrap, not pre", () => {
    const layout = installMeasureLayout({ clientWidth: 598, perChar: () => 10 });
    try {
      render(<GroupPage />);
      const measurer = document.querySelector(`[${MEASURER_ATTRIBUTE}]`) as HTMLElement | null;

      expect(measurer?.style.whiteSpace).toBe("nowrap");
    } finally {
      layout.restore();
    }
  });
});

// #612: the measurer used to sit at `left: -9999px`. Off to the left is outside the document's
// scrollable area in an LTR page, but in an RTL one it adds that distance to
// `documentElement.scrollWidth`: the deployed measurement found the Arabic page 11279 wide against a
// 1280 viewport, with four measurers on it, and 1280 again once they were removed. jsdom has no
// layout, so what this pins is the position the measurer is given; the scrollable area itself is
// measured in a browser.
describe("#612 the measurer does not add to the document's scrollable area", () => {
  it("positions the measurer fixed at the origin", () => {
    const layout = installMeasureLayout({ clientWidth: 598, perChar: () => 10 });
    try {
      render(<GroupPage />);
      const measurer = document.querySelector(`[${MEASURER_ATTRIBUTE}]`) as HTMLElement | null;

      expect(measurer).toBeTruthy();
      expect(measurer?.style.position).toBe("fixed");
      expect(measurer?.style.left).toBe("0px");
      expect(measurer?.style.top).toBe("0px");
      expect(measurer?.style.visibility).toBe("hidden");
    } finally {
      layout.restore();
    }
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

// #659: the run's direction is conditional, and only for a mixed run (LEAD seq 1979). A name holding
// both a strong RTL and a strong LTR character takes the block's direction, so the cut lands at the end
// the reader of that locale finishes at. Every other name keeps `dir="auto"`, which is already right
// for a string in one script: its own first strong character matches its content, so the run's cut and
// the block's read order agree without anyone deciding for them.
//
// Neither absolute rule works, and both failures are on the record: always-auto put a mixed name's cut
// at the Arabic reader's entry point (#597); always-block put the same name's cut at the English
// reader's entry point, and moved both pure cases for no reason. jsdom lays nothing out, so what these
// hold is the attribute the layout follows; the positions each one produces are measured in a browser
// and recorded in the PR.
describe("#659 the run's direction is conditional on the text", () => {
  const heading = (container: HTMLElement) => container.querySelector("header h1");
  const dirOf = (container: HTMLElement) =>
    heading(container)?.querySelector("bdi")?.getAttribute("dir");

  const NAMES: Array<[string, string, "ar" | "en", string]> = [
    // One script, so `auto` in both locales: the run's own first strong character is the answer, and
    // it is the same answer the block would have given.
    ["pure Latin", "[E2E] UI check 23 Dec", "en", "auto"],
    ["pure Latin", "[E2E] UI check 23 Dec", "ar", "auto"],
    ["pure Arabic", "مجموعة العائلة", "ar", "auto"],
    ["pure Arabic", "مجموعة العائلة", "en", "auto"],
    // Both scripts: the block decides, so the cut lands at the end that locale reads towards.
    ["mixed Latin then Arabic", "[E2E] UI check عربي", "ar", "rtl"],
    ["mixed Latin then Arabic", "[E2E] UI check عربي", "en", "ltr"],
  ];

  for (const [label, name, locale, expected] of NAMES) {
    it(`gives a ${label} name dir="${expected}" in the ${locale} UI`, () => {
      h.name = name;
      h.locale = locale;
      const { container } = render(<GroupPage />);
      expect(dirOf(container)).toBe(expected);
    });
  }

  // The case the rule does not cover, encoded rather than left to be discovered in review: a name with
  // no strong RTL character takes `auto`, so in the Arabic UI it resolves LTR and its cut lands at the
  // right edge - where an Arabic reader starts. The attribute is pinned here; the positions it produces
  // are in the PR's browser measurement. If LEAD changes the rule, this case changes with it.
  it("gives a long pure-Latin name in the Arabic UI dir=\"auto\", the case the rule leaves open", () => {
    h.name = "A very long group name written entirely in Latin letters";
    h.locale = "ar";
    const { container } = render(<GroupPage />);
    expect(dirOf(container)).toBe("auto");
  });

  it("does not put the direction on the heading itself", () => {
    h.locale = "ar";
    const { container } = render(<GroupPage />);
    // #475: a `dir` on the heading moves a Latin name to the edge of the layout. The fix belongs to
    // the run, and the heading keeps the paragraph's direction.
    expect(heading(container)?.getAttribute("dir")).toBeNull();
  });

  it("still isolates the run, which is what #475 bought", () => {
    h.locale = "ar";
    const { container } = render(<GroupPage />);
    const bdi = heading(container)?.querySelector("bdi");
    expect(bdi?.tagName.toLowerCase()).toBe("bdi");
    expect(bdi?.textContent).toBe(NAME);
  });
});
