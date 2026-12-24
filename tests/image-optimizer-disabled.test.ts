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

// Every way this app could adopt `next/image` carries the same thing: the quoted module specifier.
// An ESM import or re-export, a CommonJS `require`, a bare `await import(...)`, `dynamic(() => import(...))`,
// and a dynamic import carrying a webpack magic comment
// (`await import(/* webpackChunkName: "image" */ "next/image")`) all contain `"next/image"`.
//
// #558: the guard used to match three call shapes and missed the dynamic ones - `await import` and
// `dynamic(() => import(...))` both left this suite green, and so did the magic-comment form, which
// is the documented way to name a lazy chunk and therefore the shape a code-split image component
// actually takes. Matching the specifier instead of the call covers every shape that names the
// module, including ones nobody has thought of; the third test below pins the shapes that have been
// thought of, so the guard is documented as well as broad.
//
// The trade, stated so nobody has to rediscover it: a *quoted* specifier anywhere in a scanned
// directory fails this test, including one inside a comment or a documentation string. A line that
// merely mentions the module without quoting it does not fire. Nothing in those directories quotes it
// today, and the failure names the file, so the cost is one reworded line - against a false negative
// that would let the endpoint go live with a consumer, which is the thing this test exists to stop.
//
// Out of scope, deliberately: the escaped-slash form `"next\/image"`. It is the same specifier
// written to evade a text scan, and closing it starts a parser arms race against someone who is
// already trying not to be found. If that day comes the answer is a real resolver, not another
// character class.
const ADOPTION_PATTERNS = [/["'`]next\/image["'`]/];

function sourceFiles(dir: string): string[] {
  const full = path.join(process.cwd(), dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(relative);
    return /\.(ts|tsx|jsx|mjs|js)$/.test(entry.name) ? [relative] : [];
  });
}

describe("#97 the image optimizer is off", () => {
  it("next.config.mjs sets images.unoptimized", () => {
    const images = (nextConfig as { images?: { unoptimized?: boolean } }).images;

    expect(images?.unoptimized).toBe(true);
  });

  it("nothing pulls in next/image, which is what makes the switch free", () => {
    const importers = SCANNED_DIRS.flatMap(sourceFiles).filter((file) => {
      const source = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      return ADOPTION_PATTERNS.some((pattern) => pattern.test(source));
    });

    expect(importers).toEqual([]);
  });

  it("the patterns catch every adoption shape and nothing else", () => {
    // #558: a guard is only a guard if the thing it forbids is provably caught, so each shape is
    // asserted here as source text instead of relying on a probe file someone has to remember to
    // plant. The negative lines are the ones a careless pattern would swallow: a relative import,
    // a different package whose name starts the same way, and a relative dynamic import.
    const adoption = [
      'import Image from "next/image";',
      "import { Image } from 'next/image';",
      'export { default as Image } from "next/image";',
      'const Image = require("next/image");',
      'const m = await import("next/image");',
      'const Image = dynamic(() => import("next/image"));',
      'const m = await import(/* webpackChunkName: "image" */ "next/image");',
      'const m = await import(`next/image`);',
    ];
    const notAdoption = [
      'import img from "./image";',
      'import { Image } from "next/image-lib";',
      'const local = await import("./image");',
      'import { Images } from "next/images";',
    ];

    for (const source of adoption) {
      expect(ADOPTION_PATTERNS.some((pattern) => pattern.test(source)), source).toBe(true);
    }
    for (const source of notAdoption) {
      expect(ADOPTION_PATTERNS.some((pattern) => pattern.test(source)), source).toBe(false);
    }
  });
});
