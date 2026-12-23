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
//
// #510 swept 79 of the 91 entries. What is left is the three files #524 is editing in parallel, kept
// here so the two changes stay disjoint; they go when #524 lands and the sweep finishes.
export const DIRECTION_ALLOWLIST: Record<string, string> = {
  // app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx (1) - owned by #524 until it lands, then the sweep finishes here
  "app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal.tsx:-ml-1.5": "padding or margin on one side, lines 388, 409; pre-existing; #510 sweeps this file once #524 lands",
  // app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx (3) - owned by #524 until it lands, then the sweep finishes here
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:-right-0.5": "inset on one side, line 461; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:ml-1": "padding or margin on one side, line 481; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/groups/[id]/_components/split-selector.tsx:text-right": "text alignment on one side, lines 526, 569, 578; pre-existing; #510 sweeps this file once #524 lands",
  // app/[locale]/dashboard/profile/edit/page.tsx (8) - owned by #524 until it lands, then the sweep finishes here
  "app/[locale]/dashboard/profile/edit/page.tsx:-left-16": "inset on one side, line 289; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/profile/edit/page.tsx:-right-20": "inset on one side, line 288; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/profile/edit/page.tsx:-right-8": "inset on one side, line 294; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/profile/edit/page.tsx:left-1/4": "inset on one side, line 295; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/profile/edit/page.tsx:left-4": "inset on one side, lines 95, 175; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/profile/edit/page.tsx:ml-auto": "padding or margin on one side, line 629; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/profile/edit/page.tsx:pl-11": "padding or margin on one side, lines 111, 190; pre-existing; #510 sweeps this file once #524 lands",
  "app/[locale]/dashboard/profile/edit/page.tsx:pr-4": "padding or margin on one side, lines 111, 190; pre-existing; #510 sweeps this file once #524 lands",
};
