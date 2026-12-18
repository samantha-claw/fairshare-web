// @vitest-environment jsdom
// Owner decision 2026-12-18 17:32 EET: the push toggle is hidden this sprint. The browser can receive
// a push (#341) and a rotated subscription is reconciled (#342), but nothing can send one - there is
// no sender, no VAPID private key, and no secrets are being issued. A switch that can only fail is
// worse than no switch: it invites the user to turn something on that will never arrive.
//
// This is a wiring test and it says so: what it pins is that the settings page stops rendering the
// switch, not how the switch behaves. The component keeps its own behavioural tests, because it is
// kept for the post-sprint push issue rather than deleted.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const settingsPage = join(root, "app", "[locale]", "dashboard", "settings", "page.tsx");

describe("#46 the push toggle is not offered while nothing can send a push", () => {
  it("is not rendered by the settings page", () => {
    const page = readFileSync(settingsPage, "utf8");
    // Checked against the JSX, not the word: the page explains in a comment why it is gone, and a
    // test that failed on the explanation would be testing the comment.
    expect(page).not.toMatch(/<NotificationSettings\s*\/>/);
    expect(page).not.toMatch(/import\s*\{[^}]*NotificationSettings[^}]*\}/);
  });

  it("keeps the component and its tests for the post-sprint push issue", () => {
    // Hidden, not deleted: the receive path, the rotation listener and #240's delete fix should be
    // the starting point for the real feature rather than something to re-fix.
    expect(existsSync(join(root, "components", "notification-settings.tsx"))).toBe(true);
    expect(existsSync(join(root, "tests", "push-subscription-delete.test.tsx"))).toBe(true);
    expect(existsSync(join(root, "tests", "push-subscription-mount.test.tsx"))).toBe(true);
  });

  it("still reconciles a rotated subscription, because that listener is not the toggle", () => {
    // The listener lives in the root layout's registrar and is unaffected by hiding the switch. If
    // hiding the toggle had taken the listener with it, a rotation would silently leave a dead row.
    const registrar = readFileSync(join(root, "components", "pwa", "pwa-install.tsx"), "utf8");
    expect(registrar).toMatch(/reconcileRotatedSubscription/);
    expect(registrar).toMatch(/addEventListener\(\s*["']message["']/);
  });
});
