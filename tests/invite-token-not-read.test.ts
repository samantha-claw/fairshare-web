import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// #34, app half, against the #268 contract. Two things must stay true after this change, and neither is
// visible from a single unit test:
//
//  1. Nothing in the app reads `invite_token` again. The column is dropped by #268, and the old
//     fallback in the group page did not crash when it was missing: it produced an empty token and a
//     share link that could not join. A silent fallback is the failure mode, so the source is checked.
//  2. The scanned-link path does not rebuild a join URL by hand. It did, and a scanned link without a
//     token became a tokenless invite the join page could never accept.
//
// These are source assertions on purpose: they pin the shape that the behavioural tests cannot see.

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const catalog = (locale: string): Record<string, never> =>
  JSON.parse(read(`messages/${locale}.json`));

describe("#34 the app stops reading the dropped column", () => {
  it("the group page does not read the invite_token column", () => {
    const page = read("app/[locale]/dashboard/groups/[id]/page.tsx");
    // The property access is what the old fallback did: `(data.group as any).invite_token`. The RPC
    // name `reset_group_invite_token` stays, so this matches the read and not the string.
    expect(page).not.toMatch(/\.invite_token/);
  });

  it("the group page builds its share link through the one helper that refuses an empty token", () => {
    const page = read("app/[locale]/dashboard/groups/[id]/page.tsx");
    expect(page).toContain("buildJoinUrl(");
  });

  it("the scanner judges a scanned link instead of rebuilding one", () => {
    const scanner = read("components/modals/qr/qr-scanner-modal.tsx");
    expect(scanner).toContain("scannedJoinTarget(");
    // The old shape: a tokenless fallback URL assembled by hand.
    expect(scanner).not.toMatch(/\?id=\$\{groupId\}/);
  });
});

describe("#34 the new states are worded in both locales", () => {
  const keys: Array<[string, string]> = [
    ["qrShareModal", "noActiveLink"],
    ["qrShareModal", "activeLinkUntil"],
    ["qrShareModal", "managedByOwner"],
    ["qrShareModal", "createLink"],
    ["qrScannerModal", "inviteNeedsToken"],
  ];

  it.each(["en", "ar"])("has every key in %s", (locale) => {
    const messages = catalog(locale) as unknown as Record<string, Record<string, string>>;
    for (const [section, key] of keys) {
      const value = messages[section]?.[key];
      expect(typeof value, `${locale}: ${section}.${key}`).toBe("string");
      expect(value.trim().length, `${locale}: ${section}.${key} is empty`).toBeGreaterThan(5);
    }
  });

  it("keeps the expiry sentence's placeholder in both locales", () => {
    for (const locale of ["en", "ar"]) {
      const messages = catalog(locale) as unknown as Record<string, Record<string, string>>;
      expect(messages.qrShareModal.activeLinkUntil).toContain("{date}");
    }
  });
});
