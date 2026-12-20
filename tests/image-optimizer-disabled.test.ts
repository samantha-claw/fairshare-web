// @vitest-environment node
// #97, interim hardening: the image optimizer is switched off in next.config.mjs.
//
// `/_next/image` takes a remote URL and fetches it server-side. This app never imports `next/image`,
// so nothing calls it - and with `images.unoptimized` set, next-server answers 404 for the route
// instead of proxying (next@14.2.35, next/dist/server/next-server.js: the image handler returns
// `render404` when `imagesConfig.loader !== "default" || imagesConfig.unoptimized`).
//
// Two things this pins: that the switch stays on, and that the premise it rests on still holds. If
// someone adopts `next/image`, the second test fails and the decision has to be made deliberately
// rather than the endpoint quietly becoming live again with a consumer.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import nextConfig from "../next.config.mjs";

// Every directory `npm run lint` covers, plus i18n - which lint:hooks does cover but this list did
// not, and where an import would have passed unnoticed.
const SCANNED_DIRS = ["app", "components", "hooks", "i18n", "lib", "providers", "contexts"];

function sourceFiles(dir: string): string[] {
  const full = path.join(process.cwd(), dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(relative);
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [relative] : [];
  });
}

describe("#97 the image optimizer is off", () => {
  it("next.config.mjs sets images.unoptimized", () => {
    const images = (nextConfig as { images?: { unoptimized?: boolean } }).images;

    expect(images?.unoptimized).toBe(true);
  });

  it("nothing pulls in next/image, which is what makes the switch free", () => {
    // Both ways this app could adopt it: an ESM import (`import Image from "next/image"`, also
    // `export ... from`), and a CommonJS `require("next/image")`. Matched on the module specifier
    // rather than on a particular binding, so the import can be renamed or destructured freely.
    const patterns = [/from\s+["']next\/image["']/, /require\(\s*["']next\/image["']\s*\)/];

    const importers = SCANNED_DIRS.flatMap(sourceFiles).filter((file) => {
      const source = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      return patterns.some((pattern) => pattern.test(source));
    });

    expect(importers).toEqual([]);
  });
});
