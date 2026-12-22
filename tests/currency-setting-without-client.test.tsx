// @vitest-environment jsdom
// #466's merge made every test that renders the settings modal construct a Supabase browser client on
// mount, through this component's effect. In a test with no Supabase env that construction throws, and
// because it happens inside a mount effect the throw escaped as an unhandled rejection - which is how
// tests/groups-members-monochrome.test.tsx started failing after the merge.
//
// Nothing is mocked here except the two things that are not the point: the client module is real, so it
// throws exactly as it does in that suite. The component has to turn that into "the lock is unknown",
// keep the control disabled, and not throw.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
    useTranslations: () => (key: string) => key,
}));
vi.mock("@/i18n/navigation", () => ({
    useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
    Link: "a",
}));

import { CurrencySetting } from "@/app/[locale]/dashboard/groups/[id]/_components/currency-setting";

afterEach(cleanup);

describe("#466 a component that cannot reach Supabase does not throw", () => {
    it("keeps the control disabled when the client cannot be constructed", async () => {
        render(<CurrencySetting groupId="g1" currency="USD" />);

        const select = screen.getByLabelText("currencyTitle") as HTMLSelectElement;
        await waitFor(() => expect(select.disabled).toBe(true));
        // The sentence says we could not check. It must not claim the group holds money (a state we
        // never observed) and must not be the generic help (which invites an action the disabled
        // control will not accept).
        await waitFor(() =>
            expect(document.getElementById("group-currency-help")?.textContent).toBe("currencyUnknown")
        );
    });
});
