// #46 — the app registered a service worker that nothing generated. `public/sw.js` did not exist, was
// gitignored, and the PWA plugin that would have produced it was declared and never wired, so
// `registerServiceWorker()` threw and every push path ended in a generic error.
//
// This is a source-level test and it says so: it reads the shipped file, because the behaviour that
// matters is "a browser can load this exact file at /sw.js and it handles a push". A jsdom test cannot
// run a service worker, and pretending otherwise would be the kind of coverage that passes while the
// feature is broken.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const workerPath = join(root, "public", "sw.js");

function readWorker(): string {
  return readFileSync(workerPath, "utf8");
}

describe("#46 the service worker the app registers actually exists", () => {
  it("is in public/, which is where /sw.js is served from", () => {
    expect(existsSync(workerPath)).toBe(true);
  });

  it("is not ignored by git, or it would exist locally and not in the build", () => {
    const ignore = readFileSync(join(root, ".gitignore"), "utf8");
    const lines = ignore
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    expect(lines).not.toContain("**/public/sw.js");
    expect(lines).not.toContain("public/sw.js");
    expect(lines).not.toContain("/public/sw.js");
  });

  it("registers at the path the app asks for", () => {
    const registration = readFileSync(join(root, "lib", "push-notifications.ts"), "utf8");
    // The app names the file; this asserts the two agree rather than trusting that they do.
    expect(registration).toMatch(/serviceWorker\.register\(\s*["']\/sw\.js["']/);
    expect(existsSync(join(root, "public", "sw.js"))).toBe(true);
  });

  it("handles the three events a push subscription needs", () => {
    const source = readWorker();
    expect(source).toMatch(/addEventListener\(\s*["']push["']/);
    expect(source).toMatch(/addEventListener\(\s*["']notificationclick["']/);
    expect(source).toMatch(/addEventListener\(\s*["']pushsubscriptionchange["']/);
    // A push with no payload must still show something, and a click must be handled inside the
    // event's waitUntil or the browser may terminate the worker mid-open.
    expect(source).toMatch(/showNotification\(/);
    expect(source).toMatch(/waitUntil\(/);
  });

  it("never opens a URL a push payload chose for it", () => {
    const source = readWorker();
    // The payload is written by whoever sends the push. `safePath` is the only thing standing between
    // that and `openWindow`, so it has to refuse anything that is not a same-origin path.
    expect(source).toMatch(/function safePath\(/);
    expect(source).toMatch(/startsWith\("\/"\)/);
    expect(source).toMatch(/startsWith\("\/\/"\)/);
    expect(source).toMatch(/openWindow\(path\)/);
    expect(source).not.toMatch(/openWindow\(\s*(payload|event\.notification\.data)/);
  });

  it("does not cache the app, which is a decision this issue did not make", () => {
    const source = readWorker();
    // Precaching is a PWA choice with its own consequences (stale builds, version skew between tabs).
    // If someone adds it, this failing is the prompt to decide it deliberately.
    // Checked against the API calls rather than the words: the file's own comment explains that it
    // does not precache, and a test that fails on the explanation is testing the comment.
    expect(source).not.toMatch(/caches\.(open|match|add|addAll)\s*\(/);
    expect(source).not.toMatch(/importScripts\s*\(/);
  });
});
