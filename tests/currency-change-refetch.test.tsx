// @vitest-environment jsdom
// #472: a currency change was saved and the screen kept the old currency. The control told the router
// to refresh, and the page that owns the group row is a client component, so nothing re-read it. These
// cases render the real settings modal inside a parent that owns the group, the way the page does, and
// assert the screen: after a change the select shows the new code, and a refused change leaves it alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";

const h = vi.hoisted(() => ({
    rpc: vi.fn(),
    saveError: null as { code?: string; message?: string } | null,
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc: h.rpc }) }));
// #478 part 2: the settings modal now reads the toast provider for its success sentence, and these
// cases render it without one. Mocked rather than wrapped, the same way the other modal harnesses do.
vi.mock("@/hooks/use-toast", () => ({
    useToast: () => ({ success: vi.fn(), error: vi.fn(), confirm: vi.fn() }),
}));
vi.mock("next-intl", () => ({
    useTranslations: () => (key: string, values?: Record<string, unknown>) =>
        values ? `${key}:${Object.values(values).join(",")}` : key,
    useLocale: () => "en",
}));

import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const GROUP = { id: "g1", name: "Trip", currency: "USD", owner_id: "me" } as never;

/**
 * The page's shape: it holds the group row and hands the modal a refetch. The refetch here is the state
 * update the real one lands on - the currency the page shows is `data.group.currency`.
 */
function Harness({ onRefetch }: { onRefetch?: () => void }) {
    const [currency, setCurrency] = useState("USD");
    return (
        <SettingsModal archiving={false} onArchiveGroup={() => {}}
            isOpen
            onClose={() => {}}
            group={{ ...(GROUP as object), currency } as never}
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
            onCurrencyChanged={() => {
                setCurrency("EGP");
                onRefetch?.();
            }}
        />
    );
}

const select = () => screen.getByLabelText("currencyTitle") as HTMLSelectElement;

beforeEach(() => {
    h.saveError = null;
    h.rpc.mockReset();
    h.rpc.mockImplementation(async (name: string) => {
        if (name === "group_currency_locked") return { data: false, error: null };
        return h.saveError ? { data: null, error: h.saveError } : { data: null, error: null };
    });
});

afterEach(cleanup);

describe("#472 a saved currency change reaches the screen", () => {
    it("shows the new currency once the page has re-read the group", async () => {
        render(<Harness />);

        await waitFor(() => expect(select().disabled).toBe(false));
        expect(select().value).toBe("USD");

        select().value = "EGP";
        fireEvent.change(select(), { target: { value: "EGP" } });

        // The value the control shows is the page's copy of the group row, so this is the assertion the
        // E2E pass was making on the deployment: after the save, the screen says EGP.
        await waitFor(() => expect(select().value).toBe("EGP"));
        expect(h.rpc).toHaveBeenCalledWith("change_group_currency", { _group_id: "g1", _currency: "EGP" });
    });

    it("leaves the old currency on screen when the write is refused", async () => {
        h.saveError = { code: "P0254", message: "P0254: the group holds money" };
        const refetch = vi.fn();
        render(<Harness onRefetch={refetch} />);

        await waitFor(() => expect(select().disabled).toBe(false));

        select().value = "EGP";
        fireEvent.change(select(), { target: { value: "EGP" } });

        await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("currencyLockedRace"));
        expect(select().value).toBe("USD");
        expect(refetch).not.toHaveBeenCalled();
    });
});
