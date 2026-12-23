"use client";

import {
  useEffect,
  useState,
  type CSSProperties,
  type ComponentType,
  type ReactNode,
} from "react";
import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";

// ─── Types ──────────────────────────────────────────────
interface EmptyStateAction {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
}

interface EmptyStateProps {
  /** Inline SVG / React illustration component */
  illustration?: ReactNode;
  /** Remote .lottie URL — takes precedence over illustration */
  animationUrl?: string;
  /** Bold headline */
  title: string;
  /** Supporting body copy */
  description: string;
  /** Primary CTA */
  action?: EmptyStateAction;
  /** Optional secondary link-style CTA */
  secondaryAction?: EmptyStateAction;
  /** Extra wrapper classes */
  className?: string;
}

// ─── Animation Variants ─────────────────────────────────
const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.12, delayChildren: 0.1 },
  },
} as const;

const item = {
  hidden: { opacity: 0, y: 18 },
  show: {
    opacity: 1,
    y: 0,
    transition: { type: "spring" as const, stiffness: 260, damping: 20 },
  },
} as const;

const illustrationVariant = {
  hidden: { opacity: 0, scale: 0.85 },
  show: {
    opacity: 1,
    scale: 1,
    transition: { type: "spring" as const, stiffness: 200, damping: 18 },
  },
} as const;

// ─── Lottie Player (lazy) ───────────────────────────────
function LottiePlayer({ src }: { src: string }) {
  const [Player, setPlayer] = useState<ComponentType<{
    src: string;
    loop?: boolean;
    autoplay?: boolean;
    style?: CSSProperties;
  }> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let isMounted = true;

    import("@lottiefiles/dotlottie-react")
      .then((mod) => {
        if (isMounted) {
          setPlayer(() => mod.DotLottieReact);
        }
      })
      .catch(() => {
        if (isMounted) {
          setLoadFailed(true);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  if (loadFailed || !Player) {
    return null;
  }

  return (
    <Player
      src={src}
      loop
      autoplay
      style={{ width: "100%", maxWidth: 260, height: "auto" }}
    />
  );
}

// ─── Component ──────────────────────────────────────────
export function EmptyState({
  illustration,
  animationUrl,
  title,
  description,
  action,
  secondaryAction,
  className = "",
}: EmptyStateProps) {
  return (
    <motion.div
      variants={container}
      initial="hidden"
      animate="show"
      className={`relative mx-auto w-full max-w-lg ${className}`}
    >
      {/* ── Outer Card ── */}
      <div className="relative overflow-hidden rounded-2xl border-2 border-dashed border-border bg-surface/70 px-6 py-10 text-center backdrop-blur-sm sm:px-10 sm:py-14">
        {/* Subtle gradient glow */}
        <div className="pointer-events-none absolute -top-24 start-1/2 -z-10 h-64 w-64 -translate-x-1/2 rtl:translate-x-1/2 rounded-full bg-indigo-100/60 blur-3xl" />

        {/* ── Illustration / Animation ── */}
        <motion.div
          variants={illustrationVariant}
          className="mx-auto mb-6 flex w-full max-w-[220px] items-center justify-center sm:max-w-[260px]"
        >
          {animationUrl ? (
            <LottiePlayer src={animationUrl} />
          ) : illustration ? (
            illustration
          ) : (
            /* Absolute fallback — sparkles icon */
            <div className="flex h-28 w-28 items-center justify-center rounded-full bg-indigo-50">
              <Sparkles className="h-12 w-12 text-indigo-600" />
            </div>
          )}
        </motion.div>

        {/* ── Title ── */}
        <motion.h3
          variants={item}
          className="text-lg font-bold tracking-tight text-text-primary sm:text-xl"
        >
          {title}
        </motion.h3>

        {/* ── Description ── */}
        <motion.p
          variants={item}
          className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-text-secondary sm:text-[15px]"
        >
          {description}
        </motion.p>

        {/* ── Actions ── */}
        {(action || secondaryAction) && (
          <motion.div
            variants={item}
            className="mt-6 flex flex-col items-center gap-3 sm:flex-row sm:justify-center"
          >
            {action && (
              <button
                type="button"
                onClick={action.onClick}
                className="inline-flex items-center gap-2 rounded-xl bg-text-primary px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all duration-200 hover:bg-indigo-700 active:scale-[0.97]"
              >
                {action.icon}
                {action.label}
              </button>
            )}
            {secondaryAction && (
              <button
                type="button"
                onClick={secondaryAction.onClick}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary"
              >
                {secondaryAction.label}
              </button>
            )}
          </motion.div>
        )}

        {/* ── Agent Split watermark ── */}
        <motion.p
          variants={item}
          className="mt-8 text-[10px] font-bold uppercase tracking-widest text-text-tertiary"
        >
          — Agent Split was here —
        </motion.p>
      </div>
    </motion.div>
  );
}