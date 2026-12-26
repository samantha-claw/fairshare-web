"use client";

// #576: the app half of the description edit. The database half shipped as #628:
// `public.update_group_description(_group_id uuid, _description text)` is SECURITY DEFINER,
// owner-only, and normalises with `nullif(btrim(coalesce(_description, '')), '')` - the same
// expression `create_group` uses - so clearing the field stores NULL.
//
// THREE PROPERTIES OF THAT FUNCTION SHAPE THIS FORM, and each one is a way the form could lie:
//
// 1. It returns void. The client reports that as `data: null` with no error, so "nothing came back"
//    is success, not failure. Reading the empty result as an error would refuse a save that landed.
// 2. The no-op path looks the same from here. A value equal to the stored one returns before writing
//    anything and writes no activity row, which is also `data: null` with no error - a successful
//    save of the value the group already has.
// 3. Its refusals are matched by message, not by code. 23514 is the generic CHECK-violation code on
//    this database and `group_name_length` raises it too, so matching the code would report an
//    unrelated failure as "description too long". The sentences are the only reliable thing to match.
//
// The bound is `GROUP_DESCRIPTION_MAX_LENGTH` in `lib/validations.ts`, which reads the same number as
// the function's `c_description_max`, `createGroupSchema`'s `.max(...)` and the
// `group_description_length` CHECK. #633 rebased onto #635/#643/#651: this file declared its own
// local copy of that number and counted `draft.length`, so it was a second copy of a bound the create
// form had already centralised, counted in UTF-16 units - 300 emoji read as 600/500 on a field the
// function accepts at 300. The form does not pre-empt the bound: the counter says where the text
// stands and the refusal names the limit.
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { isArchivedGroupRefusal } from "@/lib/group-archive";
// The same guard the currency control uses, imported rather than copied: two copies of a cancellation
// predicate is how one of them drifts, and this repo has already fixed that shape three times
// (#466, #471, #582).
import { setUnlessCancelled } from "./currency-setting";
import { GROUP_DESCRIPTION_MAX_LENGTH, countCharacters, pasteGuard } from "@/lib/validations";

/**
 * The function's own sentences, matched as text because its SQLSTATE is shared with other CHECKs.
 * Lower-cased here and lower-cased again before the comparison, so a message that arrives with a
 * different first letter still reads as the refusal it is.
 */
const TOO_LONG_MESSAGE = "group description is too long";
const OWNER_ONLY_MESSAGE = "only the group owner can change its description";

interface DescriptionSettingProps {
    groupId: string;
    /** The stored description, or null when the group has none. The page owns this row. */
    description: string | null;
    /**
     * Called once the function has accepted the value, so the page re-reads the group. The page is
     * what renders the description in the group header (#474), and it is a client component, so only
     * its own refetch updates what is on screen (#472's shape).
     */
    onChanged?: () => void;
}

export function DescriptionSetting({ groupId, description, onChanged }: DescriptionSettingProps) {
    const t = useTranslations("groupSettings");
    // #576: the label, hint and placeholder are the create form's words. A second English sentence
    // for the same field is how the two surfaces start describing the same column differently.
    const tGroups = useTranslations("groups");
    // The page's copy is the truth. After a save it re-reads, and the re-read carries what the
    // function kept - trimmed, or empty when cleared - so the field follows it rather than holding
    // on to the raw text that was typed.
    const [draft, setDraft] = useState(description ?? "");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);

    // #633: the over-length state, before Save rather than after it. `countCharacters` counts code
    // points and the draft is trimmed first, because `update_group_description` stores
    // `nullif(btrim(...), '')` - so this agrees with the refusal the function would return, and says it
    // while the reader is still typing instead of after they press the button.
    const tooLong = countCharacters(draft.trim()) > GROUP_DESCRIPTION_MAX_LENGTH;

    // The save is an await, so it can resolve after the modal has closed - and then a setState here
    // writes into a torn-down tree, which React 18 makes silent rather than loud (#471: a test that
    // only asserts "does not throw" proves nothing about this). The flag lives on the component
    // rather than arriving as an optional parameter, so no call site can opt out by omission, and it
    // is checked before every post-await write and before the notify (#582).
    const cancelledRef = useRef(false);

    useEffect(() => {
        // Reset on mount. This effect also re-runs when the page re-reads and hands down a new
        // description, so without the reset the cleanup's `true` would survive into the next run and
        // every later save would return early - a worse defect than the one the guard fixes.
        cancelledRef.current = false;
        setDraft(description ?? "");
        return () => {
            cancelledRef.current = true;
        };
    }, [description]);

    const sentenceFor = (message: string | undefined): string => {
        const text = (message ?? "").toLowerCase();
        if (text.includes(TOO_LONG_MESSAGE)) {
            return tGroups("descriptionTooLong", { max: GROUP_DESCRIPTION_MAX_LENGTH });
        }
        if (text.includes(OWNER_ONLY_MESSAGE)) return t("descriptionOwnerOnly");
        return t("descriptionError");
    };

    const handleSave = async () => {
        if (saving) return;
        const isCancelled = () => cancelledRef.current;
        setSaving(true);
        setError(null);
        setSaved(false);

        let failure: { code?: string | null; message?: string } | null = null;
        try {
            const supabase = createClient();
            const { error: saveError } = await supabase.rpc("update_group_description", {
                _group_id: groupId,
                _description: draft,
            });
            failure = saveError ?? null;
        } catch {
            // A client that cannot be constructed is the same answer as a refusal we cannot read.
            failure = { message: "client unavailable" };
        }
        setUnlessCancelled(isCancelled, setSaving, false);

        if (failure) {
            // A refusal names one attempt, so it sits beside the control that produced it rather
            // than in a toast that disappears mid-sentence (#473/#485's shape).
            //
            // #477: the archived-group refusal is not the CHECK-violation sentence `sentenceFor`
            // matches by message, so it would otherwise land on the generic copy.
            if (isArchivedGroupRefusal(failure)) {
                setUnlessCancelled(isCancelled, setError, t("archivedReadOnly"));
                return;
            }
            setUnlessCancelled(isCancelled, setError, sentenceFor(failure.message));
            return;
        }

        // A void return is success, including the no-op when the stored value was already this one.
        setUnlessCancelled(isCancelled, setSaved, true);
        // #582: the notify is a call into the page that owns the group row, made on behalf of a
        // control that may no longer be on screen. It consults the same flag the writes above do.
        if (isCancelled()) return;
        onChanged?.();
    };

    return (
        <div className="mb-6 rounded-xl border border-border bg-surface-2 p-5">
            <div className="mb-1 flex items-center justify-between gap-2">
                <label
                    htmlFor="group-description-edit"
                    className="text-sm font-bold text-text-primary"
                >
                    {tGroups("descriptionLabel")}
                </label>
                {/* #576: the count is described-by the field rather than inside its label, so the
                    field's accessible name stays "Description" instead of "Description 12/500".

                    #633: counted with `countCharacters`, the way `char_length` counts, so the number
                    shown is the number the function will accept or refuse - `draft.length` reported
                    the limit at half the length for anything outside the basic plane. The value is
                    trimmed first because the function stores `nullif(btrim(...), '')`: 500 characters
                    followed by a space is 500 characters as far as this column is concerned. */}
                <span
                    id="group-description-edit-count"
                    className="text-[10px] font-medium text-text-tertiary"
                >
                    {countCharacters(draft.trim())}/{GROUP_DESCRIPTION_MAX_LENGTH}
                </span>
            </div>
            <p id="group-description-edit-help" className="mb-3 text-xs text-text-secondary">
                {tGroups("descriptionHint")}
            </p>
            <textarea
                id="group-description-edit"
                value={draft}
                onChange={(event) => {
                    setDraft(event.target.value);
                    // Editing starts a new attempt: the sentence on screen described the last one.
                    setError(null);
                    setSaved(false);
                }}
                placeholder={tGroups("descriptionPlaceholder")}
                rows={3}
                // #655: the same guard the create form carries, at the same value - `pasteGuard` of the
                // shared bound, not a literal and not a second copy of the multiple.
                //
                // The cap and the counter are in different units on purpose. `maxlength` is counted in
                // UTF-16 units, the counter and the function count code points, and a code point is at
                // most two units - so 500 code points is at most 1000 units, and a cap at 4000 cannot
                // refuse a legal description. What it stops is the absurd paste: without it the field
                // accepts a string of any length and the refusal only arrives at save time.
                maxLength={pasteGuard(GROUP_DESCRIPTION_MAX_LENGTH)}
                disabled={saving}
                aria-invalid={tooLong || error ? true : undefined}
                aria-describedby={
                    tooLong
                        ? "group-description-edit-help group-description-edit-count group-description-edit-toolong"
                        : "group-description-edit-help group-description-edit-count"
                }
                className="block w-full resize-none rounded-lg border border-border bg-surface p-2.5 text-sm text-text-primary placeholder:text-text-tertiary focus:border-text-primary focus:outline-none focus:ring-1 focus:ring-text-primary disabled:cursor-not-allowed disabled:opacity-60"
            />
            {/* #633: the same sentence the create form shows, from the same key, and the same treatment
                the form gives every field error - `aria-invalid` above, a message here, and a button that
                stays disabled until the value is inside the bound. The counter keeps its plain colour:
                #297 ruled that the count is information, and the error is stated once, here. */}
            {tooLong && (
                <p
                    id="group-description-edit-toolong"
                    className="mt-2 text-xs font-medium text-negative"
                >
                    {tGroups("descriptionTooLong", { max: GROUP_DESCRIPTION_MAX_LENGTH })}
                </p>
            )}
            <Button
                variant="primary"
                size="sm"
                className="mt-3 w-full"
                onClick={() => void handleSave()}
                loading={saving}
                disabled={saving || tooLong}
            >
                {saving ? t("descriptionSaving") : t("descriptionSave")}
            </Button>
            {error ? (
                <p role="alert" className="mt-2 text-xs font-medium text-negative">
                    {error}
                </p>
            ) : null}
            {!error && saved ? (
                <p role="status" className="mt-2 text-xs font-medium text-text-secondary">
                    {t("descriptionSaved")}
                </p>
            ) : null}
        </div>
    );
}
