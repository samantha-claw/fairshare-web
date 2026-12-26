// @vitest-environment jsdom
// #576's UI half. The database half (#628) shipped `public.update_group_description`, so the settings
// modal is the only thing left between the owner and their group's description.
//
// These cases are driven through the real settings modal rather than through the control directly,
// because the two facts that matter most are properties of the modal: the owner sees the control and
// a member does not. A test of a component rendered on its own cannot fail when the modal forgets to
// render it.
//
// The copy comes from the real English catalog, so a missing key fails here instead of shipping as a
// bare key on the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";

const GROUP_ID = "9b0f8a4e-1c2d-4e5f-8a90-1234567890ab";

const h = vi.hoisted(() => ({
    rpc: vi.fn(),
    /** The value the last `update_group_description` call carried, trimmed the way the function does. */
    lastSaved: "",
    /** #466's shape: an environment with no Supabase env vars, where constructing the client throws. */
    clientThrows: false,
}));

vi.mock("@/lib/supabase/client", () => ({
    createClient: () => {
        if (h.clientThrows) throw new Error("supabase env missing");
        return { rpc: h.rpc };
    },
}));
vi.mock("@/hooks/use-toast", () => ({
    useToast: () => ({ success: vi.fn(), error: vi.fn(), confirm: vi.fn() }),
}));
vi.mock("next-intl", async () => {
    const messages = (await import("../messages/en.json")).default as unknown as Record<
        string,
        Record<string, string>
    >;
    return {
        useLocale: () => "en",
        useTranslations: (namespace?: string) => {
            const table = namespace ? messages[namespace] : messages;
            return (key: string, values?: Record<string, unknown>) => {
                const raw = table?.[key];
                // A missing key is a bug in the catalog, not a rendering detail.
                if (typeof raw !== "string") throw new Error(`missing message ${namespace}.${key}`);
                return values
                    ? raw.replace(/\{(\w+)\}/g, (whole, name: string) =>
                          values[name] === undefined ? whole : String(values[name])
                      )
                    : raw;
            };
        },
    };
});

import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const GROUP = {
    id: GROUP_ID,
    name: "Trip",
    description: "Old text",
    owner_id: "me",
    created_at: "2026-12-01T00:00:00Z",
    currency: "USD",
};

/** The modal's required props, so each case only states the ones it is about. */
function renderModal({
    description = "Old text",
    isOwner = true,
    onDescriptionChanged,
}: {
    description?: string | null;
    isOwner?: boolean;
    onDescriptionChanged?: () => void;
} = {}) {
    return render(
        <SettingsModal archiving={false} onArchiveGroup={() => {}}
            isOpen
            onClose={() => {}}
            group={{ ...GROUP, description } as never}
            members={[]}
            isOwner={isOwner}
            canLeave={false}
            myNetBalance={0}
            deleteConfirmText=""
            onDeleteConfirmTextChange={() => {}}
            deletingGroup={false}
            leavingGroup={false}
            transferring={false}
            onTransferOwnership={async () => null}
            onDeleteGroup={() => {}}
            onLeaveGroup={() => {}}
            onDescriptionChanged={onDescriptionChanged}
        />
    );
}

/**
 * The page's shape: it owns the group row and hands the modal a refetch. The refetch here lands the
 * value the function kept - `btrim`ed, which is what the real re-read returns - so a control that
 * never asked the page to re-read would keep showing the raw text the user typed.
 */
function Harness({
    initial,
    onRefetch,
}: {
    initial: string;
    onRefetch?: () => void;
}) {
    const [description, setDescription] = useState(initial);
    return (
        <SettingsModal archiving={false} onArchiveGroup={() => {}}
            isOpen
            onClose={() => {}}
            group={{ ...GROUP, description } as never}
            members={[]}
            isOwner
            canLeave={false}
            myNetBalance={0}
            deleteConfirmText=""
            onDeleteConfirmTextChange={() => {}}
            deletingGroup={false}
            leavingGroup={false}
            transferring={false}
            onTransferOwnership={async () => null}
            onDeleteGroup={() => {}}
            onLeaveGroup={() => {}}
            onDescriptionChanged={() => {
                setDescription(h.lastSaved);
                onRefetch?.();
            }}
        />
    );
}

const field = () => screen.getByLabelText("Description") as HTMLTextAreaElement;
const saveButton = () => screen.getByRole("button", { name: "Save description" });

beforeEach(() => {
    h.lastSaved = "";
    h.clientThrows = false;
    h.rpc.mockReset();
    h.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
        // The currency control in the same modal asks its own question on mount.
        if (name === "group_currency_locked") return { data: false, error: null };
        if (name === "update_group_description") {
            h.lastSaved = String(args?._description ?? "").trim();
        }
        return { data: null, error: null };
    });
});

afterEach(cleanup);

describe("#576 the owner edits the description from the settings modal", () => {
    it("shows the owner the stored description, and a member nothing at all", () => {
        // The owner's half is the case that fails without this change: the modal shows the group's
        // name and currency and no control for the description. The member's half pins the gate that
        // #628 decided on - owner-only, not any member - so a later "just show it to everyone" edit
        // has to break a test.
        const owner = renderModal({ description: "Trip to Riyadh" });
        expect(field().value).toBe("Trip to Riyadh");
        owner.unmount();

        renderModal({ isOwner: false });
        expect(screen.queryByLabelText("Description")).toBeNull();
        expect(screen.queryByRole("button", { name: "Save description" })).toBeNull();
    });

    it("sends the parameter names the function declares, with their underscores", async () => {
        renderModal({ description: "Old text" });

        fireEvent.change(field(), { target: { value: "Dinner, fuel and the villa" } });
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(h.rpc).toHaveBeenCalledWith("update_group_description", {
                _group_id: GROUP_ID,
                _description: "Dinner, fuel and the villa",
            })
        );
    });

    it("sends an empty value when the owner clears the field", async () => {
        // Clearing is a normal save: the function normalises it to NULL and logs the removal. The
        // form must not refuse an empty value or invent a sentence about it.
        renderModal({ description: "Old text" });

        fireEvent.change(field(), { target: { value: "" } });
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(h.rpc).toHaveBeenCalledWith("update_group_description", {
                _group_id: GROUP_ID,
                _description: "",
            })
        );
        expect(await screen.findByText("Description saved.")).toBeTruthy();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("treats the function's void return as a successful save", async () => {
        // `update_group_description` returns void, and the client reports that as `data: null` with no
        // error. Reading the empty result as a failure is the mistake this case exists to catch: the
        // write landed and there is simply nothing to return.
        renderModal({ description: "Old text" });

        fireEvent.change(field(), { target: { value: "New text" } });
        fireEvent.click(saveButton());

        expect(await screen.findByText("Description saved.")).toBeTruthy();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("treats an unchanged description as a successful save, not a failure", async () => {
        // The no-op path: the value equals the stored one, so the function returns before writing and
        // writes no activity row. From the client that is indistinguishable from the success above -
        // `data: null`, no error - and it has to read as saved, because the description the owner
        // wanted is the one the group has.
        renderModal({ description: "Unchanged" });

        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(h.rpc).toHaveBeenCalledWith("update_group_description", {
                _group_id: GROUP_ID,
                _description: "Unchanged",
            })
        );
        expect(await screen.findByText("Description saved.")).toBeTruthy();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("surfaces the over-length refusal in its own sentence", async () => {
        // The function raises 23514 with 'Group description is too long.' and a DETAIL carrying the
        // limit. The form is not the enforcement point (#628), so this refusal is reachable, and it
        // has to read as the rule it broke rather than as a generic failure.
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") return { data: false, error: null };
            return {
                data: null,
                error: {
                    code: "23514",
                    message: "Group description is too long.",
                    details: "the limit is 500 characters, this description is 612",
                    hint: "Trim the description, or clear it by passing an empty value.",
                },
            };
        });

        // #633: the value is inside the client's bound, because an over-bound one never reaches the
        // function any more - Save is disabled and the sentence is already on screen. What this case
        // holds is the server's own refusal: when it arrives, it still reads as the rule it broke.
        renderModal({ description: "Old text" });
        fireEvent.change(field(), { target: { value: "x".repeat(500) } });
        fireEvent.click(saveButton());

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toBe("The description is too long. The limit is 500 characters.");
        expect(alert.textContent).not.toBe("The description could not be saved. Try again.");
        expect(screen.queryByText("Description saved.")).toBeNull();
    });

    it("states the over-length rule before Save, and does not offer to save past it (#633)", async () => {
        // The rendered pass on #633 found the state invisible until the button was pressed: the counter
        // stayed neutral, nothing said what was wrong, and Save was enabled. Now the sentence is on
        // screen while the reader is typing, the field says it is invalid, and Save is not offered.
        renderModal({ description: "Old text" });
        fireEvent.change(field(), { target: { value: "x".repeat(612) } });

        const sentence = await screen.findByText("The description is too long. The limit is 500 characters.");
        expect(sentence.id).toBe("group-description-edit-toolong");
        expect(field().getAttribute("aria-invalid")).toBe("true");
        expect(field().getAttribute("aria-describedby")).toContain("group-description-edit-toolong");
        expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
        // Nothing was sent: the point is that the reader learns before, not after.
        expect(h.rpc).not.toHaveBeenCalledWith("update_group_description", expect.anything());
    });

    it("does not read an unrelated 23514 as an over-length description", async () => {
        // 23514 is the generic CHECK-violation code on this database: the name-length constraint raises
        // the same one. Matching the code instead of the message would put "too long" beside a failure
        // that has nothing to do with the description.
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") return { data: false, error: null };
            return {
                data: null,
                error: {
                    code: "23514",
                    message:
                        'new row for relation "groups" violates check constraint "group_name_length"',
                    details: "Failing row contains (…).",
                },
            };
        });

        renderModal({ description: "Old text" });
        fireEvent.change(field(), { target: { value: "Fine, short text" } });
        fireEvent.click(saveButton());

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toBe("The description could not be saved. Try again.");
        expect(alert.textContent).not.toBe("The description is too long. The limit is 500 characters.");
    });

    it("keeps the owner-only refusal at its own strength", async () => {
        // The control is owner-gated, so this should be unreachable - which is exactly when a softened
        // sentence ships unnoticed. #628 decided owner-only; if the modal is stale about who the owner
        // is, the sentence says the rule rather than "try again".
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") return { data: false, error: null };
            return {
                data: null,
                error: { code: "42501", message: "Only the group owner can change its description" },
            };
        });

        renderModal({ description: "Old text" });
        fireEvent.change(field(), { target: { value: "New text" } });
        fireEvent.click(saveButton());

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toBe("Only the group owner can change the description.");
    });

    it("turns a client that throws into a sentence rather than an unhandled rejection", async () => {
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") return { data: false, error: null };
            throw new Error("client unavailable");
        });

        renderModal({ description: "Old text" });
        fireEvent.change(field(), { target: { value: "New text" } });
        fireEvent.click(saveButton());

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toBe("The description could not be saved. Try again.");
    });

    it("turns a client that cannot be constructed into a sentence", async () => {
        // #466: in an environment without Supabase env vars, `createClient()` throws. That is the
        // same answer as a refusal we cannot read - a sentence beside the control - not an unhandled
        // rejection escaping a click handler.
        h.clientThrows = true;

        renderModal({ description: "Old text" });
        fireEvent.change(field(), { target: { value: "New text" } });
        fireEvent.click(saveButton());

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toBe("The description could not be saved. Try again.");
    });

    it("asks the page to re-read the group after a save, and not after a refusal", async () => {
        // #472's shape: the page owns the group row, so the modal cannot update the header itself.
        const onChanged = vi.fn();
        renderModal({ description: "Old text", onDescriptionChanged: onChanged });

        fireEvent.change(field(), { target: { value: "New text" } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));

        // A refusal leaves the screen as it was and is not worth a re-read.
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") return { data: false, error: null };
            return { data: null, error: { code: "42501", message: "Only the group owner can change its description" } };
        });
        fireEvent.change(field(), { target: { value: "Another" } });
        fireEvent.click(saveButton());

        await screen.findByRole("alert");
        expect(onChanged).toHaveBeenCalledTimes(1);
    });

    it("shows the value the function kept once the page re-reads it", async () => {
        // The function stores `nullif(btrim(...), '')`, so the value on screen after a save has to be
        // the re-read one, not the raw text. This is what the callback above is for.
        render(<Harness initial="Old text" />);

        fireEvent.change(field(), { target: { value: "  Padded text  " } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(field().value).toBe("Padded text"));
    });
});

// #633: the counter was the second copy of the description bound in the app - its own
// `DESCRIPTION_MAX_LENGTH = 500`, counted with `draft.length`. `draft.length` is UTF-16 units while
// `char_length` counts code points, so 300 emoji read as 600/500 on a field the function accepts at
// 300. These hold the counter to the number the function will accept or refuse, and pin the bound to
// the constant the create form already uses rather than a local one.
describe("#633 the description counter counts characters against the shared bound", () => {
    const counter = () =>
        document.getElementById("group-description-edit-count")?.textContent?.trim();

    it("counts 300 emoji as 300, not 600", () => {
        renderModal({ description: "" });
        fireEvent.change(field(), { target: { value: "😀".repeat(300) } });
        expect(counter()).toBe("300/500");
    });

    it("counts a description with trailing spaces as the function stores it", () => {
        renderModal({ description: "" });
        fireEvent.change(field(), { target: { value: "x".repeat(500) + "   " } });
        // `update_group_description` stores `nullif(btrim(...), '')`, so the trailing spaces are not
        // part of what the column holds and must not be part of what the counter measures.
        expect(counter()).toBe("500/500");
    });

    it("still reads over the bound when the trimmed value is over it", () => {
        renderModal({ description: "" });
        fireEvent.change(field(), { target: { value: "x".repeat(501) } });
        expect(counter()).toBe("501/500");
    });

    it("has no local copy of the bound and counts with countCharacters", async () => {
        const { readFileSync } = await import("node:fs");
        const source = readFileSync(
            "app/[locale]/dashboard/groups/[id]/_components/description-setting.tsx",
            "utf8"
        );
        expect(source, "a second copy of the bound is what #633 removed").not.toContain(
            "DESCRIPTION_MAX_LENGTH = "
        );
        expect(source).toContain("countCharacters(draft.trim())");
        expect(source).not.toContain("draft.length}");
    });
});

// #655: the field had no `maxlength`, so a paste of any size sat in it until the save was refused.
// The cap is `pasteGuard` of the shared bound - the same value the create form carries - and the two
// numbers it must satisfy are that it can never refuse a legal description, and that it is derived
// rather than a second literal that can drift.
describe("#655 the description field carries the paste guard", () => {
    it("caps the field at pasteGuard of the shared bound", async () => {
        const { pasteGuard, GROUP_DESCRIPTION_MAX_LENGTH } = await import("@/lib/validations");
        renderModal({ description: "" });
        expect(field().getAttribute("maxlength")).toBe(
            String(pasteGuard(GROUP_DESCRIPTION_MAX_LENGTH))
        );
    });

    it("cannot refuse a legal description: the worst case in units is under the cap", async () => {
        const { pasteGuard, GROUP_DESCRIPTION_MAX_LENGTH } = await import("@/lib/validations");
        renderModal({ description: "" });
        const cap = Number(field().getAttribute("maxlength"));
        // A code point is at most two UTF-16 units, so 500 code points is at most 1000 units. The cap
        // has to clear that or it refuses text the function accepts - which is the defect #643 fixed
        // on the create form by deriving the number instead of writing 500.
        const worstLegalValue = "😀".repeat(GROUP_DESCRIPTION_MAX_LENGTH);
        expect(worstLegalValue.length).toBe(GROUP_DESCRIPTION_MAX_LENGTH * 2);
        expect(cap).toBeGreaterThan(worstLegalValue.length);
        expect(cap).toBe(pasteGuard(GROUP_DESCRIPTION_MAX_LENGTH));
    });

    // #658: the field's value is deliberately not asserted here. jsdom does not enforce `maxlength`, so
    // that assertion passed with the cap, without it, and with a cap of 500 - it proved the value
    // reached the field, not that the guard allowed it. The cap's properties are pinned by the cases
    // above; what this case pins is the counter.
    it("counts 500 astral code points as 500/500 in the field", () => {
        renderModal({ description: "" });
        const legal = "😀".repeat(500);
        fireEvent.change(field(), { target: { value: legal } });
        expect(document.getElementById("group-description-edit-count")?.textContent?.trim()).toBe(
            "500/500"
        );
    });
});
