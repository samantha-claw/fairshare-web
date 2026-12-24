// @vitest-environment jsdom
// #465: the group settings modal's delete-confirm field had a visible instruction above it that was not
// associated with the field, so its accessible name was the group name - the placeholder - rather than
// "Type 'X' to confirm:". Same class as #429, and the same fix: an id on the field, htmlFor on the label.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
    useTranslations: () => (key: string, values?: Record<string, string>) =>
        values ? `${key}:${Object.values(values).join(",")}` : key,
    useLocale: () => "en",
}));
vi.mock("@/i18n/navigation", () => ({
    useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
    Link: "a",
}));
vi.mock("@/lib/supabase/client", () => ({
    createClient: () => ({ rpc: async () => ({ data: true, error: null }) }),
}));

import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const group = {
    id: "g1",
    name: "Riyadh",
    owner_id: "u1",
    created_at: "2026-12-01T00:00:00Z",
    currency: "USD",
} as never;

beforeEach(() => {});
afterEach(cleanup);

describe("#465 the delete-confirm field is named by its instruction", () => {
    it("is reachable by the label text, not by the group name", () => {
        render(
            <SettingsModal
                isOpen
                onClose={() => {}}
                group={group}
                members={[]}
                isOwner
                canLeave={false}
                myNetBalance={0}
                deleteConfirmText=""
                onDeleteConfirmTextChange={() => {}}
                deletingGroup={false}
                leavingGroup={false}
                onDeleteGroup={() => {}}
                onLeaveGroup={() => {}}
            />
        );

        // The label carries the instruction, so that is what names the field. Since #475 the name is
        // wrapped in bidi isolates (U+2066/U+2069) so a Latin group name keeps its own direction in
        // the Arabic UI; they are invisible and the field is still named by the instruction, so the
        // query tolerates them and the assertion below pins that they are the only addition.
        const field = screen.getByLabelText(/^typeToConfirm:.*Riyadh/) as HTMLInputElement;
        expect(field.id).toBe("group-delete-confirm");
        expect(field.placeholder).toBe("Riyadh");
        expect(field.labels?.length).toBe(1);
        expect(field.labels?.[0].textContent).toContain("typeToConfirm");
        expect(field.labels?.[0].textContent).toContain("\u2066Riyadh\u2069");
    });
});
