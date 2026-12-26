"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Button } from "@/components/ui/button";
import { useCreateGroup } from "@/hooks/use-create-group";
import { createGroupErrorLabel } from "@/lib/groups/create-group-error";
import type { Currency } from "@/lib/currencies";
import { GROUP_NAME_MAX_LENGTH, GROUP_DESCRIPTION_MAX_LENGTH, countCharacters, pasteGuard } from "@/lib/validations";
import { Spinner } from "@/components/ui/spinner";
import { Avatar } from "@/components/ui/avatar";
import {
  Users,
  Type,
  FileText,
  ArrowLeft,
  Check,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Search,
  UserPlus,
  Coins,
  ChevronDown,
  X,
} from "lucide-react";
import { useState, useRef, useId, useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Popover } from "radix-ui";

// ==========================================
// 🔧 HELPERS
// ==========================================

// ==========================================
// 🎨 SKELETON
// ==========================================

function CreateGroupSkeleton() {
  return (
    <div className="min-h-screen bg-surface-2">
      <div className="mx-auto max-w-2xl animate-pulse px-4 py-8 sm:px-6">
        <div className="mb-8 h-6 w-48 rounded-lg bg-border" />
        <div className="rounded-3xl border border-border bg-surface p-8 shadow-sm">
          <div className="space-y-6">
            <div className="h-12 rounded-2xl bg-surface-2" />
            <div className="h-12 rounded-2xl bg-surface-2" />
            <div className="h-24 rounded-2xl bg-surface-2" />
            <div className="h-40 rounded-2xl bg-surface-2" />
          </div>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 🎨 CURRENCY DROPDOWN
// ==========================================

interface CurrencyDropdownProps {
  // Read-only because it is the app's single pinned list (#391), not a copy the dropdown may edit.
  currencies: readonly Currency[];
  selected: string;
  selectedCurrency: Currency;
  onSelect: (code: string) => void;
  error?: string;
}

function CurrencyDropdown({
  currencies,
  selected,
  selectedCurrency,
  onSelect,
  error,
}: CurrencyDropdownProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const t = useTranslations();
  const locale = useLocale();
  const searchRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  // The twenty names in CURRENCIES are English. Reading them from the runtime's own CLDR data
  // gives every locale a real name without forty hand-written catalog entries, and the English
  // label stays as the fallback for a runtime that cannot build a DisplayNames.
  const displayNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "currency" });
    } catch {
      return null;
    }
  }, [locale]);

  const labelFor = (currency: { code: string; label: string }) =>
    displayNames?.of(currency.code) ?? currency.label;

  const filtered = currencies.filter((c) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      c.code.toLowerCase().includes(q) ||
      labelFor(c).toLowerCase().includes(q)
    );
  });

  // Opening starts the highlight on the currency already chosen; closing drops the query so the
  // next open shows the whole list again.
  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      const index = currencies.findIndex((c) => c.code === selected);
      setActiveIndex(index < 0 ? 0 : index);
    } else {
      setSearch("");
    }
  }

  function choose(code: string) {
    onSelect(code);
    setOpen(false);
    setSearch("");
  }

  // The list is a listbox the search field drives, so focus never leaves the field: arrows move
  // aria-activedescendant and Enter takes the highlighted option.
  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) =>
        Math.min(filtered.length - 1, Math.max(0, current + step))
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const choice = filtered[activeIndex];
      if (choice) choose(choice.code);
    }
  }

  const activeOption = filtered[activeIndex];

  return (
    <div className="relative">
      <label className="mb-2 flex items-center gap-1.5">
        <span className="text-sm font-semibold text-text-primary">
          {t('groups.groupCurrency')}
        </span>
      </label>

      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-haspopup="listbox"
            onKeyDown={(event) => {
              // A native button turns Enter and Space into a click, but the popover's open state
              // is driven from pointer events, so the keyboard path is spelled out rather than
              // assumed. preventDefault stops the click from toggling it straight back shut.
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                // The same open path the pointer takes, so the highlight starts on the currency
                // already chosen rather than on the first row: a keyboard user who opens and
                // presses Enter again must confirm what the trigger shows, not replace it.
                if (!open) handleOpenChange(true);
              }
            }}
            className={`flex w-full items-center gap-3 rounded-2xl border bg-surface-2/50 px-4 py-3 text-start text-sm transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 ${
              error
                ? "border-negative focus:border-negative focus:ring-negative"
                : open
                  ? "border-border-2 bg-surface ring-2 ring-border"
                  : "border-border hover:border-border-2 focus:border-text-secondary focus:ring-text-secondary"
            }`}
          >
            <div className="flex-1">
              <p className="font-semibold text-text-primary">{selectedCurrency.code}</p>
              <p className="text-xs text-text-secondary">{labelFor(selectedCurrency)}</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-surface-2 px-2 py-0.5 text-xs font-medium text-text-secondary">
                {selectedCurrency.symbol}
              </span>
              <ChevronDown
                className={`h-4 w-4 text-text-secondary transition-transform duration-200 ${
                  open ? "rotate-180" : ""
                }`}
              />
            </div>
          </button>
        </Popover.Trigger>

        {/* Portalled so the list paints above the fixed bottom bar instead of behind it, and
            Radix flips it above the trigger when the space below runs out. */}
        <Popover.Portal>
          <Popover.Content
            sideOffset={8}
            align="start"
            collisionPadding={12}
            className="z-[60] flex max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xl outline-none"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              searchRef.current?.focus();
            }}
          >
            <div className="border-b border-border p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                <input
                  ref={searchRef}
                  type="text"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listboxId}
                  aria-autocomplete="list"
                  aria-activedescendant={
                    activeOption ? `${listboxId}-${activeOption.code}` : undefined
                  }
                  value={search}
                  onChange={(ev) => {
                    setSearch(ev.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={t('groups.searchCurrenciesPlaceholder')}
                  className="w-full rounded-xl border border-border bg-surface-2 py-2 ps-9 pe-3 text-sm text-text-primary placeholder:text-text-secondary focus:border-text-secondary focus:bg-surface focus:outline-none focus:ring-2 focus:ring-text-secondary"
                />
              </div>
            </div>

            <div
              id={listboxId}
              role="listbox"
              aria-label={t('groups.groupCurrency')}
              className="min-h-0 flex-1 overflow-y-auto p-2"
            >
              {filtered.length === 0 ? (
                <p className="px-3 py-4 text-center text-sm text-text-secondary">
                  {t('groups.noCurrenciesFound')}
                </p>
              ) : (
                filtered.map((c, index) => {
                  const isSelected = c.code === selected;
                  const isActive = index === activeIndex;
                  return (
                    <button
                      key={c.code}
                      id={`${listboxId}-${c.code}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      tabIndex={-1}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => choose(c.code)}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start transition-all duration-150 ${
                        isActive || isSelected
                          ? "bg-surface-2"
                          : "hover:bg-surface-2"
                      }`}
                    >
                      <div className="flex-1">
                        <p className="text-sm font-medium text-text-primary">
                          {c.code}
                        </p>
                        <p className="text-xs text-text-secondary">{labelFor(c)}</p>
                      </div>
                      <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-medium text-text-secondary">
                        {c.symbol}
                      </span>
                      {isSelected && (
                        <CheckCircle2 className="h-4 w-4 text-text-primary" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {error && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-text-danger">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
}

// ==========================================
// 🎨 FRIEND CARD
// ==========================================

interface FriendCardProps {
  friend: {
    id: string;
    display_name: string;
    username: string;
    avatar_url: string;
  };
  isSelected: boolean;
  onToggle: () => void;
}

function FriendCard({ friend, isSelected, onToggle }: FriendCardProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isSelected}
      className={`group relative flex flex-col items-center gap-2 rounded-2xl border-2 p-4 transition-all duration-200 ${
        isSelected
          ? "border-positive bg-positive-bg"
          : "border-transparent bg-surface-2/50 hover:border-border hover:bg-surface hover:shadow-sm"
      }`}
    >
      {/* Selection indicator */}
      <div
        className={`absolute -end-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full transition-all duration-200 ${
          isSelected
            ? "scale-100 bg-positive"
            : "scale-0 bg-border-2"
        }`}
      >
        <Check className="h-3.5 w-3.5 text-surface" />
      </div>

      {/* Avatar */}
      <div
        className={`relative rounded-full p-0.5 transition-all duration-200 ${
          isSelected
            ? "ring-2 ring-positive ring-offset-2"
            : "ring-2 ring-transparent group-hover:ring-border-2 group-hover:ring-offset-1"
        }`}
      >
        <Avatar
          src={friend.avatar_url.trim() || undefined}
          name={friend.display_name}
          size="xl"
        />
      </div>

      {/* Name */}
      <div className="w-full text-center">
        <p
          className={`truncate text-xs font-semibold transition-colors ${
            isSelected ? "text-text-primary" : "text-text-primary"
          }`}
        >
          <bdi>{friend.display_name}</bdi>
        </p>
        <p className="truncate text-[10px] text-text-secondary transition-colors">
          <bdi dir="ltr">@{friend.username}</bdi>
        </p>
      </div>
    </button>
  );
}

// ==========================================
// 🎨 MAIN PAGE
// ==========================================

export default function CreateGroupPage() {
  const t = useTranslations();
  const g = useCreateGroup();

  // #40 — the hook hands back codes for the two creation failures, so the sentence follows the
  // locale. Anything else on this slot is a provider message and is shown as it came.
  const generalError = g.errors.general
    ? createGroupErrorLabel(g.errors.general, t)
    : undefined;

  // #633: the over-length state, stated before Save rather than after it. The bound and the count are
  // the schema's own - `createGroupSchema` trims and then `.max()`, and `countCharacters` counts code
  // points the way `char_length` does - so this agrees with the message Save would produce, and says it
  // while the reader is still typing. `describedBy` keeps the field's description list in one place, so
  // the counter is always announced and an error joins it only when there is one.
  const nameTooLong = countCharacters(g.name.trim()) > GROUP_NAME_MAX_LENGTH;
  const descriptionTooLong = countCharacters(g.description.trim()) > GROUP_DESCRIPTION_MAX_LENGTH;
  const describedBy = (ids: (string | null)[]) => ids.filter(Boolean).join(" ") || undefined;

  if (g.loading) return <CreateGroupSkeleton />;

  return (
    <div className="min-h-screen bg-surface-2">
      <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
        {/* ── Main Form Card ───────────────────────── */}
        {/* #648: `overflow-clip`, not `overflow-hidden`. Both clip the decorative circles, but
            `hidden` leaves the card a scroll container - scrollWidth 702 against clientWidth 622 at
            1280 - so the browser scrolls it into view when a field inside gets focus and the card
            slides 80px sideways. `clip` clips without creating a scroll container, which is the whole
            difference here; the circles and the rounded corners look the same. */}
        <div className="relative overflow-clip rounded-3xl border border-border bg-surface shadow-sm">
          <div className="absolute -end-20 -top-20 h-56 w-56 rounded-full bg-gradient-to-br from-surface-2/50 to-border/30 blur-3xl" />
          <div className="absolute -bottom-16 -start-16 h-40 w-40 rounded-full bg-gradient-to-tr from-surface-2/30 to-border/20 blur-2xl" />

          {/* Header Banner */}
          <div className="relative bg-text-primary px-8 pb-8 pt-8">
            {/* Decorative */}
            <div className="absolute -end-8 -top-8 h-32 w-32 rounded-full bg-surface/10 blur-xl" />
            <div className="absolute bottom-4 start-1/4 h-16 w-16 rounded-full bg-surface/10 blur-lg" />

            <div className="relative flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface/20 backdrop-blur-sm">
                <Sparkles className="h-5 w-5 text-surface" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-surface">
                  {t('groups.createTitle')}
                </h1>
                <p className="text-sm text-surface/80">
                  {t('groups.createSubtitle')}
                </p>
              </div>
            </div>
          </div>

          {/* Form */}
          <form
            onSubmit={g.handleSubmit}
            className="relative space-y-0 px-6 pb-8 pt-6 sm:px-8"
          >
            {/* General Error */}
            {g.errors.general && (
              <div className="mb-6 flex items-center gap-2 rounded-2xl border border-negative/40 bg-negative-bg px-4 py-3">
                <AlertCircle className="h-4 w-4 flex-shrink-0 text-negative" />
                <p role="alert" className="text-sm font-medium text-text-danger">
                  {generalError}
                </p>
              </div>
            )}

            <div className="space-y-5">
              {/* ── Group Name ────────────────────── */}
              <div>
                {/* #633: the counter is a sibling of the label, not a child of it. Inside the label it
                    became part of the field's accessible name - "Group Name 12/80" - which a screen reader
                    reads out and which changes on every keystroke. As a sibling wired through
                    `aria-describedby` it is still announced, once, as a description; the settings modal's
                    description field already did it that way. */}
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor="group-name" className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    {t('groups.groupNameLabel')}
                    {/* #633: the marker is decoration, and a marker inside the label becomes part of the
                        field's accessible name - "Group Name *". The requirement it stands for is carried
                        by `aria-required` on the field instead, which is what a screen reader reads. */}
                    <span className="text-text-secondary" aria-hidden="true">*</span>
                  </label>
                  {/* #297: the counter has no warning colour. It compared `length > maxLength` under a
                      `maxLength`, so the state could never fire from the keyboard, and the form's danger
                      colour already means "this field is in error" - it comes with `aria-invalid` and a
                      message under the field. Ruled: the count is information, so it stays plain.
                      #553: tertiary, not secondary - the profile page's counter is the same element and
                      sits beside a hint that is already tertiary, so this is the token the element uses
                      wherever it appears. */}
                  <span id="group-name-count" className="text-[10px] font-medium text-text-tertiary">
                    {/* #649: the count is of the trimmed value, because that is what `createGroupSchema`
                        measures (`.trim()` runs before `.max`) and what `create_group` stores
                        (`btrim`). Counting the raw state made three trailing spaces read `83/80` on a
                        name the schema accepts. */}
                    {countCharacters(g.name.trim())}/{GROUP_NAME_MAX_LENGTH}
                  </span>
                </div>
                <p id="group-name-hint" className="mb-2 text-xs text-text-secondary">
                  {t('groups.nameHint')}
                </p>
                <div className="relative">
                  <div className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2">
                    <Type
                      className={`h-4 w-4 ${
                        g.errors.name ? "text-negative" : "text-text-tertiary"
                      }`}
                    />
                  </div>
                  <input
                    id="group-name"
                    type="text"
                    value={g.name}
                    onChange={(ev) => g.setName(ev.target.value)}
                    placeholder={t('groups.groupNamePlaceholder')}
                    // #639: a paste guard, not the bound. HTML counts `maxLength` in UTF-16 code units
                    // while the bound is code points, so this number has to stay far above the worst
                    // case for a legal name - 80 code points is at most 160 units - and it must never
                    // be tightened toward the constant: at 80 the field refused the 41st emoji, which
                    // is the defect this field was changed to remove. The schema and `create_group` are
                    // the bound and both count code points.
                    maxLength={pasteGuard(GROUP_NAME_MAX_LENGTH)}
                    disabled={g.saving}
                    aria-required="true"
                    aria-invalid={g.errors.name || nameTooLong ? true : undefined}
                    aria-describedby={describedBy([
                      "group-name-hint",
                      g.errors.name ? "group-name-error" : null,
                      nameTooLong ? "group-name-toolong" : null,
                      "group-name-count",
                    ])}
                    className={`block w-full rounded-2xl border bg-surface-2/50 py-3 ps-11 pe-4 text-sm text-text-primary placeholder:text-text-secondary transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                      g.errors.name
                        ? "border-negative focus:border-negative focus:ring-negative"
                        : "border-border focus:border-text-secondary focus:ring-text-secondary"
                    }`}
                  />
                </div>
                {g.errors.name && (
                  <p
                    id="group-name-error"
                    role="alert"
                    className="mt-1.5 flex items-center gap-1 text-xs font-medium text-text-danger"
                  >
                    <AlertCircle className="h-3 w-3" />
                    {g.errors.name}
                  </p>
                )}
                {/* #633: the over-length state used to be invisible until Save. The counter keeps its
                    plain colour (#297 ruled that the count is information), and the state is stated the
                    way this form states every field error: `aria-invalid`, a message under the field,
                    and a submit button that does not pretend the form is ready. */}
                {nameTooLong && (
                  <p
                    id="group-name-toolong"
                    className="mt-1.5 flex items-center gap-1 text-xs font-medium text-negative"
                  >
                    <AlertCircle className="h-3 w-3" />
                    {t('groups.nameTooLong', { max: GROUP_NAME_MAX_LENGTH })}
                  </p>
                )}

              </div>

              {/* ── Description ───────────────────── */}
              <div>
                {/* #633: same as the name counter above - a sibling of the label, described by the field,
                    so the accessible name is "Description" and not "Description 519/500". */}
                <div className="mb-2 flex items-center justify-between">
                  <label htmlFor="group-description" className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    {t('groups.descriptionLabel')}
                  </label>
                  {/* #297: same as the name counter above - no warning colour, for the same reason.
                      #553: and tertiary, for the same reason as well. */}
                  <span id="group-description-count" className="text-[10px] font-medium text-text-tertiary">
                    {/* #649: trimmed, like the name counter and like the function, which stores
                        `nullif(btrim(...), '')`. Counting the raw value made 500 characters plus a
                        trailing space read `501/500` while the schema - now trimming too - accepts it. */}
                    {countCharacters(g.description.trim())}/{GROUP_DESCRIPTION_MAX_LENGTH}
                  </span>
                </div>
                {/* #633: above the field, like the name hint and like the settings modal. */}
                <p id="group-description-hint" className="mb-2 text-xs text-text-secondary">
                  {t('groups.descriptionHint')}
                </p>
                <div className="relative">
                  <div className="pointer-events-none absolute start-4 top-3.5">
                    <FileText
                      className={`h-4 w-4 ${
                        g.errors.description
                          ? "text-negative"
                          : "text-text-tertiary"
                      }`}
                    />
                  </div>
                  <textarea
                    id="group-description"
                    value={g.description}
                    onChange={(ev) => g.setDescription(ev.target.value)}
                    placeholder={t('groups.descriptionPlaceholder')}
                    rows={3}
                    // #635: a paste guard, not the bound. HTML counts `maxLength` in UTF-16 code
                    // units while the bound is code points, so this number has to stay far above the
                    // worst case for a legal value - 500 code points is at most 1000 units - and it
                    // must never be tightened toward 500: at 500 the attribute refused 250 astral
                    // characters, which is the defect this field was changed to remove. The schema and
                    // the function are the bound and both count code points; this only stops an
                    // unbounded paste sitting in the field until save.
                    maxLength={pasteGuard(GROUP_DESCRIPTION_MAX_LENGTH)}

                    disabled={g.saving}
                    aria-invalid={g.errors.description || descriptionTooLong ? true : undefined}
                    aria-describedby={describedBy([
                      "group-description-hint",
                      g.errors.description ? "group-description-error" : null,
                      descriptionTooLong ? "group-description-toolong" : null,
                      "group-description-count",
                    ])}
                    className={`block w-full resize-none rounded-2xl border bg-surface-2/50 py-3 ps-11 pe-4 text-sm text-text-primary placeholder:text-text-secondary transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                      g.errors.description
                        ? "border-negative focus:border-negative focus:ring-negative"
                        : "border-border focus:border-text-secondary focus:ring-text-secondary"
                    }`}
                  />
                </div>
                {g.errors.description && (
                  <p
                    id="group-description-error"
                    role="alert"
                    className="mt-1.5 flex items-center gap-1 text-xs font-medium text-text-danger"
                  >
                    <AlertCircle className="h-3 w-3" />
                    {g.errors.description}
                  </p>
                )}
                {descriptionTooLong && (
                  <p
                    id="group-description-toolong"
                    className="mt-1.5 flex items-center gap-1 text-xs font-medium text-negative"
                  >
                    <AlertCircle className="h-3 w-3" />
                    {t('groups.descriptionTooLong', { max: GROUP_DESCRIPTION_MAX_LENGTH })}
                  </p>
                )}

              </div>

              {/* ── Currency Selector ─────────────── */}
              <CurrencyDropdown
                currencies={g.currencies}
                selected={g.currency}
                selectedCurrency={g.selectedCurrency}
                onSelect={g.setCurrency}
                error={g.errors.currency}
              />

              {/* ── Divider ──────────────────────── */}
              <div className="border-t border-border" />

              {/* ── Friend Selection ─────────────── */}
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface-2">
                      <UserPlus className="h-3.5 w-3.5 text-text-primary" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-text-primary">
                        {t('groups.addFriends')}
                      </h3>
                      <p className="text-xs text-text-secondary">
                        {g.selectedFriendIds.length > 0
                          ? `${g.selectedFriendIds.length} ${t('common.selected')}`
                          : t('groups.addFriendsHint')}
                      </p>
                    </div>
                  </div>

                  {/* Select / Deselect All */}
                  {g.friends.length > 0 && (
                    <div className="flex gap-1">
                      {g.selectedFriendIds.length < g.friends.length ? (
                        <button
                          type="button"
                          onClick={g.selectAllFriends}
                          disabled={g.saving}
                          className="rounded-lg px-2 py-1 text-[10px] font-semibold text-text-primary transition-all hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {t('common.selectAll')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={g.deselectAllFriends}
                          disabled={g.saving}
                          className="rounded-lg px-2 py-1 text-[10px] font-semibold text-text-secondary transition-all hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {t('common.deselectAll')}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Selected pills */}
                {g.selectedFriendIds.length > 0 && (
                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {g.selectedFriendIds.map((id) => {
                      const friend = g.friends.find((f) => f.id === id);
                      if (!friend) return null;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => g.toggleFriend(id)}
                          disabled={g.saving}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 py-1 ps-1 pe-2.5 text-xs font-medium text-text-primary transition-all hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {/* Decorative: the friend's name is the next node in this chip, so the
                              avatar is hidden from screen readers to avoid announcing it twice. */}
                          <span aria-hidden="true">
                            <Avatar
                              src={friend.avatar_url.trim() || undefined}
                              name={friend.display_name}
                              size="xs"
                            />
                          </span>
                          <bdi>{friend.display_name}</bdi>
                          <X className="h-3 w-3 text-text-secondary" />
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Search friends */}
                {g.friends.length > 4 && (
                  <div className="relative mb-3">
                    <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" />
                    <input
                      type="text"
                      value={g.friendSearch}
                      onChange={(ev) => g.setFriendSearch(ev.target.value)}
                      placeholder={t('groups.searchFriendsPlaceholder')}
                      disabled={g.saving}
                      className="w-full rounded-xl border border-border bg-surface-2/50 py-2.5 ps-10 pe-4 text-sm text-text-primary placeholder:text-text-secondary transition-all focus:border-text-secondary focus:bg-surface focus:outline-none focus:ring-2 focus:ring-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </div>
                )}

                {/* Friends Grid */}
                {g.friends.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border bg-surface-2/50 px-6 py-8 text-center">
                    <Users className="mx-auto mb-2 h-8 w-8 text-text-tertiary" />
                    <p className="text-sm font-medium text-text-secondary">
                      {t('groups.noFriendsYet')}
                    </p>
                    <p className="mt-1 text-xs text-text-secondary">
                      {t('groups.noFriendsHint')}
                    </p>
                  </div>
                ) : g.filteredFriends.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border bg-surface-2/50 px-6 py-6 text-center">
                    <Search className="mx-auto mb-2 h-6 w-6 text-text-tertiary" />
                    <p className="text-sm text-text-secondary">
                      {t('groups.noFriendsMatch', { search: g.friendSearch })}
                    </p>
                  </div>
                ) : (
                  <div className={`grid grid-cols-3 gap-2 sm:grid-cols-4 ${g.saving ? "pointer-events-none opacity-60" : ""}`}>
                    {g.filteredFriends.map((friend) => (
                      <FriendCard
                        key={friend.id}
                        friend={friend}
                        isSelected={g.selectedFriendIds.includes(friend.id)}
                        onToggle={() => g.toggleFriend(friend.id)}
                      />
                    ))}
                  </div>
                )}

                {g.errors.friends && (
                  <p
                    role="alert"
                    className="mt-2 flex items-center gap-1 text-xs font-medium text-text-danger"
                  >
                    <AlertCircle className="h-3 w-3" />
                    {g.errors.friends}
                  </p>
                )}
              </div>
            </div>

            {/* ── Divider ────────────────────────── */}
            <div className="my-6 border-t border-border" />

            {/* ── Summary Note ───────────────────── */}
            <div className="mb-6 flex items-start gap-2.5 rounded-2xl border border-border bg-surface-2/50 px-4 py-3">
              <Coins className="mt-0.5 h-4 w-4 flex-shrink-0 text-text-primary" />
              <p className="text-xs leading-relaxed text-text-primary">
                {t('groups.summaryNotePrefix', {
                  currency: `${g.selectedCurrency.code} (${g.selectedCurrency.symbol})`,
                })}{' '}
                {t('groups.friendsAdded', {
                  count: g.selectedFriendIds.length,
                  countText: String(g.selectedFriendIds.length),
                })}
              </p>
            </div>

            {/* ── Action Buttons ─────────────────── */}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
              {/* Left: Cancel */}
              <Button variant="secondary" type="button" onClick={g.handleCancel} disabled={g.saving}>
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                {t('common.cancel')}
              </Button>

              {/* Right: Create */}
              <Button
                variant="primary"
                type="submit"
                loading={g.saving}
                disabled={g.saving || nameTooLong || descriptionTooLong}
              >
                {g.saving ? (
                  <>
                    <Spinner className="h-4 w-4" />
                    {t('groups.creating')}
                  </>
                ) : (
                  <>
                    <Users className="h-4 w-4" />
                    {t('groups.createButton')}
                  </>
                )}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}