// @vitest-environment jsdom
// #471: `readLock` used to take its cancellation predicate as an optional argument defaulting to
// `() => false`, so the two handler-initiated reads (in `handleChange`, after a refusal and after a
// success) inherited "never cancelled" and wrote into state unconditionally. The mount effect passed a
// real flag; every other caller got the unsafe answer by typing the least.
//
// React 18.3 makes a post-unmount setState a silent no-op, so there is no crash and no warning to
// assert on: a test that only checked "does not throw" would pass against the bug. This one records
// every value a state setter is called with, so the write the guard is supposed to prevent is visible
// even though React discards it.
//
// The record does not say which setter produced a value, so a post-unmount `setSaving` or `setError`
// would appear in it too. That is enough here because the only write in flight at the moment of the
// unmount is the lock read's - but it is a record of "nothing was written", not a lock-specific one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
    rpc: vi.fn(),
    changed: vi.fn(),
    setterCalls: [] as unknown[],
}));

vi.mock("@/lib/supabase/client", () => ({
    createClient: () => ({ rpc: h.rpc }),
}));
vi.mock("next-intl", () => ({
    useTranslations: () => (key: string) => key,
}));
// Wraps `useState` so every setter the component is handed records what it was called with. The
// component reads `useState` from this module, so the wrapper sees the writes it actually makes -
// including the ones React silently drops after an unmount, which are the ones this test is about.
vi.mock("react", async (importOriginal) => {
    const actual = await importOriginal<typeof import("react")>();
    const useState = (initial: unknown) => {
        const [value, setValue] = (actual.useState as (i: unknown) => [unknown, (v: unknown) => void])(initial);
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

import { CurrencySetting } from "@/app/[locale]/dashboard/groups/[id]/_components/currency-setting";

beforeEach(() => {
    h.setterCalls.length = 0;
    h.changed.mockClear();
    h.rpc.mockReset();
});

afterEach(() => {
    cleanup();
});

describe("#471 a handler-initiated read is guarded by the component's own flag", () => {
    it("writes nothing when its follow-up read resolves after unmount", async () => {
        let releaseLockRead: (value: { data: unknown; error: unknown }) => void = () => {};
        const deferred = new Promise<{ data: unknown; error: unknown }>((resolve) => {
            releaseLockRead = resolve;
        });

        let lockReads = 0;
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") {
                lockReads += 1;
                // The mount read answers "open"; the follow-up read the change starts is held.
                return lockReads === 1 ? { data: false, error: null } : deferred;
            }
            return { data: null, error: null };
        });

        const view = render(<CurrencySetting groupId="g1" currency="USD" onChanged={h.changed} />);
        const select = screen.getByLabelText("currencyTitle") as HTMLSelectElement;
        await waitFor(() => expect(select.disabled).toBe(false));

        select.value = "EGP";
        select.dispatchEvent(new Event("change", { bubbles: true }));

        // The change landed and the follow-up lock read is in flight, held on the deferred.
        await waitFor(() =>
            expect(h.rpc).toHaveBeenCalledWith("change_group_currency", { _group_id: "g1", _currency: "EGP" })
        );
        await waitFor(() => expect(lockReads).toBe(2));

        view.unmount();
        const callsAtUnmount = h.setterCalls.length;

        releaseLockRead({ data: true, error: null });
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The read this is about really did run and resolve after the unmount, so the guard had
        // something to guard - and it wrote nothing.
        expect(lockReads).toBe(2);
        expect(h.setterCalls.slice(callsAtUnmount)).toEqual([]);
    });

    it("still writes when the same read resolves while the component is mounted", async () => {
        // The control: the assertion above is not passing because nothing ever writes after a change.
        let lockReads = 0;
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") {
                lockReads += 1;
                return { data: lockReads !== 1, error: null };
            }
            return { data: null, error: null };
        });

        render(<CurrencySetting groupId="g1" currency="USD" onChanged={h.changed} />);
        const select = screen.getByLabelText("currencyTitle") as HTMLSelectElement;
        await waitFor(() => expect(select.disabled).toBe(false));

        select.value = "EGP";
        select.dispatchEvent(new Event("change", { bubbles: true }));

        // The follow-up read now says locked, and the mounted component writes that.
        await waitFor(() => expect(select.disabled).toBe(true));
        expect(h.setterCalls.length).toBeGreaterThan(0);
    });

    it("writes the answer for a second group, because the mount resets the flag", async () => {
        // The reset at the top of the effect body is the half of the ref that earns it. The effect
        // re-runs only when the group changes: the cleanup sets the flag true, and the next effect body
        // has to set it false again. Without that, the flag stays true after the first group change,
        // every later read returns early, the control never leaves "checking", and it stays disabled for
        // a group it was never asked about. That is a worse defect than the one this PR fixes, and it
        // would ship green.
        let lockReads = 0;
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") {
                lockReads += 1;
                return { data: false, error: null };
            }
            return { data: null, error: null };
        });

        const view = render(<CurrencySetting groupId="g1" currency="USD" />);
        await waitFor(() => expect(lockReads).toBe(1));
        await waitFor(() => expect(screen.getByText("currencyHelp")).toBeTruthy());

        const before = h.setterCalls.length;
        view.rerender(<CurrencySetting groupId="g2" currency="USD" />);
        await waitFor(() => expect(lockReads).toBe(2));
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The second group's read reached its write. Delete the reset and this assertion is the one
        // that fails, with nothing recorded after the rerender.
        expect(h.setterCalls.slice(before)).toContain("open");
    });
});

// #582: the read's guard covered the write but not the notify. A change accepted, then unmounted
// before the follow-up lock read resolved, still called `onChanged` - the page re-read a group from a
// control that was no longer on screen. Wasted today, because the page outlives the control in every
// path it is used from; a write into a torn-down tree the day it does not.
describe("#582 the notify is inside the same guard as the read", () => {
    it("does not notify the page when the follow-up read resolves after unmount", async () => {
        let releaseLockRead: (value: { data: unknown; error: unknown }) => void = () => {};
        const deferred = new Promise<{ data: unknown; error: unknown }>((resolve) => {
            releaseLockRead = resolve;
        });

        let lockReads = 0;
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") {
                lockReads += 1;
                return lockReads === 1 ? { data: false, error: null } : deferred;
            }
            return { data: null, error: null };
        });

        const view = render(<CurrencySetting groupId="g1" currency="USD" onChanged={h.changed} />);
        const select = screen.getByLabelText("currencyTitle") as HTMLSelectElement;
        await waitFor(() => expect(select.disabled).toBe(false));

        select.value = "EGP";
        select.dispatchEvent(new Event("change", { bubbles: true }));

        await waitFor(() =>
            expect(h.rpc).toHaveBeenCalledWith("change_group_currency", { _group_id: "g1", _currency: "EGP" })
        );
        await waitFor(() => expect(lockReads).toBe(2));

        view.unmount();
        releaseLockRead({ data: true, error: null });
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        // The read really did resolve after the unmount, so the notify had a chance to fire.
        expect(lockReads).toBe(2);
        expect(h.changed).not.toHaveBeenCalled();
    });

    it("still notifies when the same read resolves while the component is mounted", async () => {
        // The control: the assertion above must not be passing because the notify never fires at all.
        let lockReads = 0;
        h.rpc.mockImplementation(async (name: string) => {
            if (name === "group_currency_locked") {
                lockReads += 1;
                return { data: false, error: null };
            }
            return { data: null, error: null };
        });

        render(<CurrencySetting groupId="g1" currency="USD" onChanged={h.changed} />);
        const select = screen.getByLabelText("currencyTitle") as HTMLSelectElement;
        await waitFor(() => expect(select.disabled).toBe(false));

        select.value = "EGP";
        select.dispatchEvent(new Event("change", { bubbles: true }));

        await waitFor(() => expect(h.changed).toHaveBeenCalledTimes(1));
    });
});
