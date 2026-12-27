"use client";

import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export function FAQSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const t = useTranslations("landing.faq");

  const faqs = [
    { question: t("items.q1"), answer: t("items.a1") },
    { question: t("items.q2"), answer: t("items.a2") },
    { question: t("items.q3"), answer: t("items.a3") },
    { question: t("items.q4"), answer: t("items.a4") },
    { question: t("items.q5"), answer: t("items.a5") },
    { question: t("items.q6"), answer: t("items.a6") },
  ];

  return (
    <section id="faq" className="py-24 px-4 sm:px-6 bg-surface">
      <div className="mx-auto max-w-3xl">
        {/* Section header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="text-center mb-12"
        >
          <span className="text-sm font-medium text-text-secondary uppercase tracking-wide">
            {t("sectionLabel")}
          </span>
          <h2 className="mt-4 text-3xl font-bold text-text-primary sm:text-4xl">
            {t("title")}
          </h2>
          <p className="mt-4 text-text-secondary">
            {t("subtitle")}
          </p>
        </motion.div>

        {/* FAQ items */}
        <div className="space-y-4">
          {faqs.map((faq, index) => (
            <motion.div
              key={index}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.3, delay: index * 0.05 }}
              className="border border-border rounded-2xl bg-background overflow-hidden"
            >
              <button
                id={`faq-button-${index}`}
                onClick={() => setOpenIndex(openIndex === index ? null : index)}
                aria-expanded={openIndex === index}
                aria-controls={`faq-panel-${index}`}
                // #170 review: the row lives inside an `overflow-hidden` rounded container, and the
                // global focus outline is painted 2-4px *outside* the border box - so the container
                // clipped every pixel of it and the row showed no indicator at all.
                //
                // The ring is drawn inside the row instead, as an inset box-shadow rather than an
                // outline with a negative offset. The outline rule is unlayered CSS and these
                // utilities live in a layer, so an unlayered rule wins over a layered utility whatever
                // its specificity: `-outline-offset-2` never applied, which is how the first version of
                // this fix painted nothing and still looked right in the diff. A box-shadow does not
                // compete with the outline rule at all. The radius matches the container so the ring
                // follows the rounded edge instead of cutting a rectangle across it, and the colour is
                // the same `--focus-ring` token the global rule uses, so this row cannot drift from
                // the rest of the app.
                className="w-full flex items-center justify-between p-6 text-start rounded-2xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
              >
                <span className="font-medium text-text-primary pe-4">
                  {faq.question}
                </span>
                <ChevronDown
                  className={cn(
                    "h-5 w-5 text-text-tertiary transition-transform duration-300 flex-shrink-0",
                    openIndex === index && "rotate-180"
                  )}
                />
              </button>
              <div
                id={`faq-panel-${index}`}
                aria-labelledby={`faq-button-${index}`}
                role="region"
                className={cn(
                  "overflow-hidden transition-all duration-300",
                  openIndex === index ? "max-h-96 pb-6" : "max-h-0"
                )}
              >
                <p className="px-6 text-text-secondary leading-relaxed">
                  {faq.answer}
                </p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
