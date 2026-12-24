"use client";

import { useState, useEffect } from "react";
import { useTranslations, useLocale } from "next-intl";
import { formatMoney, toMinorUnitsOrNull } from "@/lib/money";
import { motion, useSpring, useTransform, animate } from "framer-motion";
import {
  Wallet,
  TrendingUp,
  TrendingDown,
  Eye,
  EyeOff,
  Users,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Avatar } from "@/components/ui/avatar";
import { bucketByCurrency, formatBalanceAmount } from "@/lib/currency-balances";
import type { CurrencyBalance } from "@/types/group";

interface OverviewTabProps {
  totalGroupExpensesMinor: number;
  /** How many expenses the total had to leave out because they could not be read exactly. */
  totalGroupExpensesSkipped: number;
  /**
   * #615: expenses recorded in a currency other than the group's, each already summed in its own minor
   * units. They are listed beside the total, never added to it - the group's currency is the figure
   * that leads, and a second currency is a second figure rather than a conversion.
   */
  totalGroupExpensesByCurrency: { currency: string; minor: number }[];
  myNetBalance: number;
  balances: CurrencyBalance[] | null;
  currency: string;
  currentUserId: string | null;
}

// Animated Balance Card Component
interface AnimatedBalanceCardProps {
  title: string;
  subtitle: string;
  /** The amount in the currency's minor units (#112), or null when it cannot be read exactly. */
  amountMinor: number | null;
  currency: string;
  isPositive?: boolean | null;
  isVisible: boolean;
  onToggleVisibility: () => void;
  icon: React.ReactNode;
  accentColor?: "positive" | "negative" | "neutral";
  locale: string;
}

function AnimatedBalanceCard({
  title,
  subtitle,
  amountMinor,
  currency,
  isPositive,
  isVisible,
  onToggleVisibility,
  icon,
  accentColor = "neutral",
  locale,
}: AnimatedBalanceCardProps) {
  const t = useTranslations("overviewTab");
  const springValue = useSpring(0, { damping: 100, stiffness: 100 });
  // #112: the animation runs on minor units and the integer is formatted, so the frame-by-frame
  // value never becomes a float major amount the formatter has to round.
  const displayValue = useTransform(springValue, (latest) => {
    return formatMoney(Math.round(latest), currency, locale);
  });

  useEffect(() => {
    const controls = animate(springValue, Math.abs(amountMinor ?? 0), {
      duration: 2,
      ease: "easeOut",
    });
    return () => controls.stop();
  }, [amountMinor, springValue]);

  const getAccentClasses = () => {
    if (accentColor === "positive") {
      return "from-positive/10 via-background to-background";
    }
    if (accentColor === "negative") {
      return "from-negative/10 via-background to-background";
    }
    return "from-surface-2 via-background to-background";
  };

  const getIconBgClass = () => {
    if (accentColor === "positive") {
      return "bg-positive/10";
    }
    if (accentColor === "negative") {
      return "bg-negative/10";
    }
    return "bg-surface-2";
  };

  const visibilityLabel = isVisible ? t("hideFinancialData") : t("showFinancialData");

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className={`rounded-3xl border border-border bg-gradient-to-br ${getAccentClasses()} p-6 shadow-lg relative overflow-hidden`}
    >
      {/* Animated background glow */}
      <motion.div
        className="absolute w-32 h-32 rounded-full bg-text-primary/5 blur-3xl"
        animate={{
          top: ["10%", "70%", "10%"],
          left: ["10%", "80%", "10%"],
        }}
        transition={{
          duration: 15,
          repeat: Infinity,
          ease: "linear",
        }}
      />

      <div className="relative z-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${getIconBgClass()}`}>
              {icon}
            </div>
            <div>
              <h2 className="text-base font-semibold text-text-primary">{title}</h2>
              <p className="text-xs text-text-secondary">{subtitle}</p>
            </div>
          </div>
          <button
            onClick={onToggleVisibility}
            className="flex items-center justify-center w-8 h-8 rounded-full bg-surface-2 hover:bg-surface-2/80 transition-colors"
            aria-label={visibilityLabel}
            aria-pressed={isVisible}
          >
            {isVisible ? (
              <EyeOff className="w-4 h-4 text-text-secondary" />
            ) : (
              <Eye className="w-4 h-4 text-text-secondary" />
            )}
          </button>
        </div>

        {/* Balance Amount */}
        <div className="flex items-baseline gap-2">
          {isVisible ? (
            amountMinor === null ? (
              // #112 review: a value that is not an amount of this currency reads as absent rather
              // than as 0, which is the figure on this screen a user is most likely to trust.
              <span className="text-4xl font-bold tracking-tight text-text-primary">—</span>
            ) : (
              <motion.span className="text-4xl font-bold tracking-tight text-text-primary">
                {displayValue}
              </motion.span>
            )
          ) : (
            <span className="text-4xl font-bold tracking-tight text-text-primary">
              ••••••
            </span>
          )}
        </div>

        {/* Status indicator */}
        {isPositive !== null && isPositive !== undefined && (
          <div className="flex items-center gap-2 mt-3">
            <span
              className={`flex items-center justify-center rounded-full p-1 ${
                isPositive ? "bg-positive/20" : "bg-negative/20"
              }`}
            >
              {isPositive ? (
                <ArrowUpRight className="w-3 h-3 text-positive" />
              ) : (
                <ArrowDownRight className="w-3 h-3 text-negative" />
              )}
            </span>
            <p className="text-sm text-text-secondary">
              <span
                className={`font-semibold ${
                  isPositive ? "text-positive" : "text-negative"
                }`}
              >
                {isPositive ? t("youAreOwed") : t("youOwe")}
              </span>
            </p>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export function OverviewTab({
  totalGroupExpensesMinor,
  totalGroupExpensesSkipped,
  totalGroupExpensesByCurrency,
  myNetBalance,
  balances,
  currency,
  currentUserId,
}: OverviewTabProps) {
  const t = useTranslations("overviewTab");
  const tBalances = useTranslations("balances");
  const locale = useLocale();
  const [showTotal, setShowTotal] = useState(true);
  const [showMyBalance, setShowMyBalance] = useState(true);
  const [showGroupBalances, setShowGroupBalances] = useState(false);

  const isPositive = myNetBalance > 0;

  const getBalanceStatusText = (isPositiveBalance: boolean, isCurrentUser: boolean): string => {
    if (isPositiveBalance) {
      return isCurrentUser ? t("youAreOwed") : t("isOwed");
    }
    return isCurrentUser ? t("youOwe") : t("owes");
  };

  return (
    <div className="space-y-6">
      {/* Balance Cards Grid */}
      <div className="grid gap-4 sm:grid-cols-2">
        {/* Total Group Expenses */}
        <AnimatedBalanceCard
          title={t("totalExpenses")}
          subtitle={t("allGroupExpenses")}
          amountMinor={totalGroupExpensesMinor}
          currency={currency}
          isVisible={showTotal}
          onToggleVisibility={() => setShowTotal(!showTotal)}
          icon={<Wallet className="w-5 h-5 text-text-primary" />}
          accentColor="neutral"
          locale={locale}
        />

        {/* My Balance */}
        <AnimatedBalanceCard
          title={t("myBalance")}
          subtitle={t("yourNetPosition")}
          amountMinor={toMinorUnitsOrNull(Math.abs(myNetBalance), currency)}
          currency={currency}
          isPositive={myNetBalance !== 0 ? isPositive : null}
          isVisible={showMyBalance}
          onToggleVisibility={() => setShowMyBalance(!showMyBalance)}
          icon={
            myNetBalance > 0 ? (
              <TrendingUp className="w-5 h-5 text-positive" />
            ) : myNetBalance < 0 ? (
              <TrendingDown className="w-5 h-5 text-negative" />
            ) : (
              <Wallet className="w-5 h-5 text-text-secondary" />
            )
          }
          accentColor={
            myNetBalance > 0 ? "positive" : myNetBalance < 0 ? "negative" : "neutral"
          }
          locale={locale}
        />
      </div>

      {/* #112 review: the total leaves out any expense it could not read exactly, so the screen says
          so instead of showing a figure that reads as the whole group's. */}
      {/* #615: a group can hold rows in more than one currency - `expenses.currency` is per row, and a
          group whose currency changed keeps its old rows. They are summed in their own minor units and
          listed here rather than added to the total above, because adding them is only right when the
          two currencies share an exponent and never right when they do not. No conversion: this app has
          no rate to convert with, and inventing one would make the figure a guess. */}
      {totalGroupExpensesByCurrency.length > 0 && (
        <p className="text-xs text-text-tertiary">
          {t("alsoRecorded", {
            amounts: totalGroupExpensesByCurrency
              .map(({ currency: rowCurrency, minor }) =>
                // Each amount is an LTR run inside an RTL sentence, so it carries its own isolate, the
                // way every other amount interpolated into a sentence does.
                "\u2068" + formatMoney(minor, rowCurrency, locale) + "\u2069"
              )
              .join(" \u00b7 "),
          })}
        </p>
      )}

      {totalGroupExpensesSkipped > 0 && (
        <p className="text-xs text-text-tertiary">
          {t("skippedNotice", { count: totalGroupExpensesSkipped })}
        </p>
      )}

      {/* Group Balances Section */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, delay: 0.2 }}
        className="rounded-3xl border border-border bg-surface overflow-hidden shadow-lg"
      >
        {/* Header with Eye Toggle */}
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-surface-2 flex items-center justify-center">
              <Users className="w-5 h-5 text-text-primary" />
            </div>
            <div>
              <h3 className="font-semibold text-text-primary">{t("groupBalances.title")}</h3>
              <p className="text-xs text-text-secondary">{t("groupBalances.subtitle")}</p>
            </div>
          </div>
          <button
            onClick={() => setShowGroupBalances(!showGroupBalances)}
            className="flex items-center justify-center w-8 h-8 rounded-full bg-surface-2 hover:bg-surface-2/80 transition-colors"
            aria-label={showGroupBalances ? t("hideFinancialData") : t("showFinancialData")}
            aria-pressed={showGroupBalances}
          >
            {showGroupBalances ? (
              <EyeOff className="w-4 h-4 text-text-secondary" />
            ) : (
              <Eye className="w-4 h-4 text-text-secondary" />
            )}
          </button>
        </div>

        {/* Balances List */}
        <div className="p-5">
          {balances === null ? (
            <p className="text-sm text-text-secondary">{tBalances("unavailable")}</p>
          ) : balances.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-surface-2/50 p-8 text-center">
              <p className="text-sm text-text-secondary">
                {t("noBalances")}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {bucketByCurrency(balances).map(([code, rows]) => (
                <section key={code} aria-label={code} className="divide-y divide-border">
                  <h4 className="pb-2 text-xs font-semibold text-text-secondary"><bdi>{code}</bdi></h4>
                  {rows.map((bal, index) => {
                const balIsPositive = bal.net_balance > 0;
                const balIsSettled = bal.net_balance === 0;
                const isCurrentUser = currentUserId === bal.user_id;

                return (
                  <motion.div
                    key={bal.user_id}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.05 }}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <Link
                      href={`/dashboard/profile/${bal.user_id}`}
                      className="flex min-w-0 flex-1 items-center gap-3 hover:opacity-80 transition-opacity"
                    >
                      <Avatar
                        src={bal.avatar_url}
                        name={bal.display_name}
                        size="md"
                      />
                      <span className="truncate text-sm font-medium text-text-primary">
                        {bal.display_name}
                        {isCurrentUser && (
                          <span className="text-text-tertiary ms-1">{t("member.you")}</span>
                        )}
                      </span>
                    </Link>

                    <div className="shrink-0 text-end">
                      {balIsSettled ? (
                        <span className="inline-flex items-center rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-text-tertiary">
                          {t("status.settled")}
                        </span>
                      ) : showGroupBalances ? (
                        <div className="flex flex-col items-end">
                          <span
                            className={`flex items-center gap-1 text-base font-bold tabular-nums ${
                              balIsPositive ? "text-positive" : "text-negative"
                            }`}
                          >
                            {balIsPositive ? (
                              <ArrowUpRight className="w-4 h-4" />
                            ) : (
                              <ArrowDownRight className="w-4 h-4" />
                            )}
                            <bdi>{formatBalanceAmount(bal.net_balance, bal.currency, locale) ?? tBalances("unavailable")}</bdi>
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              balIsPositive ? "text-positive" : "text-negative"
                            }`}
                          >
                            {getBalanceStatusText(balIsPositive, isCurrentUser)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-base font-medium text-text-tertiary">
                          ••••••
                        </span>
                      )}
                    </div>
                  </motion.div>
                );
                  })}
                </section>
              ))}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
