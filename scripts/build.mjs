#!/usr/bin/env node
// Build with a heap big enough for Next 14.
//
// A local `next build` of this app peaks at about 1.07 GB, and Node's default old-space on a machine
// with roughly 2 GB of RAM is about 1 GB, so the build dies there with "Ineffective mark-compacts near
// heap limit" while CI's larger runner is fine. The heap is raised here rather than with a shell
// prefix (`NODE_OPTIONS=... next build`) because that prefix is not portable to Windows.
//
// `BUILD_HEAP_MB` changes the size. If NODE_OPTIONS already carries --max-old-space-size, that wins:
// an explicit choice by whoever runs the build should not be silently overwritten.
//
// This raises the ceiling; it does not shrink the build. On a machine whose total RAM is about 2 GB the
// build can still be killed for lack of memory rather than for lack of heap.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const DEFAULT_HEAP_MB = "4096";

/**
 * The NODE_OPTIONS the build runs with, given an environment. Exported so a test can pin it.
 * @param {{ NODE_OPTIONS?: string, BUILD_HEAP_MB?: string }} [env]
 */
export function buildNodeOptions(env = process.env) {
  const existing = (env.NODE_OPTIONS ?? "").trim();

  if (/--max-old-space-size(=\S+)?/.test(existing)) return existing;

  const heapMb = (env.BUILD_HEAP_MB ?? "").trim() || DEFAULT_HEAP_MB;
  return `${existing} --max-old-space-size=${heapMb}`.trim();
}

function main() {
  const require = createRequire(import.meta.url);
  const nextBin = require.resolve("next/dist/bin/next");
  const nodeOptions = buildNodeOptions();

  const child = spawn(process.execPath, [nextBin, "build", ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
  });

  child.on("error", (error) => {
    console.error(`next build could not start: ${error.message}`);
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    if (signal) {
      console.error(`next build was terminated by ${signal}`);
      process.exit(1);
    }
    process.exit(code ?? 1);
  });
}

// Only build when run directly, so importing this file from a test does not start a build.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
