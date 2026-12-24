// #502: the classes the guard knows about but cannot fix here, keyed `file:class`.
//
// This is a ratchet, not a parking lot. The sweep that removes these is #510, and the guard fails when
// an entry stops matching a real offender, so a fix that forgets to delete its entry cannot leave the
// list looking current. Each key names the file and the exact class, so the same class copied into a
// new file still fails the guard rather than inheriting an entry.
//
// Why a baseline at all: 107 occurrences across 35 user-visible files is a rendered-RTL verification
// job per screen, which is [UI]'s to do, not something to bundle into the PR that introduces the
// reader. A guard that fails on everything already in the tree gets switched off instead of fixed.
export const DIRECTION_ALLOWLIST: Record<string, string> = {
  // app/[locale]/(auth)/layout.tsx (3)
  // app/[locale]/dashboard/_components/groups-bento-grid.tsx (1)
  // app/[locale]/dashboard/_components/overview-widget.tsx (4)
  // app/[locale]/dashboard/_components/recent-activity-feed.tsx (1)
  // app/[locale]/dashboard/friends/_components/add-friend-search.tsx (4)
  // app/[locale]/dashboard/friends/_components/friend-card.tsx (4)
  // app/[locale]/dashboard/friends/add/page.tsx (8)
  // app/[locale]/dashboard/groups/[id]/_components/activity-tab.tsx (1)
  // app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx (5)
  // app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx (2)
  "app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx:-ml-1.5": "padding or margin on one side, lines 388, 409; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/analysis-tab.tsx (3)
  // app/[locale]/dashboard/groups/[id]/_components/expense-modal.tsx (4)
  // app/[locale]/dashboard/groups/[id]/_components/expenses-tab.tsx (3)
  // app/[locale]/dashboard/groups/[id]/_components/members-tab.tsx (2)
  // app/[locale]/dashboard/groups/[id]/_components/settle-modal.tsx (2)
  // app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx (5)
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:-right-0.5": "inset on one side, line 461; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:ml-1": "padding or margin on one side, line 481; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:text-right": "text alignment on one side, lines 526, 569, 578; pre-existing, sweep #510",
  // app/[locale]/dashboard/profile/_components/activity-log.tsx (1)
  // app/[locale]/dashboard/profile/_components/profile-header.tsx (5)
  // app/[locale]/dashboard/profile/_components/share-profile-modal.tsx (3)
  // app/[locale]/dashboard/profile/edit/page.tsx (11)
  "app/[locale]/dashboard/profile/edit/page.tsx:-left-16": "inset on one side, line 289; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:-right-20": "inset on one side, line 288; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:-right-8": "inset on one side, line 294; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:left-1/4": "inset on one side, line 295; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:left-4": "inset on one side, lines 95, 175; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:ml-auto": "padding or margin on one side, line 629; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:pl-11": "padding or margin on one side, lines 111, 190; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:pr-4": "padding or margin on one side, lines 111, 190; pre-existing, sweep #510",
  // components/export-button.tsx (4)
  // components/landing/faq-section.tsx (2)
  // components/landing/feature-marquee.tsx (2)
  // components/landing/features-section.tsx (2)
  // components/landing/hero-section.tsx (2)
  // components/landing/how-it-works-section.tsx (1)
  // components/landing/pricing-section.tsx (1)
  // components/modals/qr/qr-scanner-modal.tsx (4)
  // components/notification-settings.tsx (2)
  // components/ui/empty-states/empty-state.tsx (1)
  // components/ui/expanding-search.tsx (3)
  // components/ui/expense-filters.tsx (5)
  // components/ui/modal.tsx (1)
  // components/ui/progressive-blur.tsx (2)
  // components/ui/route-error-boundary.tsx (1)
};
