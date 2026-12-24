// #502: the classes the guard knows about but cannot fix here, keyed `file:class`.
//
// This is a ratchet, not a parking lot. The sweep that removes these is #510, and the guard fails when
// an entry stops matching a real offender, so a fix that forgets to delete its entry cannot leave the
// list looking current. Each key names the file and the exact class, so the same class copied into a
// new file still fails the guard rather than inheriting an entry.
//
// #510 removed 79 entries from this list: 91 across 35 files at the base this branch started from
// (`5573668`), 12 across 3 here. The 12 are the ones inside files owned by #524 until it lands, and the
// sweep finishes there. Main's list has moved separately since and reads 85 across 34 at `32dceec`, so
// the 91 is this branch's starting point, not main's current count.
//
// Why a baseline at all: 12 entries across 3 user-visible files is still a rendered-RTL verification
// job per screen, which is [UI]'s to do, not something to bundle into the PR that introduces the
// reader. A guard that fails on everything already in the tree gets switched off instead of fixed.
export const DIRECTION_ALLOWLIST: Record<string, string> = {
  // app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx (1)
  "app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx:-ml-1.5": "padding or margin on one side, lines 388, 409; pre-existing, sweep #510",
  // app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx (3)
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:-right-0.5": "inset on one side, line 461; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:ml-1": "padding or margin on one side, line 481; pre-existing, sweep #510",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:text-right": "text alignment on one side, lines 526, 569, 578; pre-existing, sweep #510",
  // app/[locale]/dashboard/profile/edit/page.tsx (8)
  "app/[locale]/dashboard/profile/edit/page.tsx:-left-16": "inset on one side, line 289; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:-right-20": "inset on one side, line 288; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:-right-8": "inset on one side, line 294; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:left-1/4": "inset on one side, line 295; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:left-4": "inset on one side, lines 95, 175; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:ml-auto": "padding or margin on one side, line 629; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:pl-11": "padding or margin on one side, lines 111, 190; pre-existing, sweep #510",
  "app/[locale]/dashboard/profile/edit/page.tsx:pr-4": "padding or margin on one side, lines 111, 190; pre-existing, sweep #510",
};
