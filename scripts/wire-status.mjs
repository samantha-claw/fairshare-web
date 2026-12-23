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
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const baseIndex = args.indexOf("--base");
const BASE = (baseIndex === -1 ? "http://127.0.0.1:3000" : args[baseIndex + 1]).replace(/\/$/, "");
// The URL the checks actually use: identical to BASE unless `--start` resolves a port for it.
let target = BASE;
const START = args.includes("--start");

// #180 — a server that accepts the connection and then stalls used to hang the script until the
// runner's own timeout, with nothing saying which check was in flight.
const REQUEST_TIMEOUT_MS = 10_000;

/** Whether a host names this machine, which is the only place `--start` can serve. */
export function isLoopback(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
}

/**
 * The port a base URL actually points at, so `--start` binds where the checks will look.
 *
 * #188 — a portless local base is the app's own default, not port 80. Returning 80 here spawned
 * `next start --port 80` and then waited out the whole readiness budget before saying so.
 */
export function portFor(base) {
  const url = new URL(base);
  if (url.port) return url.port;
  if (isLoopback(url.hostname)) return "3000";
  return url.protocol === "https:" ? "443" : "80";
}

/**
 * #188 — the base a `--start` run must actually use: the URL the child listens on, with the port
 * made explicit. Without this the probe and the checks stay on the URL as typed, so a portless base
 * is probed on port 80 while `next start` serves 3000.
 */
export function withResolvedPort(base) {
  const url = new URL(base);
  url.port = portFor(base);
  return url.toString().replace(/\/$/, "");
}

/** Whether something already accepts connections on this host and port. */
export function portInUse(hostname, port, timeoutMs = 500) {
  const host = hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: Number(port) });
    const settle = (inUse) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(timeoutMs, () => settle(false));
    socket.once("connect", () => settle(true));
    socket.once("error", () => settle(false));
  });
}

/**
 * #188 — the reasons `--start` cannot work, decided before anything is spawned. A failure that is
 * predictable at parse time should not be reported sixty seconds later as "nothing answered".
 */
export async function startProblem(base) {
  const url = new URL(base);
  if (!isLoopback(url.hostname)) {
    return `--start can only serve a local base, and ${base} points at ${url.hostname}`;
  }
  const port = portFor(base);
  if (await portInUse(url.hostname, port)) {
    return `port ${port} is already in use on ${url.hostname}; stop what is holding it, or pass --base with another port`;
  }
  return null;
}

/** The facts, each one something the vitest suite cannot see without a server. */
export const CHECKS = [
  {
    name: "a missing path in Arabic is a real 404, in Arabic, right to left",
    path: "/ar/this-page-does-not-exist",
    // Structural, not copy: the copy belongs to the 404 page and may change; the direction and the
    // language of the document do not.
    // #162: the title is the smaller half of the issue - the boundary had no metadata, so a missing
    // page carried the layout's title. Pinning the Arabic title here is what makes that export a
    // checked fact rather than something observed once by hand.
    expect: { status: 404, contains: ['dir="rtl"', 'lang="ar"', "<title>الصفحة غير موجودة"] },
  },
  {
    name: "a missing path in English is a real 404",
    path: "/en/this-page-does-not-exist",
    // #460 — the group card is chosen by a marker middleware sets, and a plain miss carries no
    // marker. This is the wire half: the group card's sentence and its way back must be absent here,
    // so the variant cannot leak onto every missing page in the app.
    expect: {
      status: 404,
      contains: ['dir="ltr"', 'lang="en"'],
      notContains: ['\\"children\\":\\"Group not found\\"', '\\"href\\":\\"/en/dashboard/groups\\"'],
    },
  },
  {
    // #460 — the malformed half of the group-id 200. No session needed: the shape is decided in
    // middleware before anything reads the database, which is why CI can hold this half and not the
    // signed-in one.
    name: "a malformed group id in English is a real 404 with the group card",
    path: "/en/dashboard/groups/not-a-uuid",
    // #460 — the status alone was not enough: a0bd18e answered 404 with the generic card and a link
    // to the marketing home page. The group card's own sentence and its way back are the assertion.
    // The title and the link target are rendered facts. A bare "Group not found" would also match
    // the serialised message catalogue in the payload, which is how #482's wrong screen passed.
    expect: {
      status: 404,
      contains: [
        'dir="ltr"',
        'lang="en"',
        "<title>Group not found",
        // In the payload the quotes are JSON-escaped: measured on a build of this branch, the
        // group card's href appears twice in this form and never in the plain one.
        '\\"href\\":\\"/en/dashboard/groups\\"',
      ],
    },
  },
  {
    name: "a malformed group id in Arabic is a real 404 with the group card, right to left",
    path: "/ar/dashboard/groups/not-a-uuid",
    expect: {
      status: 404,
      contains: [
        'dir="rtl"',
        'lang="ar"',
        "<title>المجموعة غير موجودة",
        '\\"href\\":\\"/ar/dashboard/groups\\"',
      ],
    },
  },
  {
    // The other half of #460: a well-formed id that does not exist keeps its 200 for now, because
    // deciding it needs a read. Pinned here so the day it changes, it changes on purpose.
    name: "a well-formed unknown group id still answers 200 for now",
    path: "/en/dashboard/groups/11111111-1111-1111-1111-111111111111",
    expect: { status: 200 },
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
  // #460 — the other half of a card assertion: an ordinary 404 must not be able to render the group
  // card, so the check says so rather than trusting that the branch is not taken.
  for (const needle of expect.notContains ?? []) {
    if (body.includes(needle)) return `response body unexpectedly contains ${JSON.stringify(needle)}`;
  }
  return null;
}

export async function waitForServer(base, gone = () => false, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // #188 — a child that exited is never going to answer, so there is nothing to wait for.
    if (gone()) return false;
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
    const problem = await startProblem(BASE);
    if (problem) {
      console.error(`wire-status: ${problem}`);
      process.exit(1);
    }
    target = withResolvedPort(BASE);
    const port = portFor(target);
    server = spawn("npx", ["next", "start", "--port", port], {
      stdio: "ignore",
      detached: true,
    });
    let childExited = false;
    server.on("exit", () => {
      childExited = true;
    });
    if (!(await waitForServer(target, () => childExited))) {
      stopServer();
      console.error(
        childExited
          ? `wire-status: next start exited before answering on ${target} (port ${port})`
          : `wire-status: nothing answered on ${target} after starting next start on port ${port}`
      );
      process.exit(1);
    }
  }

  let failures = 0;
  for (const check of CHECKS) {
    let response;
    let body = "";
    try {
      response = await fetch(`${target}${check.path}`, {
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
    console.log(`\nwire-status: ${failures} of ${CHECKS.length} checks failed against ${target}`);
    process.exit(1);
  }
  console.log(`\nwire-status: all ${CHECKS.length} checks passed against ${target}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
