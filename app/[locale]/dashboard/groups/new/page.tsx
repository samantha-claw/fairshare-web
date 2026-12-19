"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Button } from "@/components/ui/button";
import { useCreateGroup } from "@/hooks/use-create-group";
import { createGroupErrorLabel } from "@/lib/groups/create-group-error";
import { GROUP_NAME_MAX_LENGTH } from "@/lib/validations";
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
import { useState, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";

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
  currencies: { code: string; label: string; symbol: string; flag: string }[];
  selected: string;
  selectedCurrency: { code: string; label: string; symbol: string; flag: string };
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
  const t = useTranslations();
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
        setSearch("");
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filtered = currencies.filter((c) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      c.code.toLowerCase().includes(q) ||
      c.label.toLowerCase().includes(q)
    );
  });

  return (
    <div className="relative" ref={dropdownRef}>
      <label className="mb-2 flex items-center gap-1.5">
        <span className="text-sm font-semibold text-text-primary">
          {t('groups.groupCurrency')}
        </span>
      </label>

      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
          setSearch("");
        }}
        className={`flex w-full items-center gap-3 rounded-2xl border bg-surface-2/50 px-4 py-3 text-start text-sm transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 ${
          error
            ? "border-negative focus:border-negative focus:ring-negative"
            : open
              ? "border-border-border-2 bg-surface ring-2 ring-border"
              : "border-border hover:border-border-2 focus:border-text-secondary focus:ring-text-secondary"
        }`}
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-surface-2 text-lg">
          {selectedCurrency.flag}
        </div>
        <div className="flex-1">
          <p className="font-semibold text-text-primary">{selectedCurrency.code}</p>
          <p className="text-xs text-text-secondary">{selectedCurrency.label}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-surface-2 px-2 py-0.5 text-xs font-medium text-text-secondary">
            {selectedCurrency.symbol}
          </span>
          <ChevronDown
            className={`h-4 w-4 text-text-tertiary transition-transform duration-200 ${
              open ? "rotate-180" : ""
            }`}
          />
        </div>
      </button>

      {/* Dropdown Panel */}
      {open && (
        <div className="absolute start-0 end-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-border bg-surface shadow-xl">
          {/* Search inside dropdown */}
          <div className="border-b border-border p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" />
              <input
                type="text"
                value={search}
                onChange={(ev) => setSearch(ev.target.value)}
                placeholder={t('groups.searchPlaceholder')}
                className="w-full rounded-xl border border-border bg-surface-2 py-2 ps-9 pe-3 text-sm text-text-primary placeholder:text-text-tertiary focus:border-text-secondary focus:bg-surface focus:outline-none focus:ring-2 focus:ring-text-secondary"
                autoFocus
              />
            </div>
          </div>

          {/* Options */}
          <div className="max-h-64 overflow-y-auto p-2">
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-text-tertiary">
                {t('groups.noCurrenciesFound')}
              </p>
            ) : (
              filtered.map((c) => {
                const isSelected = c.code === selected;
                return (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      onSelect(c.code);
                      setOpen(false);
                      setSearch("");
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start transition-all duration-150 ${
                      isSelected
                        ? "bg-surface-2 text-text-primary"
                        : "text-text-primary hover:bg-surface-2"
                    }`}
                  >
                    <span className="text-lg">{c.flag}</span>
                    <div className="flex-1">
                      <p
                        className={`text-sm font-medium ${
                          isSelected ? "text-text-primary" : "text-text-primary"
                        }`}
                      >
                        {c.code}
                      </p>
                      <p
                        className={`text-xs ${
                          isSelected ? "text-text-primary" : "text-text-tertiary"
                        }`}
                      >
                        {c.label}
                      </p>
                    </div>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-xs font-medium ${
                        isSelected
                          ? "bg-border text-text-primary"
                          : "bg-surface-2 text-text-secondary"
                      }`}
                    >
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
        </div>
      )}

      {error && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-negative">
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
          {friend.display_name}
        </p>
        <p
          className={`truncate text-[10px] transition-colors ${
            isSelected ? "text-text-secondary" : "text-text-tertiary"
          }`}
        >
          @{friend.username}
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

  if (g.loading) return <CreateGroupSkeleton />;

  return (
    <div className="min-h-screen bg-surface-2">
      <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-8">
        {/* ── Main Form Card ───────────────────────── */}
        <div className="relative overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
          <div className="absolute -end-20 -top-20 h-56 w-56 rounded-full bg-gradient-to-br from-surface-2/50 to-border/30 blur-3xl" />
          <div className="absolute -bottom-16 -start-16 h-40 w-40 rounded-full bg-gradient-to-tr from-surface-2/30 to-border/20 blur-2xl" />

          {/* Header Banner */}
          <div className="relative bg-gradient-to-br from-text-primary via-text-secondary to-border px-8 pb-8 pt-8">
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
                <p className="text-sm text-text-secondary">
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
                <p className="text-sm font-medium text-negative">
                  {generalError}
                </p>
              </div>
            )}

            <div className="space-y-5">
              {/* ── Group Name ────────────────────── */}
              <div>
                <label className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    {t('groups.groupNameLabel')}
                    <span className="text-text-secondary">*</span>
                  </span>
                  <span
                    className={`text-[10px] font-medium ${
                      g.name.length > GROUP_NAME_MAX_LENGTH
                        ? "text-negative"
                        : "text-text-tertiary"
                    }`}
                  >
                    {g.name.length}/{GROUP_NAME_MAX_LENGTH}
                  </span>
                </label>
                <div className="relative">
                  <div className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2">
                    <Type
                      className={`h-4 w-4 ${
                        g.errors.name ? "text-negative" : "text-text-tertiary"
                      }`}
                    />
                  </div>
                  <input
                    type="text"
                    value={g.name}
                    onChange={(ev) => g.setName(ev.target.value)}
                    placeholder={t('groups.groupNamePlaceholder')}
                    maxLength={GROUP_NAME_MAX_LENGTH}
                    disabled={g.saving}
                    className={`block w-full rounded-2xl border bg-surface-2/50 py-3 ps-11 pe-4 text-sm text-text-primary placeholder:text-text-tertiary transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                      g.errors.name
                        ? "border-negative focus:border-negative focus:ring-negative"
                        : "border-border focus:border-text-secondary focus:ring-text-secondary"
                    }`}
                  />
                </div>
                {g.errors.name && (
                  <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-negative">
                    <AlertCircle className="h-3 w-3" />
                    {g.errors.name}
                  </p>
                )}
                {!g.errors.name && (
                  <p className="mt-1.5 text-xs text-text-tertiary">
                    {t('groups.nameHint')}
                  </p>
                )}
              </div>

              {/* ── Description ───────────────────── */}
              <div>
                <label className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    {t('groups.descriptionLabel')}
                  </span>
                  <span
                    className={`text-[10px] font-medium ${
                      g.description.length > 500
                        ? "text-negative"
                        : "text-text-tertiary"
                    }`}
                  >
                    {g.description.length}/500
                  </span>
                </label>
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
                    value={g.description}
                    onChange={(ev) => g.setDescription(ev.target.value)}
                    placeholder={t('groups.descriptionPlaceholder')}
                    rows={3}
                    maxLength={500}
                    disabled={g.saving}
                    className={`block w-full resize-none rounded-2xl border bg-surface-2/50 py-3 ps-11 pe-4 text-sm text-text-primary placeholder:text-text-tertiary transition-all duration-200 focus:bg-surface focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                      g.errors.description
                        ? "border-negative focus:border-negative focus:ring-negative"
                        : "border-border focus:border-text-secondary focus:ring-text-secondary"
                    }`}
                  />
                </div>
                {g.errors.description && (
                  <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-negative">
                    <AlertCircle className="h-3 w-3" />
                    {g.errors.description}
                  </p>
                )}
                {!g.errors.description && (
                  <p className="mt-1.5 text-xs text-text-tertiary">
                    {t('groups.descriptionHint')}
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
                      <p className="text-xs text-text-tertiary">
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
                          {friend.display_name}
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
                      className="w-full rounded-xl border border-border bg-surface-2/50 py-2.5 ps-10 pe-4 text-sm text-text-primary placeholder:text-text-tertiary transition-all focus:border-text-secondary focus:bg-surface focus:outline-none focus:ring-2 focus:ring-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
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
                    <p className="mt-1 text-xs text-text-tertiary">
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
                  <p className="mt-2 flex items-center gap-1 text-xs font-medium text-negative">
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
                {t('groups.summaryNote', {
                  currency: `${g.selectedCurrency.code} (${g.selectedCurrency.symbol})`,
                  count: g.selectedFriendIds.length,
                  friends: t(`groups.friend`, { count: g.selectedFriendIds.length }),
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
              <Button variant="primary" type="submit" loading={g.saving} disabled={g.saving}>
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