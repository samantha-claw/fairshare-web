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
  "app/[locale]/(auth)/layout.tsx:-left-32": "inset on one side, line 12; pre-existing, sweep #510",
  "app/[locale]/(auth)/layout.tsx:-right-20": "inset on one side, line 13; pre-existing, sweep #510",
  "app/[locale]/(auth)/layout.tsx:left-1/3": "inset on one side, line 14; pre-existing, sweep #510",
  // app/[locale]/dashboard/_components/groups-bento-grid.tsx (1)
  "app/[locale]/dashboard/_components/groups-bento-grid.tsx:left-3": "inset on one side, line 116; pre-existing, sweep #510",
  // app/[locale]/dashboard/_components/overview-widget.tsx (4)
  "app/[locale]/dashboard/_components/overview-widget.tsx:-right-1": "inset on one side, line 642; pre-existing, sweep #510",
  "app/[locale]/dashboard/_components/overview-widget.tsx:-right-12": "inset on one side, line 69; pre-existing, sweep #510",
  "app/[locale]/dashboard/_components/overview-widget.tsx:ml-auto": "padding or margin on one side, line 318; pre-existing, sweep #510",
  "app/[locale]/dashboard/_components/overview-widget.tsx:text-right": "text alignment on one side, line 449; pre-existing, sweep #510",
  // app/[locale]/dashboard/_components/recent-activity-feed.tsx (1)
  "app/[locale]/dashboard/_components/recent-activity-feed.tsx:left-[15px]": "inset on one side, line 82; pre-existing, sweep #510",
  // app/[locale]/dashboard/friends/_components/add-friend-search.tsx (4)
  "app/[locale]/dashboard/friends/_components/add-friend-search.tsx:left-4": "inset on one side, line 105; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/_components/add-friend-search.tsx:pl-11": "padding or margin on one side, line 112; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/_components/add-friend-search.tsx:pr-11": "padding or margin on one side, line 112; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/_components/add-friend-search.tsx:right-3": "inset on one side, line 121; pre-existing, sweep #510",
  // app/[locale]/dashboard/friends/_components/friend-card.tsx (4)
  "app/[locale]/dashboard/friends/_components/friend-card.tsx:left-0": "inset on one side, lines 63, 70; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/_components/friend-card.tsx:right-0": "inset on one side, lines 63, 70; pre-existing, sweep #510",
  // app/[locale]/dashboard/friends/add/page.tsx (8)
  "app/[locale]/dashboard/friends/add/page.tsx:left-0": "inset on one side, lines 101, 108; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/add/page.tsx:left-4": "inset on one side, line 248; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/add/page.tsx:pl-12": "padding or margin on one side, line 256; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/add/page.tsx:pr-12": "padding or margin on one side, line 256; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/add/page.tsx:right-0": "inset on one side, lines 101, 108; pre-existing, sweep #510",
  "app/[locale]/dashboard/friends/add/page.tsx:right-4": "inset on one side, line 263; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/activity-tab.tsx (1)
  "app/[locale]/dashboard/groups/[id]/_components/activity-tab.tsx:text-right": "text alignment on one side, line 108; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx (5)
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx:left-3": "inset on one side, line 83; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx:ml-3": "padding or margin on one side, line 229; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx:pl-10": "padding or margin on one side, line 100; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx:pr-10": "padding or margin on one side, line 100; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx:right-3": "inset on one side, line 106; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx (2)
  "app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx:-ml-1.5": "padding or margin on one side, lines 388, 409; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/analysis-tab.tsx (3)
  "app/[locale]/dashboard/groups/[id]/_components/analysis-tab.tsx:-right-4": "inset on one side, line 206; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/analysis-tab.tsx:ml-1": "padding or margin on one side, line 733; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/analysis-tab.tsx:text-right": "text alignment on one side, line 812; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/expense-modal.tsx (4)
  "app/[locale]/dashboard/groups/[id]/_components/expense-modal.tsx:ml-1.5": "padding or margin on one side, line 258; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/expense-modal.tsx:pr-10": "padding or margin on one side, line 292; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/expense-modal.tsx:pr-3": "padding or margin on one side, line 306; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/expense-modal.tsx:right-0": "inset on one side, line 306; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/expenses-tab.tsx (3)
  "app/[locale]/dashboard/groups/[id]/_components/expenses-tab.tsx:left-1/2": "inset on one side, line 63; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/expenses-tab.tsx:right-0": "inset on one side, line 337; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/expenses-tab.tsx:text-right": "text alignment on one side, line 298; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/members-tab.tsx (2)
  "app/[locale]/dashboard/groups/[id]/_components/members-tab.tsx:right-0": "inset on one side, line 213; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/members-tab.tsx:right-2": "inset on one side, line 172; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/settle-modal.tsx (2)
  "app/[locale]/dashboard/groups/[id]/_components/settle-modal.tsx:left-3": "inset on one side, line 106; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/settle-modal.tsx:pl-14": "padding or margin on one side, line 113; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx (5)
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:-right-0.5": "inset on one side, line 461; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:ml-1": "padding or margin on one side, line 481; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:text-right": "text alignment on one side, lines 526, 569, 578; pre-existing, sweep #510",
  // app/[locale]/dashboard/profile/_components/activity-log.tsx (1)
  "app/[locale]/dashboard/profile/_components/activity-log.tsx:left-[15px]": "inset on one side, line 82; pre-existing, sweep #510",
  // app/[locale]/dashboard/profile/_components/profile-header.tsx (5)
  "app/[locale]/dashboard/profile/_components/profile-header.tsx:-right-12": "inset on one side, line 83; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/_components/profile-header.tsx:left-1/2": "inset on one side, line 85; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/_components/profile-header.tsx:left-1/4": "inset on one side, line 84; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/_components/profile-header.tsx:right-2": "inset on one side, line 133; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/_components/profile-header.tsx:right-4": "inset on one side, line 88; pre-existing, sweep #510",
  // app/[locale]/dashboard/profile/_components/share-profile-modal.tsx (3)
  "app/[locale]/dashboard/profile/_components/share-profile-modal.tsx:-right-8": "inset on one side, line 69; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/_components/share-profile-modal.tsx:left-8": "inset on one side, line 70; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/_components/share-profile-modal.tsx:right-4": "inset on one side, line 74; pre-existing, sweep #510",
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
  "components/export-button.tsx:right-0": "inset on one side, line 100; pre-existing, sweep #510",
  "components/export-button.tsx:text-left": "text alignment on one side, lines 105, 119, 133; pre-existing, sweep #510",
  // components/landing/faq-section.tsx (2)
  "components/landing/faq-section.tsx:pr-4": "padding or margin on one side, line 62; pre-existing, sweep #510",
  "components/landing/faq-section.tsx:text-left": "text alignment on one side, line 60; pre-existing, sweep #510",
  // components/landing/feature-marquee.tsx (2)
  "components/landing/feature-marquee.tsx:left-0": "inset on one side, line 40; pre-existing, sweep #510",
  "components/landing/feature-marquee.tsx:right-0": "inset on one side, line 41; pre-existing, sweep #510",
  // components/landing/features-section.tsx (2)
  "components/landing/features-section.tsx:-right-1": "inset on one side, line 105; pre-existing, sweep #510",
  "components/landing/features-section.tsx:right-6": "inset on one side, line 117; pre-existing, sweep #510",
  // components/landing/hero-section.tsx (2)
  "components/landing/hero-section.tsx:-mr-4": "padding or margin on one side, line 108; pre-existing, sweep #510",
  "components/landing/hero-section.tsx:left-1/2": "inset on one side, line 201; pre-existing, sweep #510",
  // components/landing/how-it-works-section.tsx (1)
  "components/landing/how-it-works-section.tsx:left-[calc(50%+40px)]": "inset on one side, line 66; pre-existing, sweep #510",
  // components/landing/pricing-section.tsx (1)
  "components/landing/pricing-section.tsx:left-1/2": "inset on one side, line 53; pre-existing, sweep #510",
  // components/modals/qr/qr-scanner-modal.tsx (4)
  "components/modals/qr/qr-scanner-modal.tsx:border-l-[3px]": "border on one side, lines 252, 254; pre-existing, sweep #510",
  "components/modals/qr/qr-scanner-modal.tsx:border-r-[3px]": "border on one side, lines 253, 255; pre-existing, sweep #510",
  // components/notification-settings.tsx (2)
  "components/notification-settings.tsx:left-0.5": "inset on one side, line 274; pre-existing, sweep #510",
  "components/notification-settings.tsx:right-0.5": "inset on one side, line 274; pre-existing, sweep #510",
  // components/ui/empty-states/empty-state.tsx (1)
  "components/ui/empty-states/empty-state.tsx:left-1/2": "inset on one side, line 128; pre-existing, sweep #510",
  // components/ui/expanding-search.tsx (3)
  "components/ui/expanding-search.tsx:ml-3": "padding or margin on one side, line 71; pre-existing, sweep #510",
  "components/ui/expanding-search.tsx:mr-2": "padding or margin on one side, line 89; pre-existing, sweep #510",
  "components/ui/expanding-search.tsx:pr-2": "padding or margin on one side, line 80; pre-existing, sweep #510",
  // components/ui/expense-filters.tsx (5)
  "components/ui/expense-filters.tsx:left-3": "inset on one side, line 93; pre-existing, sweep #510",
  "components/ui/expense-filters.tsx:ml-auto": "padding or margin on one side, line 195; pre-existing, sweep #510",
  "components/ui/expense-filters.tsx:pl-9": "padding or margin on one side, line 99; pre-existing, sweep #510",
  "components/ui/expense-filters.tsx:pr-3": "padding or margin on one side, line 99; pre-existing, sweep #510",
  "components/ui/expense-filters.tsx:right-3": "inset on one side, line 106; pre-existing, sweep #510",
  // components/ui/modal.tsx (1)
  "components/ui/modal.tsx:text-left": "text alignment on one side, line 104; pre-existing, sweep #510",
  // components/ui/progressive-blur.tsx (2)
  "components/ui/progressive-blur.tsx:left-0": "inset on one side, line 25; pre-existing, sweep #510",
  "components/ui/progressive-blur.tsx:right-0": "inset on one side, line 25; pre-existing, sweep #510",
  // components/ui/route-error-boundary.tsx (1)
  "components/ui/route-error-boundary.tsx:text-left": "text alignment on one side, line 42; pre-existing, sweep #510",
};
