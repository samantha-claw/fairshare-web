// @vitest-environment jsdom
// #478 part 1 — `transfer_group_ownership`'s refusals, as the app reads them.
//
// The function raises five named refusals but only two SQLSTATEs: NO_SUCH_GROUP and NOT_GROUP_OWNER are
// both 42501, and the three CANNOT_TRANSFER_* refusals are all 23514. That is why the mapping keys on
// the raised message rather than on the code, unlike the delete guard (#250) where one code means one
// thing. Each refusal gets its own sentence, and an unrecognised one gets the generic sentence rather
// than a raw token on screen.
//
// Nothing renders this yet: the action has no surface until part 2, so these cases drive the hook
// directly and assert the sentence it would put beside the control.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";
const NEW_OWNER = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const h = vi.hoisted(() => ({
    rpc: vi.fn(),
}));

vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
    useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
    Link: "a",
}));
// Every t() returns its key, so the assertions name the exact key the hook asked for.
vi.mock("next-intl", () => ({
    useTranslations: () => (key: string) => key,
    useLocale: () => "en",
}));
vi.mock("@/hooks/use-toast", () => ({
    useToast: () => ({ error: vi.fn(), success: vi.fn(), confirm: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
    createClient: () => ({ rpc: h.rpc, from: vi.fn() }),
}));

import { transferRefusalKey, useGroupSettings } from "@/hooks/group/use-group-settings";

const GROUP = { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: ME } as never;

function refusal(message: string | null, code = "23514") {
    return { data: null, error: { message, code, details: null, hint: null } };
}

function renderSettings() {
    return renderHook(() => useGroupSettings(GROUP_ID, GROUP, ME, []));
}

afterEach(() => {
    cleanup();
    h.rpc.mockReset();
});

describe("#478 the transfer RPC's refusals each get their own sentence", () => {
    it.each([
        ["NOT_GROUP_OWNER", "42501", "transferNotOwner"],
        ["CANNOT_TRANSFER_TO_SELF", "23514", "transferToSelf"],
        ["CANNOT_TRANSFER_TO_DELETED_ACCOUNT", "23514", "transferToDeletedAccount"],
        ["CANNOT_TRANSFER_TO_NON_MEMBER", "23514", "transferToNonMember"],
        ["NO_SUCH_GROUP", "42501", "transferNoSuchGroup"],
    ])("maps %s (%s) to %s", async (message, code, key) => {
        h.rpc.mockResolvedValue(refusal(message, code));
        const { result } = renderSettings();

        await result.current.handleTransferOwnership(NEW_OWNER);

        await waitFor(() => expect(result.current.transferError).toBe(key));
        expect(h.rpc).toHaveBeenCalledWith("transfer_group_ownership", {
            p_group_id: GROUP_ID,
            p_new_owner_id: NEW_OWNER,
        });
    });

    it("gives an unrecognised refusal the generic sentence rather than the raw message", async () => {
        h.rpc.mockResolvedValue(refusal("SOMETHING_ELSE", "23514"));
        const { result } = renderSettings();

        await result.current.handleTransferOwnership(NEW_OWNER);

        await waitFor(() => expect(result.current.transferError).toBe("transferFailed"));
    });

    it("gives a refusal with no message the generic sentence", () => {
        // PostgREST can answer with an error and no message; a blank sentence beside the control would
        // read as a bug, and the generic one is the honest fallback.
        expect(transferRefusalKey(null)).toBe("transferFailed");
        expect(transferRefusalKey("")).toBe("transferFailed");
        expect(transferRefusalKey(undefined)).toBe("transferFailed");
    });

    it("does not read a longer refusal as a shorter one it contains", () => {
        // CANNOT_TRANSFER_TO_NON_MEMBER and CANNOT_TRANSFER_TO_DELETED_ACCOUNT share a prefix with
        // CANNOT_TRANSFER_TO_SELF only up to "TO_", but the table is ordered longest-first so a future
        // token that does contain a shorter one still resolves to itself.
        expect(transferRefusalKey("CANNOT_TRANSFER_TO_DELETED_ACCOUNT")).toBe("transferToDeletedAccount");
        expect(transferRefusalKey("CANNOT_TRANSFER_TO_NON_MEMBER")).toBe("transferToNonMember");
        expect(transferRefusalKey("NOT_GROUP_OWNER")).toBe("transferNotOwner");
    });

    it("returns the new owner's row and no error on success", async () => {
        const row = {
            group_id: GROUP_ID,
            new_owner_id: NEW_OWNER,
            new_owner_username: "sam",
            new_owner_display_name: null,
        };
        h.rpc.mockResolvedValue({ data: [row], error: null });
        const { result } = renderSettings();

        const returned = await result.current.handleTransferOwnership(NEW_OWNER);

        expect(returned).toEqual(row);
        expect(result.current.transferError).toBeNull();
        // The function returns the row, so part 2 can name the new owner without a second read; a
        // display name is nullable in this schema and is not invented here.
        expect(returned?.new_owner_display_name).toBeNull();
    });
});

describe("#478 both catalogues carry every sentence the mapping can ask for", () => {
    const catalogue = (locale: string) =>
        JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8")).groupSettings;

    const KEYS = [
        "transferNotOwner",
        "transferToSelf",
        "transferToDeletedAccount",
        "transferToNonMember",
        "transferNoSuchGroup",
        "transferFailed",
    ];

    it("has each key, in both locales, with real Arabic rather than the English fallback", () => {
        const en = catalogue("en");
        const ar = catalogue("ar");

        for (const key of KEYS) {
            expect(en[key], `en ${key}`).toBeTruthy();
            expect(ar[key], `ar ${key}`).toBeTruthy();
            expect(ar[key], `ar ${key}`).not.toBe(en[key]);
            expect(/[\u0600-\u06FF]/.test(ar[key]), `ar ${key} is Arabic`).toBe(true);
        }
    });

    it("asks for a key the catalogue actually has, for every refusal the function raises", () => {
        // The mapping and the catalogues are two files; this is the test that fails when they drift,
        // which is the failure mode #480 was: a key asked for that did not exist, shown as a key path.
        const en = catalogue("en");
        const ar = catalogue("ar");
        for (const message of [
            "NO_SUCH_GROUP",
            "NOT_GROUP_OWNER",
            "CANNOT_TRANSFER_TO_SELF",
            "CANNOT_TRANSFER_TO_DELETED_ACCOUNT",
            "CANNOT_TRANSFER_TO_NON_MEMBER",
            "UNRECOGNISED",
        ]) {
            const key = transferRefusalKey(message);
            expect(en[key], `en ${key}`).toBeTruthy();
            expect(ar[key], `ar ${key}`).toBeTruthy();
        }
    });
});
