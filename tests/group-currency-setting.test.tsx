// @vitest-environment jsdom
// #435: the app half of the currency lock. The database owns the rule - `group_currency_locked` is the
// read the migration added for this control - so the tests drive the component against that read rather
// than against a count the page might have: locked means disabled, unlocked means enabled, and a refusal
// that arrives after an unlocked read has to leave the control disabled rather than inviting it again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const h = vi.hoisted(() => ({
    locked: true,
    lockError: null as { code?: string; message?: string } | null,
    saveError: null as { code?: string; message?: string } | null,
    rpc: vi.fn(),
    refresh: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
    createClient: () => ({ rpc: h.rpc }),
}));
vi.mock("@/i18n/navigation", () => ({
    useRouter: () => ({ refresh: h.refresh, replace: vi.fn(), push: vi.fn() }),
    Link: "a",
}));
vi.mock("next-intl", () => ({
    useTranslations: () => (key: string, values?: Record<string, string>) =>
        values ? `${key}:${Object.values(values).join(",")}` : key,
}));

import { CurrencySetting, setUnlessCancelled } from "@/app/[locale]/dashboard/groups/[id]/_components/currency-setting";

beforeEach(() => {
    h.locked = true;
    h.lockError = null;
    h.saveError = null;
    h.refresh.mockClear();
    h.rpc.mockReset();
    h.rpc.mockImplementation(async (name: string) => {
        if (name === "group_currency_locked") {
            return h.lockError ? { data: null, error: h.lockError } : { data: h.locked, error: null };
        }
        return h.saveError ? { data: null, error: h.saveError } : { data: null, error: null };
    });
});

afterEach(cleanup);

const select = () => screen.getByLabelText("currencyTitle") as HTMLSelectElement;

describe("#435 the currency control follows the database's lock", () => {
    it("is disabled, with the sentence, when the group holds expenses or settlements", async () => {
        h.locked = true;
        render(<CurrencySetting groupId="g1" currency="USD" />);

        await waitFor(() => expect(screen.getByText("currencyLocked")).toBeTruthy());
        expect(select().disabled).toBe(true);
        expect(h.rpc).toHaveBeenCalledWith("group_currency_locked", { _group_id: "g1" });
    });

    it("is enabled, with the explanation, when the group holds neither", async () => {
        h.locked = false;
        render(<CurrencySetting groupId="g1" currency="USD" />);

        await waitFor(() => expect(screen.getByText("currencyHelp")).toBeTruthy());
        expect(select().disabled).toBe(false);
    });

    it("shows the translated sentence for a refusal and settles into the disabled state", async () => {
        // The read says unlocked, the write is refused because a row landed in between.
        h.locked = false;
        h.saveError = { code: "P0254", message: "P0254: the group holds money" };
        render(<CurrencySetting groupId="g1" currency="USD" />);

        await waitFor(() => expect(select().disabled).toBe(false));

        // After the refusal the lock reads true, which is what the trigger just told us.
        h.locked = true;
        select().value = "EGP";
        select().dispatchEvent(new Event("change", { bubbles: true }));

        await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("currencyLockedRace"));
        await waitFor(() => expect(select().disabled).toBe(true));
        expect(h.rpc).toHaveBeenCalledWith("change_group_currency", { _group_id: "g1", _currency: "EGP" });
        expect(h.refresh).not.toHaveBeenCalled();
    });

    it("describes the field by the visible sentence, not by a hidden copy", async () => {
        // The review asked for this rather than for the attribute: the description has to resolve to
        // the paragraph a sighted user reads, holding the locked text. If the id moves back onto a
        // hidden duplicate - the shape this PR replaced - every assertion below fails.
        h.locked = true;
        render(<CurrencySetting groupId="g1" currency="USD" />);

        await waitFor(() => expect(select().disabled).toBe(true));

        const describedBy = select().getAttribute("aria-describedby");
        expect(describedBy).toBe("group-currency-help");

        const target = document.getElementById(describedBy as string);
        expect(target, "the id has to resolve to an element").not.toBeNull();
        // One element carries it, so the description cannot be split across a visible and a hidden copy.
        expect(document.querySelectorAll(`#${describedBy}`)).toHaveLength(1);
        // It is the visible paragraph: not sr-only, not aria-hidden.
        expect(target?.className ?? "").not.toContain("sr-only");
        expect(target?.getAttribute("aria-hidden")).toBeNull();
        // And it is the element holding the locked sentence, which is the reason the control is disabled.
        expect(target?.textContent).toBe("currencyLocked");
    });

    it("refreshes once on a successful change", async () => {
        // The success path: an unlocked read, a save that is accepted, and the page told to reload so
        // the new currency shows. Without the refresh the control would sit on the old code until the
        // next navigation, which is the kind of half-done write a reviewer should not have to spot.
        h.locked = false;
        render(<CurrencySetting groupId="g1" currency="USD" />);

        await waitFor(() => expect(select().disabled).toBe(false));

        h.locked = true;
        select().value = "EGP";
        select().dispatchEvent(new Event("change", { bubbles: true }));

        await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1));
        expect(h.rpc).toHaveBeenCalledWith("change_group_currency", { _group_id: "g1", _currency: "EGP" });
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("does not offer the control when the lock cannot be read", async () => {
        h.lockError = { code: "42501", message: "Not a member of this group" };
        render(<CurrencySetting groupId="g1" currency="USD" />);

        await waitFor(() => expect(select().disabled).toBe(true));
    });
});

describe("#466 a read that resolves after unmount does not write state", () => {
    it("skips the write when the effect that started it is cancelled", () => {
        // The guard the CI annotation's line needed. React 18 makes a post-unmount setState silent, so
        // there is no black-box symptom to assert on: the guard itself is the thing under test, and
        // removing the `if (isCancelled()) return;` line fails this case.
        const written: unknown[] = [];
        const set = (value: unknown) => written.push(value);

        setUnlessCancelled(() => true, set, "locked");
        expect(written).toEqual([]);

        setUnlessCancelled(() => false, set, "locked");
        expect(written).toEqual(["locked"]);
    });
});

describe("#435 the copy says what the rule is", () => {
    const catalogue = (locale: string) =>
        JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8")).groupSettings;

    it("names expenses and settlements, not expenses alone", () => {
        for (const locale of ["en", "ar"]) {
            const copy: string = catalogue(locale).currencyLocked;
            expect(copy, locale).toBeTruthy();
            if (locale === "en") {
                expect(copy.toLowerCase()).toContain("settlements");
            } else {
                expect(copy).toContain("تسويات");
            }
        }
    });

    it("does not describe the lock as permanent", () => {
        const copy: string = catalogue("en").currencyLocked;
        expect(copy.toLowerCase()).not.toContain("permanent");
        expect(copy.toLowerCase()).not.toContain("cannot be changed");
        expect(copy.toLowerCase()).toContain("opens again");
    });

    it("has the Arabic keys, in Arabic, rather than falling back to English", () => {
        const ar = catalogue("ar");
        const en = catalogue("en");
        for (const key of ["currencyTitle", "currencyHelp", "currencyLocked", "currencyLockedRace", "currencyError", "currencyReadOnly", "currencyChecking", "currencyUnknown"]) {
            expect(ar[key], key).toBeTruthy();
            expect(ar[key], key).not.toBe(en[key]);
            expect(/[\u0600-\u06FF]/.test(ar[key]), key).toBe(true);
        }
    });
});
