#!/usr/bin/env node
// #162 — nothing in this repo asserted the status code of a real response, so a soft 200 on a
// missing page would have passed CI. This asks a running server for the few wire facts the suite
// only knew from manual curl.
//
// Usage:
//   node scripts/wire-status.mjs                    # against http://127.0.0.1:3000
//   node scripts/wire-status.mjs --base http://127.0.0.1:3111
//   node scripts/wire-status.mjs --start            # run `next start` itself (needs a build)
//
// It deliberately does not spawn a build: `npm run build` is already a CI job, and deciding whether
// this belongs inside `npm test` or as its own job is a suite-shape decision for LEAD, not for this
// script. `--start` is here so one command can do the whole thing locally.

import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const baseIndex = args.indexOf("--base");
const BASE = (baseIndex === -1 ? "http://127.0.0.1:3000" : args[baseIndex + 1]).replace(/\/$/, "");
const START = args.includes("--start");

// #180 — a server that accepts the connection and then stalls used to hang the script until the
// runner's own timeout, with nothing saying which check was in flight.
const REQUEST_TIMEOUT_MS = 10_000;

/** The port a base URL actually points at, so `--start` binds where the checks will look. */
export function portFor(base) {
  const url = new URL(base);
  if (url.port) return url.port;
  return url.protocol === "https:" ? "443" : "80";
}

/** The facts, each one something the vitest suite cannot see without a server. */
export const CHECKS = [
  {
    name: "a missing path in Arabic is a real 404, in Arabic, right to left",
    path: "/ar/this-page-does-not-exist",
    // Structural, not copy: the copy belongs to the 404 page and may change; the direction and the
    // language of the document do not.
    expect: { status: 404, contains: ['dir="rtl"', 'lang="ar"'] },
  },
  {
    name: "a missing path in English is a real 404",
    path: "/en/this-page-does-not-exist",
    expect: { status: 404, contains: ['dir="ltr"', 'lang="en"'] },
  },
  {
    name: "a pathless miss redirects into a locale rather than answering",
    path: "/nope",
    expect: { status: [307, 308], location: "/en/nope" },
  },
  {
    name: "a real page still answers 200",
    path: "/en",
    expect: { status: 200 },
  },
];

export function firstFailure(check, response, body) {
  const { expect } = check;
  const statuses = Array.isArray(expect.status) ? expect.status : [expect.status];
  if (!statuses.includes(response.status)) {
    return `expected status ${statuses.join(" or ")}, got ${response.status}`;
  }
  if (expect.location) {
    const location = response.headers.get("location") ?? "";
    if (!location.endsWith(expect.location)) {
      return `expected a redirect to ${expect.location}, got ${location || "(no location)"}`;
    }
  }
  for (const needle of expect.contains ?? []) {
    if (!body.includes(needle)) return `response body does not contain ${JSON.stringify(needle)}`;
  }
  return null;
}

async function waitForServer(base, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await fetch(base, { redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      return true;
    } catch {
      await sleep(1000);
    }
  }
  return false;
}

async function main() {
  let server = null;
  // #180 — an interrupted run used to leave `next start` holding the port, so the next run could
  // not bind. The child is killed on a signal as well as on the normal path.
  // `server.kill()` only signals the `npx` wrapper, and `next start` survives it as a grandchild.
  // The child is spawned detached so it leads its own process group, and the whole group is
  // signalled here; that is what actually frees the port.
  const stopServer = () => {
    if (!server || server.killed || !server.pid) return;
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      try {
        server.kill();
      } catch {
        // already gone
      }
    }
  };
  process.on("SIGINT", () => {
    stopServer();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    stopServer();
    process.exit(143);
  });

  if (START) {
    const port = portFor(BASE);
    server = spawn("npx", ["next", "start", "--port", port], {
      stdio: "ignore",
      detached: true,
    });
    if (!(await waitForServer(BASE))) {
      stopServer();
      console.error(`wire-status: nothing answered on ${BASE} after starting next start on port ${port}`);
      process.exit(1);
    }
  }

  let failures = 0;
  for (const check of CHECKS) {
    let response;
    let body = "";
    try {
      response = await fetch(`${BASE}${check.path}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      body = await response.text();
    } catch (error) {
      const reason = error.name === "TimeoutError" || error.name === "AbortError"
        ? `did not answer within ${REQUEST_TIMEOUT_MS / 1000}s`
        : `did not answer: ${error.message}`;
      console.log(`FAIL ${check.name}\n     ${check.path} ${reason}`);
      failures += 1;
      continue;
    }
    const failure = firstFailure(check, response, body);
    if (failure) {
      console.log(`FAIL ${check.name}\n     ${check.path}: ${failure}`);
      failures += 1;
    } else {
      console.log(`ok   ${check.name} (${check.path} -> ${response.status})`);
    }
  }

  stopServer();
  if (failures > 0) {
    console.log(`\nwire-status: ${failures} of ${CHECKS.length} checks failed against ${BASE}`);
    process.exit(1);
  }
  console.log(`\nwire-status: all ${CHECKS.length} checks passed against ${BASE}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
