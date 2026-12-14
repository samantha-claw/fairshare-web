"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useState } from "react";

import { cn, getAvatarGradient, getInitials } from "@/lib/utils";

// ==========================================
// 🧩 TYPES
// ==========================================
interface AvatarProps {
  src?: string;
  name: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl" | "2xl" | "3xl";
  className?: string;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
const sizeMap = {
  xs: "h-5 w-5 text-[10px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-12 w-12 text-base",
  xl: "h-14 w-14 text-lg",
  "2xl": "h-16 w-16 text-xl",
  "3xl": "h-32 w-32 text-4xl",
};

export function Avatar({ src, name, size = "md", className }: AvatarProps) {
  // Which source failed, not just "something failed": the same component instance renders a
  // different person when a list re-sorts, and the fallback must not stick to the new one.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showInitials = !src || failedSrc === src;

  if (showInitials) {
    return (
      <div
        role="img"
        aria-label={name}
        className={cn(
          `${sizeMap[size]} flex items-center justify-center rounded-full font-bold text-white ring-1 ring-gray-200`,
          getAvatarGradient(name || getInitials(name)),
          className
        )}
      >
        <span aria-hidden="true">{getInitials(name)}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      onError={() => setFailedSrc(src)}
      className={cn(
        `${sizeMap[size]} rounded-full object-cover ring-1 ring-gray-200`,
        className
      )}
    />
  );
}
