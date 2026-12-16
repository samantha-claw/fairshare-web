"use client";

import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import { Split, Scale, ArrowLeftRight, Languages } from "lucide-react";

// #27: this section used to animate four invented usage counters (10,000 users, 50,000 expenses,
// 50 countries, $2M tracked) under the heading "Trusted by thousands worldwide". Those are claims
// about real usage on a public page, and the counters also reset to 0 whenever the section left the
// viewport. LEAD's ruling: no invented numbers. The section now states what the product does.
const ITEMS = [
  { key: "splits", icon: Split },
  { key: "balances", icon: Scale },
  { key: "settlements", icon: ArrowLeftRight },
  { key: "languages", icon: Languages },
] as const;

export function StatsSection() {
  const t = useTranslations("landing.stats");

  return (
    <section className="py-24 px-4 sm:px-6 bg-surface">
      <div className="mx-auto max-w-6xl">
        {/* Section header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="text-center mb-16"
        >
          <span className="text-sm font-medium text-text-secondary uppercase tracking-wide">
            {t("sectionLabel")}
          </span>
          <h2 className="mt-4 text-3xl font-bold text-text-primary sm:text-4xl">
            {t("title")}
          </h2>
          <p className="mt-4 max-w-2xl mx-auto text-text-secondary">
            {t("subtitle")}
          </p>
        </motion.div>

        {/* Capability grid */}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {ITEMS.map(({ key, icon: Icon }, index) => (
            <motion.div
              key={key}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: index * 0.1 }}
              className="flex flex-col rounded-2xl border border-border bg-background p-6 transition-colors hover:border-border-2"
            >
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-surface-2 text-text-primary">
                <Icon className="h-7 w-7" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-text-primary">
                {t(`items.${key}.label`)}
              </h3>
              <p className="mt-2 text-sm text-text-secondary">
                {t(`items.${key}.detail`)}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
