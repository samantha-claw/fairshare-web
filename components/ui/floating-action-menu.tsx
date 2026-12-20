"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

type FloatingActionMenuProps = {
  options: {
    label: string;
    onClick: () => void;
    Icon?: React.ReactNode;
  }[];
  className?: string;
};

export function FloatingActionMenu({
  options,
  className,
}: FloatingActionMenuProps) {
  const t = useTranslations("floatingActionMenu");
  const [isOpen, setIsOpen] = useState(false);

  const toggleMenu = () => {
    setIsOpen(!isOpen);
  };

  return (
    // #73: `end-*` rather than `right-*`, because the sidebar is the first flex child and so sits on the
    // right in Arabic; `bottom-28` clears the mobile tab bar, whose pill tops out about 100px from the
    // bottom (`fixed bottom-4` plus an 84px pill).
    <div className={cn("fixed bottom-28 end-4 md:bottom-8 md:end-8 z-[60]", className)}>
      <button
        onClick={toggleMenu}
        aria-label={t("toggleMenu")}
        aria-expanded={isOpen}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-text-primary text-surface shadow-lg transition-all hover:opacity-90"
      >
        <motion.div
          animate={{ rotate: isOpen ? 45 : 0 }}
          transition={{
            duration: 0.3,
            ease: "easeInOut",
            type: "spring",
            stiffness: 300,
            damping: 20,
          }}
        >
          <Plus className="h-6 w-6" />
        </motion.div>
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, x: 10, y: 10, filter: "blur(10px)" }}
            animate={{ opacity: 1, x: 0, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, x: 10, y: 10, filter: "blur(10px)" }}
            transition={{
              duration: 0.4,
              type: "spring",
              stiffness: 300,
              damping: 20,
              delay: 0.05,
            }}
            // #346: `right-0` inside an `end-4` root put the menu off the left edge in Arabic - the
            // physical property anchored to the FAB's right while the FAB itself sits on the left, so
            // both items hung 40px outside a 390px viewport. Same shape as #73, one level in.
            className="absolute bottom-16 end-0"
          >
            <div className="flex flex-col items-end gap-2">
              {options.map((option, index) => (
                <motion.button
                  key={index}
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  transition={{
                    duration: 0.3,
                    delay: index * 0.05,
                  }}
                  onClick={option.onClick}
                  // #346: the labels are actions now ("Add Expense", "Settle Up") rather than the short
                  // tab names, and at 390 wide they wrapped onto two lines inside a right-anchored pill.
                  className="flex items-center gap-2 whitespace-nowrap rounded-xl bg-surface border border-border px-4 py-2.5 text-sm font-medium text-text-primary shadow-lg backdrop-blur-sm transition-all hover:bg-surface-2"
                >
                  {option.Icon}
                  <span>{option.label}</span>
                </motion.button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Backdrop */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={toggleMenu}
            className="fixed inset-0 z-[-1] bg-black/20"
          />
        )}
      </AnimatePresence>
    </div>
  );
}
