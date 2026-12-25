// @vitest-environment jsdom
// #576 review: the save is an await, so it can resolve after the modal has closed. React 18.3 makes
// the resulting setState a silent no-op, so there is no crash and no warning to assert on - a test
// that only checked "does not throw" would pass against the bug, which is the trap #471 named.
//
// This records every value a state setter is handed, so the write the guard prevents is visible even
// though React discards it. The record does not say which setter produced a value; that is enough
// here because the only writes in flight at the moment of the unmount are the save's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
    rpc: vi.fn(),
    changed: vi.fn(),
    setterCalls: [] as unknown[],
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc: h.rpc }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
// Wraps `useState` so every setter the component is handed records what it was called with.
vi.mock("react", async (importOriginal) => {
    const actual = await importOriginal<typeof import("react")>();
    const useState = (initial: unknown) => {
        const [value, setValue] = (
            actual.useState as (i: unknown) => [unknown, (v: unknown) => void]
        )(initial);
        return [
            value,
            (next: unknown) => {
                h.setterCalls.push(next);
                setValue(next);
            },
        ];
    };
    return { ...actual, useState };
});

import { DescriptionSetting } from "@/app/[locale]/dashboard/groups/[id]/_components/description-setting";

const field = () => screen.getByLabelText("descriptionLabel") as HTMLTextAreaElement;
const saveButton = () => screen.getByRole("button", { name: "descriptionSave" });

beforeEach(() => {
    h.setterCalls.length = 0;
    h.changed.mockClear();
    h.rpc.mockReset();
});

afterEach(cleanup);

describe("#576 a save that resolves after unmount writes nothing", () => {
    it("does not write state or notify the page once the control is gone", async () => {
        let releaseSave: (value: { data: unknown; error: unknown }) => void = () => {};
        const deferred = new Promise<{ data: unknown; error: unknown }>((resolve) => {
            releaseSave = resolve;
        });
        h.rpc.mockImplementation(async () => deferred);

        const view = render(<DescriptionSetting groupId="g1" description="Old" onChanged={h.changed} />);
        fireEvent.change(field(), { target: { value: "New text" } });
        fireEvent.click(saveButton());

        await waitFor(() =>
            expect(h.rpc).toHaveBeenCalledWith("update_group_description", {
                _group_id: "g1",
                _description: "New text",
            })
        );

        view.unmount();
        const callsAtUnmount = h.setterCalls.length;

        releaseSave({ data: null, error: null });
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The save really did resolve after the unmount, so the guard had something to guard.
        expect(h.setterCalls.slice(callsAtUnmount)).toEqual([]);
        expect(h.changed).not.toHaveBeenCalled();
    });

    it("still writes and notifies while the control is mounted", async () => {
        // The control: the assertion above is not passing because nothing ever writes after a save.
        h.rpc.mockImplementation(async () => ({ data: null, error: null }));

        render(<DescriptionSetting groupId="g1" description="Old" onChanged={h.changed} />);
        fireEvent.change(field(), { target: { value: "New text" } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(h.changed).toHaveBeenCalledTimes(1));
        expect(h.setterCalls.length).toBeGreaterThan(0);
    });

    it("writes again on a second save, because the mount resets the flag", async () => {
        // The reset at the top of the effect is the half of the ref that earns it. Without it the
        // flag stays true after the page re-reads (which re-runs the effect and its cleanup), and
        // every later save would return early and leave the control silent.
        h.rpc.mockImplementation(async () => ({ data: null, error: null }));

        const view = render(<DescriptionSetting groupId="g1" description="Old" onChanged={h.changed} />);
        fireEvent.change(field(), { target: { value: "First" } });
        fireEvent.click(saveButton());
        await waitFor(() => expect(h.changed).toHaveBeenCalledTimes(1));

        // The page re-reads and hands down the stored value, which re-runs the effect.
        view.rerender(<DescriptionSetting groupId="g1" description="First" onChanged={h.changed} />);
        await waitFor(() => expect(field().value).toBe("First"));

        fireEvent.change(field(), { target: { value: "Second" } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(h.changed).toHaveBeenCalledTimes(2));
    });
});
