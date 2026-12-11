// lib/logger.ts
const isDev = process.env.NODE_ENV === "development";

export const logger = {
  info: (...args: unknown[]) => {
    if (isDev) console.log("[FairShare]", ...args);
  },
  warn: (...args: unknown[]) => {
    if (isDev) console.warn("[FairShare]", ...args);
  },
  error: (...args: unknown[]) => {
    // Always log errors, even in production
    console.error("[FairShare Error]", ...args);
  },
  debug: (...args: unknown[]) => {
    if (isDev) console.debug("[FairShare Debug]", ...args);
  },
};