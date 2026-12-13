import { describe, expect, it } from "vitest";
import { buildNodeOptions } from "../scripts/build.mjs";

// A local `next build` peaks at about 1.07 GB while Node's default old-space on a ~2 GB machine is
// about 1 GB, so the build died there. The build script raises the heap; these tests pin the flag it
// passes and the two ways it can be overridden.

const heapFlag = (options: string) => options.match(/--max-old-space-size=(\d+)/)?.[1];

describe("build heap", () => {
  it("raises the heap above the default old-space", () => {
    const options = buildNodeOptions({});
    expect(heapFlag(options)).toBe("4096");
  });

  it("takes a size from BUILD_HEAP_MB", () => {
    expect(heapFlag(buildNodeOptions({ BUILD_HEAP_MB: "6144" }))).toBe("6144");
  });

  it("keeps other NODE_OPTIONS and adds the heap flag to them", () => {
    const options = buildNodeOptions({ NODE_OPTIONS: "--enable-source-maps" });
    expect(options).toContain("--enable-source-maps");
    expect(heapFlag(options)).toBe("4096");
  });

  it("does not overwrite a heap size the caller already set", () => {
    const options = buildNodeOptions({ NODE_OPTIONS: "--max-old-space-size=2048" });
    expect(options).toBe("--max-old-space-size=2048");
    expect(options.match(/--max-old-space-size/g)).toHaveLength(1);
  });

  it("ignores an empty BUILD_HEAP_MB rather than passing an empty flag", () => {
    expect(heapFlag(buildNodeOptions({ BUILD_HEAP_MB: "  " }))).toBe("4096");
  });
});
