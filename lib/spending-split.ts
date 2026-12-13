// [UI] #103: the Spending Breakdown split needs a "nothing to split" answer.
//
// The card divided the positive and negative group balances into two shares of a total. With no
// groups and no expenses both sides are zero, and the old expression `total || 1` turned that into
// 0% owed to you and 100% owed by you: a brand-new account was told it owes all of nothing, on the
// dashboard, in the one place the app reads as a money statement.
//
// So the split is nullable. Zero on both sides has no share to report, and the card shows an empty
// state instead. When there is something to split, the owed share is rounded and the owing share is
// its complement, so the pair always sums to 100 and never reads as 99 or 101.

export interface SpendingSplit {
  owedToMe: number;
  iOwe: number;
}

export function spendingSplit(owedToMe: number, iOwe: number): SpendingSplit | null {
  const owed = Number.isFinite(owedToMe) && owedToMe > 0 ? owedToMe : 0;
  const owing = Number.isFinite(iOwe) && iOwe > 0 ? iOwe : 0;
  const total = owed + owing;
  if (total <= 0) return null;

  const share = Math.min(100, Math.max(0, Math.round((owed / total) * 100)));
  return { owedToMe: share, iOwe: 100 - share };
}
