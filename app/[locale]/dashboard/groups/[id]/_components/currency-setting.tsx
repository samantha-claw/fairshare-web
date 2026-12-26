"use client";

// #435: the app half of the currency lock. The database decides whether a group's currency may change
// - `group_currency_locked` is the read the migration added for exactly this control - so the UI asks
// it rather than counting rows the page happens to have, which is how a stale count ends up offering an
// action the trigger will refuse.
//
// The rule is current state, not history: the lock holds while the group has any expenses OR any
// settlements, and deleting the last one re-opens the change. The copy says that, because "has
// expenses" is the wrong description of it and a group holding only a pending settlement is locked.
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { CURRENCIES } from "@/lib/currencies";
import { isArchivedGroupRefusal } from "@/lib/group-archive";

/** The guard's refusal code, raised by `change_group_currency` when a row lands between read and write. */
const LOCKED_CODE = "P0254";

/**
 * Write state only while the effect that started the work is still live. The read below is an await in a
 * mount effect, so it can resolve after the component is gone - and then any setState writes into a
 * torn-down tree, which is the line CI named (#466). Checked before every post-await write, not only
 * the first.
 */
export function setUnlessCancelled<T>(
    isCancelled: () => boolean,
    set: (value: T) => void,
    value: T
): void {
    if (isCancelled()) return;
    set(value);
}

interface CurrencySettingProps {
    groupId: string;
    currency: string;
    /**
     * Called once a change is accepted, so the page that owns the group re-reads it. #472: that page is a
     * client component (`useGroupData`), so `router.refresh()` re-renders server components and leaves
     * the header and this select on the old code. Only the hook's own refetch updates what is on screen.
     */
    onChanged?: () => void;
}

export function CurrencySetting({ groupId, currency, onChanged }: CurrencySettingProps) {
    const t = useTranslations("groupSettings");
    // Four states, because "disabled" has three different reasons and the sentence has to match the
    // one that applies: still checking, open, locked by the database, or unknown because the read (or
    // the client behind it) failed. Reusing the locked sentence for "unknown" would assert a database
    // state we never observed; the generic help would invite an action the control will not accept.
    const [lockState, setLockState] = useState<"checking" | "open" | "locked" | "unknown">("checking");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // #471: the flag lives on the component, not in a parameter. It used to be an optional argument
    // defaulting to `() => false`, which made the unsafe call the one you got by typing the least: the
    // mount effect passed a real flag, and the two reads `handleChange` starts inherited "never
    // cancelled" and wrote into state unconditionally. Now every call site is guarded by construction
    // and no caller can opt out by omission.
    const cancelledRef = useRef(false);

    // The flag is checked before every post-await write, not only the first: the read can resolve after
    // the component is gone, and then any setState here writes into a torn-down tree. That is the line
    // CI names (`setLocked` in the error branch) and it is why the write is guarded rather than the
    // promise being ignored.
    const readLock = useCallback(async () => {
        const isCancelled = () => cancelledRef.current;
        try {
            const supabase = createClient();
            const { data, error: readError } = await supabase.rpc("group_currency_locked", {
                _group_id: groupId,
            });
            if (isCancelled()) return null;
            if (readError) {
                setUnlessCancelled(isCancelled, setLockState, "unknown");
                return null;
            }
            const isLocked = Boolean(data);
            setUnlessCancelled(isCancelled, setLockState, isLocked ? "locked" : "open");
            return isLocked;
        } catch {
            // A client that cannot be constructed is the same answer as a read that fails: the lock is
            // unknown, so the control stays disabled. It is caught rather than thrown because this runs
            // in a mount effect, where an exception escapes as an unhandled rejection.
            setUnlessCancelled(isCancelled, setLockState, "unknown");
            return null;
        }
    }, [groupId]);

    useEffect(() => {
        // Reset on mount: a re-run of this effect (or a remount of the same instance) must not inherit
        // a flag the previous cleanup set.
        cancelledRef.current = false;
        void readLock();
        return () => {
            cancelledRef.current = true;
        };
    }, [readLock]);

    const handleChange = async (next: string) => {
        if (next === currency) return;
        setSaving(true);
        setError(null);

        let saveError: { code?: string; message?: string } | null = null;
        try {
            const supabase = createClient();
            ({ error: saveError } = await supabase.rpc("change_group_currency", {
                _group_id: groupId,
                _currency: next,
            }));
        } catch {
            saveError = { message: "client unavailable" };
        }
        setSaving(false);

        if (saveError) {
            const code = (saveError as { code?: string }).code ?? "";
            const refused = code === LOCKED_CODE || (saveError.message ?? "").includes(LOCKED_CODE);
            // #477: an archive that landed between the read and the write is its own answer. Without
            // this branch the refusal falls to `currencyError`, which names no reason at all.
            if (isArchivedGroupRefusal(saveError)) {
                setError(t("archivedReadOnly"));
                return;
            }
            setError(refused ? t("currencyLockedRace") : t("currencyError"));
            // The refusal means a row exists that the read had not seen: re-read so the control settles
            // into the disabled state instead of inviting the same refusal again.
            if (refused) await readLock();
            return;
        }

        await readLock();
        // #582: the read above returns early once this component is gone, and the notify has to consult
        // the same flag. It is a call into the page that owned the control, made on behalf of a control
        // that is no longer on screen - wasted while the page outlives it, a write into a torn-down tree
        // the day a surface unmounts with it.
        if (cancelledRef.current) return;
        // #472: the page owns the group row, so it is the one that has to re-read it. Refreshing the
        // router here re-rendered server components this page does not use and left the screen stale.
        onChanged?.();
    };

    const disabled = lockState !== "open" || saving;

    const sentence =
        lockState === "locked"
            ? t("currencyLocked")
            : lockState === "open"
            ? t("currencyHelp")
            : lockState === "unknown"
            ? t("currencyUnknown")
            : t("currencyChecking");

    return (
        <div className="mb-6 rounded-xl border border-border bg-surface-2 p-5">
            <label htmlFor="group-currency" className="mb-1 block text-sm font-bold text-text-primary">
                {t("currencyTitle")}
            </label>
            {/* The sentence that says why the control is disabled is the one the field is described
                by, rather than a hidden copy of the title. */}
            <p id="group-currency-help" className="mb-3 text-xs text-text-secondary">
                {sentence}
            </p>
            <select
                id="group-currency"
                value={currency}
                disabled={disabled}
                aria-describedby="group-currency-help"
                onChange={(event) => void handleChange(event.target.value)}
                className="w-full rounded-lg border border-border bg-surface p-2.5 text-sm text-text-primary focus:border-text-primary focus:outline-none focus:ring-1 focus:ring-text-primary disabled:cursor-not-allowed disabled:opacity-60"
            >
                {CURRENCIES.map((option) => (
                    <option key={option.code} value={option.code}>
                        {option.code} · {option.label}
                    </option>
                ))}
            </select>
            {error ? (
                <p role="alert" className="mt-2 text-xs font-medium text-negative">
                    {error}
                </p>
            ) : null}
        </div>
    );
}
