"use client";

import { Direction } from "radix-ui";
import { cn } from "@/lib/utils";

interface ProgressiveBlurProps {
  className?: string;
  direction?: "left" | "right";
  blurIntensity?: number;
}

export function ProgressiveBlur({
  className,
  direction = "right",
  blurIntensity = 1,
}: ProgressiveBlurProps) {
  // #510: the side is logical, so the class and the mask have to move together. `direction="left"`
  // means the edge the content enters from - the start edge - and `"right"` the end edge. In Arabic
  // those are the opposite physical sides, so a class swapped without the mask leaves the blur on the
  // wrong edge and fading the wrong way. `useDirection` reads the same provider the rest of the app
  // does and defaults to ltr outside one.
  const dir = Direction.useDirection();
  const atStart = direction === "left";
  const gradientDirection = atStart !== (dir === "rtl") ? "to right" : "to left";

  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-y-0 w-20",
        atStart ? "start-0" : "end-0",
        className
      )}
      style={{
        backdropFilter: `blur(${blurIntensity}px)`,
        WebkitBackdropFilter: `blur(${blurIntensity}px)`,
        maskImage: `linear-gradient(${gradientDirection}, black, transparent)`,
        WebkitMaskImage: `linear-gradient(${gradientDirection}, black, transparent)`,
      }}
    />
  );
}
