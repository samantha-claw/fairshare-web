import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";
import React from "react";
import {
  Document,
  Page,
  Path,
  Svg,
  Text,
  View,
  StyleSheet,
} from "@react-pdf/renderer";
import type { Group, Member, Expense, CurrencyBalance, Settlement } from "@/types/group";
import { bucketByCurrency, formatBalanceAmount } from "@/lib/currency-balances";
import { directionFor } from "@/lib/direction";
import { formatPdfAmount, formatPdfStoredAmount } from "@/lib/pdf/money-token";
import { formatTransfer, transferBuckets, type SimplifiedTransfer } from "@/lib/settle-plan";
import { getCategoryInfo } from "@/types/group";

// `Expense.expense_splits` in types/group.ts declares only user_id, but the query also
// selects the split amount. Widen it locally instead of casting at each use.
type ExpenseSplitRow = { user_id: string; amount: number };

const BRAND = {
  indigo: "#4F46E5",
  indigoDark: "#3730A3",
  emerald: "#10B981",
  amber: "#F59E0B",
  slate: "#64748B",
  slateLight: "#94A3B8",
  slateBg: "#F8FAFC",
  white: "#FFFFFF",
  dark: "#0F172A",
  red: "#EF4444",
  greenBg: "#ECFDF5",
  redBg: "#FEF2F2",
};

// #556: the cover's two numbers live here and the stylesheet is built from them, so
// tests/pdf-cover-align-physical.test.tsx computes the mark's expected edge from the cover instead of
// declaring its own copy. Editing the style below without this constant is the drift that guard now
// fails on; changing the constant moves the document and the guard together.
export const COVER = { paddingHorizontal: 48, markWidth: 22 } as const;

const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 10, color: BRAND.dark, paddingTop: 0, paddingBottom: 40, paddingHorizontal: 0 },
  coverHeader: { backgroundColor: BRAND.indigo, paddingVertical: 40, paddingHorizontal: COVER.paddingHorizontal, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  // #539: the wordmark is a Latin word, and the RTL page sets the Arabic face on the whole Page, so
  // without naming the face here it is drawn in the Arabic face's Latin glyphs - a different typeface
  // and different tracking from the English cover, under the same letterSpacing. Naming the Latin face
  // makes both covers the same drawing of the same word.
  // #679: the wordmark was emerald on the cover's indigo - 2.48:1, against 4.5:1 for text this size.
  // White on the same indigo is 6.29:1 and is already the cover's own text colour, so the mark reads as
  // part of the cover rather than as a second accent.
  brandName: { fontFamily: "Helvetica", fontSize: 11, color: BRAND.white, letterSpacing: 4, textTransform: "uppercase", marginBottom: 16 },
  // The cover mark is a drawing, not a font. It was `fontSize: 28` around a glyph character, which
  // only worked while the mark was text.
  brandGlyph: { width: COVER.markWidth, height: COVER.markWidth, marginBottom: 12 },
  groupName: { fontSize: 28, color: BRAND.white, fontWeight: "bold", marginBottom: 8 },
  coverMeta: { fontSize: 12, color: "rgba(255,255,255,0.8)", marginBottom: 4 },
  content: { paddingHorizontal: 48, paddingTop: 28 },
  sectionTitle: { fontSize: 14, fontWeight: "bold", color: BRAND.dark, marginBottom: 4, paddingBottom: 8, borderBottomWidth: 2, borderBottomColor: BRAND.indigo, borderBottomStyle: "solid" },
  sectionSubtitle: { fontSize: 9, color: BRAND.slateLight, marginBottom: 16, marginTop: 2 },
  // #679: four cards across a 499.28pt row left each value 87.75pt, and the widest value the
  // formatter can produce needs 127.88pt at 20pt - so the last digit was drawn past the card's edge.
  // Two rows of two give every card 239.65pt (209.65pt of text space: 239.65 less 14pt of padding each
  // side and 1pt of border each side), which holds every value at the
  // same 20pt. Wrapping was the alternative and cannot work here: `$1,234,567.89` is one unbreakable
  // token, so a narrower box has nowhere to break it, and shrinking per card would draw the four
  // values at four different sizes.
  statsRow: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 24 },
  statCard: { width: "48%", backgroundColor: BRAND.slateBg, borderRadius: 8, padding: 14, borderWidth: 1, borderColor: "#E2E8F0" },
  statLabel: { fontSize: 8, color: BRAND.slate, textTransform: "uppercase", letterSpacing: 1, marginBottom: 6 },
  statValue: { fontSize: 20, fontWeight: "bold", color: BRAND.dark },
  statGreen: { fontSize: 20, fontWeight: "bold", color: BRAND.emerald },
  statRed: { fontSize: 20, fontWeight: "bold", color: BRAND.red },
  table: { width: "100%", marginBottom: 24 },
  tableHeader: { flexDirection: "row", backgroundColor: BRAND.indigo, borderRadius: 6, paddingVertical: 10, paddingHorizontal: 12 },
  tableHeaderCell: { color: BRAND.white, fontSize: 9, fontWeight: "bold", textTransform: "uppercase", letterSpacing: 0.5 },
  tableRow: { flexDirection: "row", paddingVertical: 9, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: "#E2E8F0", borderBottomStyle: "solid" },
  tableRowAlt: { backgroundColor: BRAND.slateBg },
  tableCell: { fontSize: 9, color: BRAND.dark },
  tableCellMuted: { fontSize: 9, color: BRAND.slate },
  tableCellBold: { fontSize: 9, fontWeight: "bold", color: BRAND.dark },
  tableFooter: { flexDirection: "row", paddingVertical: 10, paddingHorizontal: 12, backgroundColor: "#EEF2FF", borderBottomLeftRadius: 6, borderBottomRightRadius: 6 },
  colDate: { width: "15%" },
  colDesc: { width: "20%" },
  colCategory: { width: "15%" },
  colPaidBy: { width: "15%" },
  // #697: 18%, not 17%. At 9pt the Bold Arabic run `EGP 12,345,678.90` is 82.33pt wide and one percent
  // of the 475.28pt row is 4.75pt, so 17% gave the run an 80.80pt cell: 1.53pt narrower than itself. In
  // the Arabic `row-reverse` row an over-wide run is laid at its cell's left edge and runs right, while
  // the share beside it is right-aligned and ends on that same edge, so the two figures met at exactly
  // 0.00pt - two money strings drawn as one. 18% is 85.55pt, which clears it by 3.22pt, the same order
  // of clearance the seven-figure pair has at 17% (3.87pt, pinned by #696).
  //
  // The point came from `colDate`, which is the only column with slack: its content measures 53.5pt in
  // English and 50.6pt in Arabic against 71.29pt at 15%. Description keeps its 20% on purpose - a
  // three-line description already draws a line 1.94pt past that cell today, so it has nothing to give.
  colAmount: { width: "18%", textAlign: "right" as const },
  colBalance: { width: "17%", textAlign: "right" as const },
  balanceCard: { padding: 12, borderRadius: 6, borderWidth: 1, borderColor: "#E2E8F0" },
  balanceOwe: { backgroundColor: BRAND.redBg, borderColor: "#FECACA" },
  balanceOwed: { backgroundColor: BRAND.greenBg, borderColor: "#A7F3D0" },
  balanceName: { fontSize: 9, fontWeight: "bold", color: BRAND.dark, marginBottom: 4 },
  balanceAmount: { fontSize: 13, fontWeight: "bold" },
  balanceAmountRed: { color: BRAND.red },
  balanceAmountGreen: { color: BRAND.emerald },
  settlementCard: { flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingHorizontal: 14, marginBottom: 8, backgroundColor: BRAND.slateBg, borderRadius: 6, borderWidth: 1, borderColor: "#E2E8F0", gap: 12 },
  settlementArrow: { fontSize: 16, color: BRAND.slate, width: "8%" },
  settlementNames: { width: "40%" },
  settlementAmount: { width: "22%", fontSize: 13, fontWeight: "bold", color: BRAND.emerald, textAlign: "right" },
  settlementStatus: { width: "30%", textAlign: "right" },
  statusBadge: { fontSize: 8, paddingVertical: 3, paddingHorizontal: 8, borderRadius: 4, textTransform: "uppercase", letterSpacing: 0.5 },
  footer: { position: "absolute", bottom: 20, left: 48, right: 48, flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: "#E2E8F0", paddingTop: 10 },
  footerText: { fontSize: 7, color: BRAND.slateLight },
  // #539: same cause as the cover wordmark, same fix - the footer sits on the same page font.
  footerBrand: { fontFamily: "Helvetica", fontSize: 7, color: BRAND.indigo, fontWeight: "bold" },
  emptyContainer: { padding: 24, backgroundColor: BRAND.slateBg, borderRadius: 8, alignItems: "center" },
  emptyText: { fontSize: 10, color: BRAND.slate },
  pageBreak: { marginTop: 16 },
  categoryBadge: { backgroundColor: "#EEF2FF", paddingVertical: 2, paddingHorizontal: 6, borderRadius: 4, fontSize: 8, color: BRAND.indigo },
});

function formatDate(dateStr: string, locale: string): string {
  return new Date(dateStr).toLocaleDateString(locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
}

function formatDateTime(dateStr: string, locale: string): string {
  return new Date(dateStr).toLocaleDateString(locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US", {
    month: "long", day: "numeric", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function t(locale: string, key: string, vars?: Record<string, string | number>): string {
  const en: Record<string, string> = {
    totalExpenses: "Total Expenses",
    expenseCount: "Expense Count",
    yourBalance: "Your Balance",
    settlements: "Settlements",
    expensesSection: "EXPENSES",
    date: "Date",
    description: "Description",
    category: "Category",
    paidBy: "Paid By",
    amount: "Amount",
    yourShare: "Your Share",
    total: "TOTAL",
    noExpenses: "No expenses recorded yet",
    balancesSection: "BALANCES",
    balanceUnavailable: "Balance unavailable",
    planTitle: "SUGGESTED TRANSFERS",
    planFrom: "From",
    planTo: "To",
    planUnavailable: "Settlement plan unavailable",
    planEmpty: "No transfers needed",
    youLabel: "(You)",
    paidLabel: "Paid:",
    owedLabel: "Owed:",
    settlementsSection: "SETTLEMENTS",
    paidVerb: "paid",
    unknown: "Unknown",
    createdLabel: "Created",
    generatedOn: "Generated on {date}",
    membersCount_singular: "member",
    membersCount_plural: "members",
    cat_food: "Food & Drinks",
    cat_transport: "Transport",
    cat_housing: "Housing",
    cat_entertainment: "Entertainment",
    cat_shopping: "Shopping",
    cat_health: "Health",
    cat_education: "Education",
    cat_travel: "Travel",
    cat_utilities: "Utilities",
    cat_other: "Other",
  };

  const ar: Record<string, string> = {
    totalExpenses: "إجمالي المصاريف",
    expenseCount: "عدد المصاريف",
    yourBalance: "رصيدك",
    settlements: "التسويات",
    expensesSection: "المصاريف",
    date: "التاريخ",
    description: "الوصف",
    category: "الفئة",
    paidBy: "دفعها",
    amount: "المبلغ",
    yourShare: "حصتك",
    total: "الإجمالي",
    noExpenses: "لا توجد مصاريف مسجلة بعد",
    balanceUnavailable: "الرصيد غير متاح",
    planTitle: "التحويلات المقترحة",
    planFrom: "من",
    planTo: "إلى",
    planUnavailable: "خطة التسوية غير متاحة",
    planEmpty: "لا حاجة لأي تحويلات",
    balancesSection: "الأرصدة",
    youLabel: "(أنت)",
    paidLabel: "دفع:",
    owedLabel: "مستحق:",
    settlementsSection: "التسويات",
    paidVerb: "دفع",
    unknown: "غير معروف",
    createdLabel: "أُنشئت",
    generatedOn: "تم الإنشاء في {date}",
    membersCount_singular: "عضو",
    membersCount_plural: "أعضاء",
    cat_food: "الطعام والشراب",
    cat_transport: "المواصلات",
    cat_housing: "السكن",
    cat_entertainment: "الترفيه",
    cat_shopping: "التسوق",
    cat_health: "الصحة",
    cat_education: "التعليم",
    cat_travel: "السفر",
    cat_utilities: "الفواتير",
    cat_other: "أخرى",
  };

  const dict = locale === "ar" ? ar : en;
  let text = dict[key] || key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(`{${k}}`, String(v));
    }
  }
  return text;
}

/**
 * The category name the PDF prints for a stored value, in the document's locale.
 *
 * Exported so a test can assert the string the document renders rather than the catalog it came
 * from: the two are different things, and #219 shipped an Arabic PDF that printed `cat_food`
 * because the Arabic dictionary was missing the entries while the catalogs had them.
 */
export function pdfCategoryLabel(locale: string, value: string): string {
  return t(locale, `cat_${value}`);
}

function plural(locale: string, count: number, singular: string, pluralStr: string): string {
  if (locale === "ar") {
    if (count === 1) return `${count} ${singular}`;
    return `${count} ${pluralStr}`;
  }
  return count === 1 ? `${count} ${singular}` : `${count} ${pluralStr}`;
}

interface GroupReportProps {
  group: Group;
  members: Member[];
  expenses: Expense[];
  currencyBalances: CurrencyBalance[] | null;
  plan: SimplifiedTransfer[] | null | undefined;
  formerMembers: Pick<Member, "id" | "display_name" | "username" | "full_name">[];
  pendingSettlements: Settlement[];
  completedSettlements: Settlement[];
  totalGroupExpensesMinor: number;
  currentUserId?: string | null;
  locale?: string;
}

function ReportFooter({ locale }: { locale: string }) {
  return (
    <View style={styles.footer} fixed>
      <Text style={styles.footerText}>
        {t(locale, "generatedOn", { date: formatDateTime(new Date().toISOString(), locale) })}
      </Text>
      <Text style={styles.footerBrand}>FAIRSHARE</Text>
    </View>
  );
}

export function GroupReportDocument({
  group, members, expenses, currencyBalances, plan, formerMembers, pendingSettlements, completedSettlements,
  totalGroupExpensesMinor, currentUserId, locale = "en",
}: GroupReportProps) {
  // #516 — the PDF asks the same question the page does. `directionFor` is the one place a locale
  // becomes a direction, and deciding it here with `locale === "ar"` let the document and the screen
  // disagree the day that rule changed.
  const rtl = directionFor(locale) === "rtl";
  const pageDirection = rtl ? { fontFamily: "IBM Plex Sans Arabic", direction: "rtl" as const, textAlign: "right" as const } : {};
  const rowDirection = rtl ? { flexDirection: "row-reverse" as const } : {};
  const formatBalance = (amount: number, code: string) =>
    formatBalanceAmount(amount, code, rtl ? "en-US" : locale) ?? t(locale, "balanceUnavailable");
  const balances = currencyBalances ?? [];
  const myBalances = balances.filter((b) => b.user_id === currentUserId);
  const names = new Map([...formerMembers, ...members].map((m) => [m.id, m.display_name || m.username || m.full_name]));
  const allSettlements = [...completedSettlements, ...pendingSettlements];
  const sortedExpenses = [...expenses].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  return (
    <Document>
      <Page size="A4" style={[styles.page, pageDirection]}>
        <View style={styles.coverHeader}>
          {/* Decorative: the mark that heads the cover, not information. It carries no meaning a
              reader would lose without it, so it needs no label and no alt text. The path is not
              mirrored - a bolt has no handedness - but the box it sits in aligns to the start edge,
              with the same expression the balance card's text column uses below. */}
          {/* #541 — the ternary names a PHYSICAL side on purpose. This renderer resolves align-self
              physically and ignores the Page's `direction`, so "flex-end" means the right edge even
              in Arabic; naming the logical end would put the mark on the wrong side. If an upgrade
              ever makes align-self direction-aware, this has to become a logical value in the same
              change - tests/pdf-cover-align-physical.test.tsx fails first, because it pins the
              renderer's behaviour rather than this prop's value. */}
          <Svg
            style={[styles.brandGlyph, { alignSelf: rtl ? "flex-end" : "flex-start" }]}
            viewBox="0 0 24 24"
          >
            <Path d="M13 2 L4 14 H10 L9 22 L19 10 H13 Z" fill="#FFFFFF" />
          </Svg>
          <Text style={styles.brandName}>FairShare</Text>
          <Text style={styles.groupName}>{group.name}</Text>
          <Text style={styles.coverMeta}>
            {plural(locale, members.length, t(locale, "membersCount_singular") || "Member", t(locale, "membersCount_plural") || "Members")} ·{" "}
            {group.currency || "USD"} · {t(locale, "createdLabel")}{" "}
            {formatDate(group.created_at, locale)}
          </Text>
        </View>

        <View style={styles.content}>
          <View style={[styles.statsRow, rowDirection]}>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>{t(locale, "totalExpenses")}</Text>
              <Text style={[styles.statValue, { direction: "ltr" }]}>
                {formatPdfAmount(totalGroupExpensesMinor, group.currency || "USD", locale)}
              </Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>{t(locale, "yourBalance")}</Text>
              {currencyBalances === null ? (
                <Text>{t(locale, "balanceUnavailable")}</Text>
              ) : myBalances.map((balance) => (
                <Text key={balance.currency} style={[balance.net_balance < 0 ? styles.statRed : styles.statGreen, { fontSize: 12, direction: "ltr" }]}>
                  {formatBalance(balance.net_balance, balance.currency)}
                </Text>
              ))}
              {currencyBalances !== null && myBalances.length === 0 && <Text style={styles.statValue}>—</Text>}
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>{t(locale, "expenseCount")}</Text>
              <Text style={styles.statValue}>{expenses.length}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>{t(locale, "settlements")}</Text>
              <Text style={styles.statValue}>{completedSettlements.length}</Text>
            </View>
          </View>

          <Text style={styles.sectionTitle}>{t(locale, "expensesSection")}</Text>
          <Text style={styles.sectionSubtitle}>
            {locale === "ar"
              ? `${expenses.length} مصروف${expenses.length !== 1 ? "ات" : ""} مسجل`
              : `${expenses.length} expense${expenses.length !== 1 ? "s" : ""} recorded`
            }
          </Text>

          {sortedExpenses.length > 0 ? (
            <View style={styles.table}>
              <View style={[styles.tableHeader, rowDirection]}>
                <Text style={[styles.tableHeaderCell, styles.colDate]}>{t(locale, "date")}</Text>
                <Text style={[styles.tableHeaderCell, styles.colDesc]}>{t(locale, "description")}</Text>
                <Text style={[styles.tableHeaderCell, styles.colCategory]}>{t(locale, "category")}</Text>
                <Text style={[styles.tableHeaderCell, styles.colPaidBy]}>{t(locale, "paidBy")}</Text>
                <Text style={[styles.tableHeaderCell, styles.colAmount]}>{t(locale, "amount")}</Text>
                <Text style={[styles.tableHeaderCell, styles.colBalance]}>{t(locale, "yourShare")}</Text>
              </View>

              {sortedExpenses.map((expense, index) => {
                const category = getCategoryInfo(expense.category);
                const paidByMember = members.find((m) => m.id === expense.paid_by);
                const paidByName = paidByMember?.display_name || paidByMember?.full_name || t(locale, "unknown");
                const splitEntry = (expense.expense_splits as ExpenseSplitRow[] | undefined)?.find(
                  (s) => s.user_id === currentUserId
                );
                const myShare = splitEntry
                  ? splitEntry.amount
                  : currentUserId === expense.paid_by ? expense.amount : 0;

                return (
                  <View style={[styles.tableRow, index % 2 === 1 ? styles.tableRowAlt : {}, rowDirection]} key={expense.id}>
                    <Text style={[styles.tableCellMuted, styles.colDate]}>{formatDate(expense.created_at, locale)}</Text>
                    <Text style={[styles.tableCellBold, styles.colDesc]}>{expense.name || t(locale, "unknown")}</Text>
                    <View style={styles.colCategory}>
                      {/* #540: the label alone. The emoji was only ever drawn for the LTR document, and Helvetica has no
                        glyph for it, so the renderer printed the surrogate halves as stray Latin characters over
                        the start of every chip. The chip's meaning is its label. */}
                      <Text style={styles.categoryBadge}>{pdfCategoryLabel(locale, category.value)}</Text>
                    </View>
                    <Text style={[styles.tableCell, styles.colPaidBy]}>{paidByName}</Text>
                    <Text style={[styles.tableCellBold, styles.colAmount, { direction: "ltr" }]}>{formatPdfStoredAmount(expense.amount, group.currency || "USD", locale)}</Text>
                    <Text style={[styles.tableCell, styles.colBalance, { direction: "ltr" }]}>
                      {currentUserId ? formatPdfStoredAmount(myShare, group.currency || "USD", locale) : "—"}
                    </Text>
                  </View>
                );
              })}

              <View style={[styles.tableFooter, rowDirection]}>
                <Text style={[styles.tableCellBold, styles.colDate]}>{t(locale, "total")}</Text>
                <Text style={[styles.tableCell, styles.colDesc]}>
                  {locale === "ar"
                    ? `${expenses.length} مصروف${expenses.length !== 1 ? "ات" : ""}`
                    : `${expenses.length} expense${expenses.length !== 1 ? "s" : ""}`
                  }
                </Text>
                <Text style={[styles.tableCell, styles.colCategory]}></Text>
                <Text style={[styles.tableCell, styles.colPaidBy]}></Text>
                <Text style={[styles.tableCellBold, styles.colAmount, { direction: "ltr" }]}>{formatPdfAmount(totalGroupExpensesMinor, group.currency || "USD", locale)}</Text>
                <Text style={[styles.tableCell, styles.colBalance]}></Text>
              </View>
            </View>
          ) : (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyText}>{t(locale, "noExpenses")}</Text>
            </View>
          )}

        </View>
        <ReportFooter locale={locale} />
      </Page>

      <Page size="A4" style={[styles.page, pageDirection, { paddingTop: 40 }]}>
          <View style={[styles.content, { paddingTop: 0 }]}>
            {currencyBalances === null && <Text>{t(locale, "balanceUnavailable")}</Text>}
            {balances.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>{t(locale, "balancesSection")}</Text>
                <Text style={styles.sectionSubtitle}>
                  {locale === "ar"
                    ? `من يدين لمن في ${group.name}`
                    : `Who owes whom in ${group.name}`
                  }
                </Text>

                {bucketByCurrency(balances).map(([code, rows]) => (
                  <View key={code}>
                    <Text style={[styles.balanceName, { marginTop: 8 }]}>{code}</Text>
                    {rows.map((balance) => {
                  const isCurrentUser = balance.user_id === currentUserId;
                  return (
                    <View
                      style={[
                        styles.balanceCard,
                        balance.net_balance < 0 ? styles.balanceOwe : balance.net_balance > 0 ? styles.balanceOwed : {},
                        { marginBottom: 8 },
                      ]}
                      key={balance.user_id}
                      wrap={false}
                    >
                      <View style={[{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }, rowDirection]}>
                        <View style={{ flexGrow: 1, alignItems: rtl ? "flex-end" : "flex-start" }}>
                          <Text style={styles.balanceName}>
                            {balance.display_name} {isCurrentUser ? t(locale, "youLabel") : ""}
                          </Text>
                          <Text style={{ fontSize: 8, color: BRAND.slate }}>
                            {t(locale, "paidLabel")} {formatBalance(balance.total_paid, code)} · {t(locale, "owedLabel")}{" "}
                            {formatBalance(balance.total_owed, code)}
                          </Text>
                        </View>
                        <Text style={[styles.balanceAmount, balance.net_balance >= 0 ? styles.balanceAmountGreen : styles.balanceAmountRed, { direction: "ltr" }]}>
                          {formatBalance(balance.net_balance, code)}
                        </Text>
                      </View>
                    </View>
                  );
                    })}
                  </View>
                ))}
              </>
            )}

            <View style={styles.pageBreak} />
            <Text style={styles.sectionTitle}>{t(locale, "planTitle")}</Text>
            {!plan ? (
              <Text style={styles.sectionSubtitle}>{t(locale, "planUnavailable")}</Text>
            ) : plan.length === 0 ? (
              <Text style={styles.sectionSubtitle}>{t(locale, "planEmpty")}</Text>
            ) : transferBuckets(plan).map(([code, rows]) => (
              <View key={code}>
                <Text style={[styles.balanceName, { marginTop: 8 }]}>{code}</Text>
                {rows.map((row, index) => (
                  <View key={`${row.from_user}-${row.to_user}-${index}`} wrap={false} style={[styles.settlementCard, rowDirection]}>
                    <Text style={{ flex: 1 }}>{t(locale, "planFrom")}: {names.get(row.from_user) || t(locale, "unknown")}</Text>
                    <Text style={{ flex: 1 }}>{t(locale, "planTo")}: {names.get(row.to_user) || t(locale, "unknown")}</Text>
                    <Text style={[styles.settlementAmount, { direction: "ltr" }]}>
                      {formatTransfer(row, rtl ? "en-US" : locale) ?? t(locale, "planUnavailable")}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
            <View style={styles.pageBreak} />

            {allSettlements.length > 0 && (
              <>
                <Text style={styles.sectionTitle} minPresenceAhead={100}>{t(locale, "settlementsSection")}</Text>
                <Text style={styles.sectionSubtitle}>
                  {locale === "ar"
                    ? `${completedSettlements.length} مكتملة · ${pendingSettlements.length} معلقة`
                    : `${completedSettlements.length} completed · ${pendingSettlements.length} pending`
                  }
                </Text>

                {allSettlements.map((settlement) => (
                  <View style={[styles.settlementCard, rowDirection]} key={settlement.id} wrap={false}>
                    <Text style={styles.settlementArrow}>{rtl ? "←" : ">"}</Text>
                    <View style={styles.settlementNames}>
                      <Text style={{ fontSize: 9, color: BRAND.dark }}>
                        {settlement.from_profile?.display_name || t(locale, "unknown")}
                      </Text>
                      <Text style={{ fontSize: 8, color: BRAND.slate }}>
                        {t(locale, "paidVerb")} {settlement.to_profile?.display_name || t(locale, "unknown")}
                      </Text>
                    </View>
                    <Text style={[styles.settlementAmount, { direction: "ltr" }]}>
                      {formatPdfStoredAmount(settlement.amount, group.currency || "USD", locale)}
                    </Text>
                    <View style={styles.settlementStatus}>
                      <Text style={[styles.statusBadge, {
                        backgroundColor: settlement.status === "completed" ? BRAND.greenBg : settlement.status === "pending" ? "#FEF3C7" : BRAND.redBg,
                        color: settlement.status === "completed" ? BRAND.emerald : settlement.status === "pending" ? BRAND.amber : BRAND.red,
                      }]}>
                        {locale === "ar"
                          ? (settlement.status === "completed" ? "مكتملة" : settlement.status === "pending" ? "معلقة" : "مرفوضة")
                          : settlement.status
                        }
                      </Text>
                      <Text style={{ fontSize: 7, color: BRAND.slateLight, marginTop: 2 }}>
                        {formatDate(settlement.created_at, locale)}
                      </Text>
                    </View>
                  </View>
                ))}
              </>
            )}

          </View>
          <ReportFooter locale={locale} />
      </Page>
    </Document>
  );
}
