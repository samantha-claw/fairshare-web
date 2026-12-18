"use client";

import {
  UtensilsCrossed,
  Car,
  Home,
  Film,
  ShoppingCart,
  Heart,
  BookOpen,
  Plane,
  Zap,
  Package,
  type LucideProps,
} from "lucide-react";
import type { ExpenseCategory } from "@/types/group";

const CATEGORY_ICON_MAP: Record<ExpenseCategory, React.ComponentType<LucideProps>> = {
  food: UtensilsCrossed,
  transport: Car,
  housing: Home,
  entertainment: Film,
  shopping: ShoppingCart,
  health: Heart,
  education: BookOpen,
  travel: Plane,
  utilities: Zap,
  other: Package,
};

export const CATEGORY_COLORS: Record<ExpenseCategory, string> = {
  food: "#f97316",
  transport: "#3b82f6",
  housing: "#8b5cf6",
  entertainment: "#ec4899",
  shopping: "#14b8a6",
  health: "#ef4444",
  education: "#f59e0b",
  travel: "#06b6d4",
  utilities: "#6366f1",
  other: "#6b7280",
};

export const CATEGORY_COLOR_MAP = CATEGORY_COLORS;

interface CategoryIconProps extends LucideProps {
  category: ExpenseCategory | string;
  showBackground?: boolean;
  /**
   * How the icon is coloured.
   *
   * `category` (the default) keeps the per-category hue. That is right where the colour carries
   * meaning: the pie chart and the analysis bars use the same hue for the same category, so the
   * reader can match a slice to a legend.
   *
   * `inherit` drops the hue and uses `currentColor`, for the places where the colour is decoration.
   * The category picker in the expense dialog is one: ten saturated hues in a two-row grid say
   * nothing a reader can use, and they are the least monochrome surface in the app (AGENTS.md:
   * "Monochrome"). The glyph still distinguishes the options, and the selected chip keeps its own
   * surface and border, so nothing is lost by dropping the colour there.
   */
  tone?: "category" | "inherit";
}

export function CategoryIcon({
  category,
  showBackground = false,
  tone = "category",
  ...props
}: CategoryIconProps) {
  const Icon = CATEGORY_ICON_MAP[category as ExpenseCategory] || Package;
  const color = CATEGORY_COLORS[category as ExpenseCategory] || "#6b7280";

  if (tone === "inherit") {
    // No inline colour at all: `currentColor` comes from the button's text colour, so the icon
    // follows the chip's own state instead of fighting it.
    if (showBackground) {
      return (
        <div className="flex items-center justify-center rounded-xl bg-surface-2">
          <Icon {...props} />
        </div>
      );
    }
    return <Icon {...props} />;
  }

  if (showBackground) {
    return (
      <div
        className="flex items-center justify-center rounded-xl"
        style={{ backgroundColor: `${color}15` }}
      >
        <Icon style={{ color }} {...props} />
      </div>
    );
  }

  return <Icon style={{ color }} {...props} />;
}
