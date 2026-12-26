// @vitest-environment jsdom
// #478 part 2 — the transfer control on the settings modal. Part 1 mapped the RPC's five refusals and
// had no surface; this is the surface, so these cases are the ones a person can actually reach:
// who sees it, what it offers, what it asks before it acts, what a refusal looks like, and what the
// confirmation says once the database has answered.
//
// The confirmation is deliberately about the row the function returned rather than the row that was
// picked: a stale member list can pick someone the database will not accept, and a success sentence
// that names the selection would then describe a transfer that did not happen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const toast = vi.hoisted(() => ({
    success: vi.fn(),
    error: vi.fn(),
    confirm: vi.fn(),
}));

vi.mock("next-intl", () => ({
    // Every t() returns its key, and its values after a colon, so an assertion can name the exact key
    // the component asked for and the exact name it interpolated.
    useTranslations: () => (key: string, values?: Record<string, string>) =>
        values ? `${key}:${Object.values(values).join(",")}` : key,
    useLocale: () => "en",
}));
vi.mock("@/i18n/navigation", () => ({
    useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
    Link: "a",
}));
vi.mock("@/lib/supabase/client", () => ({
    createClient: () => ({
        rpc: async () => ({ data: false, error: null }),
        from: vi.fn(),
    }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => toast }));

import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const OWNER = "11111111-2222-3333-4444-555555555555";
const SAM = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const NOUR = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff";

const group = {
    id: "99999999-8888-7777-6666-555555555555",
    name: "Riyadh",
    owner_id: OWNER,
    created_at: "2026-12-01T00:00:00Z",
    currency: "USD",
} as never;

const member = (id: string, display: string, full: string, username: string) => ({
    id,
    display_name: display,
    full_name: full,
    username,
    avatar_url: "",
    profiles: { display_name: display, full_name: full, username, avatar_url: "" },
});

const MEMBERS = [
    member(OWNER, "Owner Person", "Owner Person", "owner"),
    member(SAM, "Sam", "Sam Reyes", "sam"),
    member(NOUR, "", "", "nour"),
] as never[];

const baseProps = {
    isOpen: true,
    onClose: () => {},
    group,
    members: MEMBERS,
    isOwner: true,
    canLeave: false,
    myNetBalance: 0,
    deleteConfirmText: "",
    onDeleteConfirmTextChange: () => {},
    deletingGroup: false,
    leavingGroup: false,
    transferring: false,
    onDeleteGroup: () => {},
    onLeaveGroup: () => {},
};

beforeEach(() => {
    toast.success.mockReset();
    toast.error.mockReset();
});
afterEach(cleanup);

/** Pick a member and open the confirm step, which is where every acting case starts. */
function pickAndConfirm(targetId: string) {
    const picker = screen.getByLabelText("transferPickLabel") as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: targetId } });
    fireEvent.click(screen.getByRole("button", { name: "transferAction" }));
}

describe("#478 the transfer control is the owner's, and it offers only other active members", () => {
    it("is not rendered for a member who is not the owner", () => {
        render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} isOwner={false} onTransferOwnership={vi.fn()} />);

        // The leave card is the non-owner's surface; nothing here offers a transfer they cannot make,
        // and the RPC would refuse it as NOT_GROUP_OWNER anyway.
        expect(screen.queryByText("transferTitle")).toBeNull();
        expect(screen.queryByLabelText("transferPickLabel")).toBeNull();
        expect(screen.getByRole("button", { name: "leaveGroup" })).toBeTruthy();
    });

    it("lists the other members and not the owner, by display name with the handle beside it", () => {
        render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} onTransferOwnership={vi.fn()} />);

        const picker = screen.getByLabelText("transferPickLabel") as HTMLSelectElement;
        const options = Array.from(picker.options).map((option) => ({
            value: option.value,
            text: option.textContent,
        }));

        // The empty first option is the prompt, not a candidate: the action stays disabled until one
        // is chosen, so there is no state where a click transfers to nobody.
        expect(options[0]).toEqual({ value: "", text: "transferPickPlaceholder" });
        expect(options.map((option) => option.value)).toEqual(["", SAM, NOUR]);
        expect(options.map((option) => option.text)).toEqual([
            "transferPickPlaceholder",
            // #478: the handle is isolated with LRI/PDI, because an `<option>` holds text and cannot
            // take the `<bdi dir="ltr">` the repo-wide handle guard asks for. This is the assertion
            // that keeps the isolate from being dropped: without it the handle renders "sam@" in an
            // RTL page, and the guard cannot see it once the handle lives in a template.
            "Sam (\u2066@sam\u2069)",
            // A member with no display name and no full name falls back to the handle, the same order
            // the members tab uses.
            "nour (\u2066@nour\u2069)",
        ]);
        expect(options.some((option) => option.value === OWNER)).toBe(false);
    });

    it("says there is nobody to transfer to rather than offering an empty picker", () => {
        render(
            <SettingsModal
                archiving={false}
                onArchiveGroup={() => {}}
                {...baseProps}
                members={[member(OWNER, "Owner Person", "Owner Person", "owner")] as never[]}
                onTransferOwnership={vi.fn()}
            />
        );

        expect(screen.getByText("transferNoCandidates")).toBeTruthy();
        expect(screen.queryByLabelText("transferPickLabel")).toBeNull();
        expect(screen.queryByRole("button", { name: "transferAction" })).toBeNull();
    });
});

describe("#478 nothing transfers until the confirm sentence has been read", () => {
    it("keeps the action disabled until a member is chosen", () => {
        render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} onTransferOwnership={vi.fn()} />);

        const action = screen.getByRole("button", { name: "transferAction" }) as HTMLButtonElement;
        expect(action.disabled).toBe(true);

        fireEvent.change(screen.getByLabelText("transferPickLabel"), { target: { value: SAM } });
        expect(action.disabled).toBe(false);
    });

    it("names the chosen member in the sentence and does not act until it is confirmed", async () => {
        const onTransfer = vi.fn(async () => null);
        render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} onTransferOwnership={onTransfer} />);

        pickAndConfirm(SAM);

        // #475/#602: the name travels inside FSI/PDI, so an Arabic sentence keeps the name's own
        // direction, and the handle rides inside it with its own LRI/PDI - the same label the picker
        // offers, so the sentence a person commits on cannot be weaker than the one they chose from.
        expect(screen.getByText("transferConfirm:\u2068Sam (\u2066@sam\u2069)\u2069")).toBeTruthy();
        expect(onTransfer).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "transferConfirmButton" }));
        await waitFor(() => expect(onTransfer).toHaveBeenCalledWith(SAM));
    });

    it("backs out of the sentence without acting when it is cancelled", () => {
        const onTransfer = vi.fn(async () => null);
        render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} onTransferOwnership={onTransfer} />);

        pickAndConfirm(SAM);
        fireEvent.click(screen.getByRole("button", { name: "transferCancel" }));

        expect(screen.queryByText("transferConfirm:\u2068Sam\u2069")).toBeNull();
        expect(screen.getByRole("button", { name: "transferAction" })).toBeTruthy();
        expect(onTransfer).not.toHaveBeenCalled();
    });
});

describe("#478 a refusal is a sentence beside the control, and the modal stays open", () => {
    it("shows the sentence the hook put in transferError, and closes nothing", async () => {
        const onTransfer = vi.fn(async () => null);
        const onClose = vi.fn();
        const onTransferred = vi.fn();
        const { rerender } = render(
            <SettingsModal
                archiving={false}
                onArchiveGroup={() => {}}
                {...baseProps}
                onClose={onClose}
                onTransferred={onTransferred}
                onTransferOwnership={onTransfer}
            />
        );

        pickAndConfirm(SAM);
        fireEvent.click(screen.getByRole("button", { name: "transferConfirmButton" }));
        await waitFor(() => expect(onTransfer).toHaveBeenCalled());

        // The hook holds the refusal; the modal reads it back as a prop, which is the same shape the
        // delete (#473) and leave (#485) refusals use.
        rerender(
            <SettingsModal
                archiving={false}
                onArchiveGroup={() => {}}
                {...baseProps}
                onClose={onClose}
                onTransferred={onTransferred}
                transferError="transferToNonMember"
                onTransferOwnership={onTransfer}
            />
        );

        const alert = screen.getByRole("alert");
        expect(alert.textContent).toBe("transferToNonMember");
        expect(onClose).not.toHaveBeenCalled();
        expect(onTransferred).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("clears the refusal once a different member is chosen, because it described the old pick", () => {
        const { rerender } = render(
            <SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} transferError="transferToSelf" onTransferOwnership={vi.fn()} />
        );
        expect(screen.getByRole("alert").textContent).toBe("transferToSelf");

        fireEvent.change(screen.getByLabelText("transferPickLabel"), { target: { value: NOUR } });

        // "You already own this group" is about the person who was picked when it was raised; leaving
        // it above a different selection would be a sentence beside a control it is not about.
        expect(screen.queryByRole("alert")).toBeNull();

        // And a fresh attempt puts the control back in charge of the outcome.
        fireEvent.click(screen.getByRole("button", { name: "transferAction" }));
        rerender(
            <SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} transferError="transferToSelf" onTransferOwnership={vi.fn()} />
        );
        expect(screen.queryByRole("alert")).toBeNull();
    });
});

describe("#478 on success the modal closes, the page refetches, and the row names the new owner", () => {
    const row = {
        group_id: "99999999-8888-7777-6666-555555555555",
        new_owner_id: SAM,
        new_owner_username: "sam_renamed",
        new_owner_display_name: "Sam Reyes Jr",
    };

    it("names the owner the function returned, not the member that was selected", async () => {
        const onTransfer = vi.fn(async () => row);
        const onClose = vi.fn();
        const onTransferred = vi.fn();
        render(
            <SettingsModal
                archiving={false}
                onArchiveGroup={() => {}}
                {...baseProps}
                onClose={onClose}
                onTransferred={onTransferred}
                onTransferOwnership={onTransfer}
            />
        );

        pickAndConfirm(SAM);
        fireEvent.click(screen.getByRole("button", { name: "transferConfirmButton" }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onTransferred).toHaveBeenCalledTimes(1);
        expect(toast.success).toHaveBeenCalledTimes(1);

        // The sentence is the row's name, with the handle the row carries - the label the picker and
        // the confirm use, so the person is named the same way at every step of the flow. The member
        // list says "Sam"; the database said otherwise, and what is reported has to be what happened.
        expect(toast.success).toHaveBeenCalledWith(
            "transferDone:\u2068Sam Reyes Jr (\u2066@sam_renamed\u2069)\u2069"
        );
        expect(toast.error).not.toHaveBeenCalled();
    });

    it("falls back to the returned handle when the returned display name is null", async () => {
        const onTransfer = vi.fn(async () => ({ ...row, new_owner_display_name: null }));
        render(
            <SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} onClose={vi.fn()} onTransferred={vi.fn()} onTransferOwnership={onTransfer} />
        );

        pickAndConfirm(SAM);
        fireEvent.click(screen.getByRole("button", { name: "transferConfirmButton" }));

        // A row can carry a handle and no display name. The label is then the handle in the same
        // shape the picker gives a member with no display name, rather than an invented name.
        await waitFor(() =>
            expect(toast.success).toHaveBeenCalledWith(
                "transferDone:\u2068sam_renamed (\u2066@sam_renamed\u2069)\u2069"
            )
        );
    });

    it("closes the modal through the same path as the close button, so the next open starts empty", async () => {
        const onTransfer = vi.fn(async () => row);
        const onDeleteConfirmTextChange = vi.fn();
        const onClose = vi.fn();
        render(
            <SettingsModal
                archiving={false}
                onArchiveGroup={() => {}}
                {...baseProps}
                deleteConfirmText="Riyadh"
                onDeleteConfirmTextChange={onDeleteConfirmTextChange}
                onClose={onClose}
                onTransferOwnership={onTransfer}
            />
        );

        pickAndConfirm(SAM);
        fireEvent.click(screen.getByRole("button", { name: "transferConfirmButton" }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        // A transfer is not a delete: the typed delete confirmation is cleared with the rest of the
        // transient state, so the modal cannot reopen holding a half-typed destructive confirmation.
        expect(onDeleteConfirmTextChange).toHaveBeenCalledWith("");
    });
});

describe("#478 the control is disabled while the transfer is in flight", () => {
    it("disables the picker and the action, so a second attempt cannot be started", () => {
        render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} transferring onTransferOwnership={vi.fn()} />);

        const picker = screen.getByLabelText("transferPickLabel") as HTMLSelectElement;
        const action = screen.getByRole("button", { name: "transferAction" }) as HTMLButtonElement;

        expect(picker.disabled).toBe(true);
        expect(action.disabled).toBe(true);
    });

    it("disables the confirm and the cancel once the request is running", () => {
        const onTransfer = vi.fn(async () => null);
        const { rerender } = render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} onTransferOwnership={onTransfer} />);

        pickAndConfirm(SAM);
        rerender(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} transferring onTransferOwnership={onTransfer} />);

        const confirm = screen.getByRole("button", { name: "transferring" }) as HTMLButtonElement;
        const cancel = screen.getByRole("button", { name: "transferCancel" }) as HTMLButtonElement;
        expect(confirm.disabled).toBe(true);
        expect(cancel.disabled).toBe(true);
    });
});

describe("#602 the confirm names the member the way the picker does", () => {
    // Two members whose display name is the same word. The picker has always told them apart by their
    // handle; the sentence a person commits on did not, and the commit is one irreversible click with
    // no typed name to slow it. This is the case that fails on the name-only sentence.
    const twoSams = [
        member(OWNER, "Owner Person", "Owner Person", "owner"),
        member(SAM, "Sam", "Sam Reyes", "sam"),
        member(NOUR, "Sam", "Sam Two", "sam_two"),
    ] as never[];

    const sentenceFor = (targetId: string) => {
        render(<SettingsModal archiving={false} onArchiveGroup={() => {}} {...baseProps} members={twoSams} onTransferOwnership={vi.fn()} />);
        pickAndConfirm(targetId);
        const sentence = screen.getByText(/^transferConfirm:/).textContent;
        cleanup();
        return sentence;
    };

    it("tells two members with the same display name apart, each with its own handle", () => {
        expect(sentenceFor(SAM)).toBe("transferConfirm:\u2068Sam (\u2066@sam\u2069)\u2069");
        expect(sentenceFor(NOUR)).toBe("transferConfirm:\u2068Sam (\u2066@sam_two\u2069)\u2069");
        expect(sentenceFor(SAM)).not.toBe(sentenceFor(NOUR));
    });
});

describe("#606 the success toast names the owner the way the rest of the flow does", () => {
    // Two members whose display name is the same word, and a row per member carrying that member's
    // own handle - the shape the RPC returns. The toast used to say "Sam" for either of them, and the
    // transfer is irreversible, so that sentence was the only record of who got the group.
    const twoSams = [
        member(OWNER, "Owner Person", "Owner Person", "owner"),
        member(SAM, "Sam", "Sam Reyes", "sam"),
        member(NOUR, "Sam", "Sam Two", "sam_two"),
    ] as never[];

    const rowFor = (id: string, username: string) => ({
        group_id: "99999999-8888-7777-6666-555555555555",
        new_owner_id: id,
        new_owner_username: username,
        new_owner_display_name: "Sam",
    });

    const toastFor = async (targetId: string) => {
        const onTransfer = vi.fn(async () =>
            targetId === SAM ? rowFor(SAM, "sam") : rowFor(NOUR, "sam_two")
        );
        render(
            <SettingsModal
                archiving={false}
                onArchiveGroup={() => {}}
                {...baseProps}
                members={twoSams}
                onClose={vi.fn()}
                onTransferred={vi.fn()}
                onTransferOwnership={onTransfer}
            />
        );
        pickAndConfirm(targetId);
        fireEvent.click(screen.getByRole("button", { name: "transferConfirmButton" }));
        await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
        const sentence = toast.success.mock.calls[0][0] as string;
        cleanup();
        toast.success.mockClear();
        return sentence;
    };

    it("tells two members with the same display name apart, each with its own handle", async () => {
        expect(await toastFor(SAM)).toBe("transferDone:\u2068Sam (\u2066@sam\u2069)\u2069");
        expect(await toastFor(NOUR)).toBe("transferDone:\u2068Sam (\u2066@sam_two\u2069)\u2069");
    });
});

describe("#478 both catalogues carry the control's copy", () => {
    const catalogue = (locale: string) =>
        JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8")).groupSettings;

    const KEYS = [
        "transferTitle",
        "transferHelp",
        "transferPickLabel",
        "transferPickPlaceholder",
        "transferNoCandidates",
        "transferConfirm",
        "transferAction",
        "transferConfirmButton",
        "transferCancel",
        "transferring",
        "transferDone",
    ];

    it("has each key in both locales, with real Arabic rather than the English fallback", () => {
        const en = catalogue("en");
        const ar = catalogue("ar");

        for (const key of KEYS) {
            expect(en[key], `en ${key}`).toBeTruthy();
            expect(ar[key], `ar ${key}`).toBeTruthy();
            expect(ar[key], `ar ${key}`).not.toBe(en[key]);
            expect(/[\u0600-\u06FF]/.test(ar[key]), `ar ${key} is Arabic`).toBe(true);
        }
    });

    it("keeps the placeholder in the sentences that name a person", () => {
        // The component interpolates the name; a catalogue string without the placeholder would render
        // a sentence that names nobody, which is the one thing this confirmation exists to do.
        for (const locale of ["en", "ar"]) {
            expect(catalogue(locale).transferConfirm).toContain("{name}");
            expect(catalogue(locale).transferDone).toContain("{name}");
        }
    });
});
