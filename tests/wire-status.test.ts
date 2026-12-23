// #162 — the checker behind `npm run test:wire`. The script itself needs a running server; these
// cases pin the decisions it makes about a response, which is where a wrong assertion would hide.
// #180 adds the script's own robustness: the port it resolves, and the timeout on every request.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKS, isLoopback, portFor, portInUse, startProblem, waitForServer, withResolvedPort } from "../scripts/wire-status.mjs";
import net from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";


type ResponseLike = { status: number; headers: { get: (name: string) => string | null } };
const response = (status: number, location?: string): ResponseLike => ({
  status,
  headers: { get: (name: string) => (name.toLowerCase() === "location" ? location ?? null : null) },
});

// The script's own predicate, re-exported for the test: it is the only part that can be wrong
// without a server, so it is the part worth pinning.
const { firstFailure } = await import("../scripts/wire-status.mjs");
const scriptSource = readFileSync(resolve(process.cwd(), "scripts/wire-status.mjs"), "utf8");

const arabicMiss = CHECKS.find((check: { path: string }) => check.path === "/ar/this-page-does-not-exist")!;
const pathlessMiss = CHECKS.find((check: { path: string }) => check.path === "/nope")!;

describe("#162 the wire-status checker", () => {
  it("accepts the response it is looking for", () => {
    expect(firstFailure(arabicMiss, response(404), '<html lang="ar" dir="rtl"><title>الصفحة غير موجودة · FairShare</title>')).toBeNull();
    expect(firstFailure(pathlessMiss, response(307, "/en/nope"), "")).toBeNull();
  });

  it("fails a soft 200 where a 404 is required", () => {
    expect(firstFailure(arabicMiss, response(200), '<html lang="ar" dir="rtl"><title>الصفحة غير موجودة · FairShare</title>')).toContain("expected status 404");
  });

  it("fails a 404 that lost its locale or direction", () => {
    const failure = firstFailure(arabicMiss, response(404), '<html lang="en" dir="ltr">');
    expect(failure).toContain("response body does not contain");
    expect(failure).toContain("rtl");
  });

  it("fails a redirect that goes to the wrong locale", () => {
    expect(firstFailure(pathlessMiss, response(307, "/ar/nope"), "")).toContain("/en/nope");
    expect(firstFailure(pathlessMiss, response(307), "")).toContain("no location");
  });

  it("fails a page that carries a string it must not carry", () => {
    // #460 — the group card must not leak onto an ordinary 404, so a check can say "and not this".
    const genericMiss = CHECKS.find(
      (check: { path: string }) => check.path === "/en/this-page-does-not-exist"
    )!;
    const clean = '<html lang="en" dir="ltr">';
    const leaky = clean + '\\"children\\":\\"Group not found\\"';

    expect(firstFailure(genericMiss, response(404), clean)).toBeNull();
    expect(firstFailure(genericMiss, response(404), leaky)).toContain("unexpectedly contains");
  });

  it("fails a pathless miss that answers instead of redirecting", () => {
    expect(firstFailure(pathlessMiss, response(200), "")).toContain("expected status 307 or 308");
  });
});

describe("#180 the script's own robustness", () => {
  it("resolves the port a base URL actually points at", () => {
    expect(portFor("http://127.0.0.1:3113")).toBe("3113");
    // The bug: `new URL(base).port` is empty here, so `--start` used to spawn `next start --port `.
    // #188 — a portless local base means the app's default, not port 80.
    expect(portFor("http://127.0.0.1")).toBe("3000");
    expect(portFor("http://localhost")).toBe("3000");
    expect(portFor("http://localhost:3111")).toBe("3111");
    expect(portFor("https://fairshare.invalid")).toBe("443");
    expect(portFor("http://[::1]:3000")).toBe("3000");
  });

  it("gives every request a timeout", () => {
    const fetches = scriptSource.match(/await fetch\(/g) ?? [];
    const signals = scriptSource.match(/signal: AbortSignal\.timeout\(/g) ?? [];
    expect(fetches.length).toBeGreaterThan(0);
    expect(signals.length).toBe(fetches.length);
  });

  it("kills a spawned server on a signal as well as on the normal path", () => {
    expect(scriptSource).toContain('process.on("SIGINT"');
    expect(scriptSource).toContain('process.on("SIGTERM"');
    expect(scriptSource).toContain("stopServer()");
  });
});

describe("#188 failing fast instead of waiting out the readiness budget", () => {
  it("recognises the hosts --start can serve", () => {
    for (const host of ["localhost", "127.0.0.1", "::1", "[::1]", "app.localhost"]) {
      expect(isLoopback(host), host).toBe(true);
    }
    for (const host of ["fairshare.invalid", "10.0.0.5", "example.com"]) {
      expect(isLoopback(host), host).toBe(false);
    }
  });

  it("refuses a non-local base before spawning anything", async () => {
    const problem = await startProblem("https://fairshare.invalid");
    expect(problem).toContain("only serve a local base");
    expect(problem).toContain("fairshare.invalid");
  });

  it("names the port that is already in use instead of waiting sixty seconds", async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      expect(await portInUse("127.0.0.1", String(port))).toBe(true);
      const problem = await startProblem(`http://127.0.0.1:${port}`);
      expect(problem).toContain(`port ${port} is already in use`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    // Nothing is listening there any more, so the same base is acceptable again.
    expect(await portInUse("127.0.0.1", String(port))).toBe(false);
    expect(await startProblem(`http://127.0.0.1:${port}`)).toBeNull();
  });

  it("gives up immediately once the child is gone, rather than probing the whole budget", async () => {
    const started = Date.now();
    // A port nothing serves on, so any probe would fail; `gone` is what decides how long it takes.
    const answered = await waitForServer("http://127.0.0.1:9", () => true, 60);
    expect(answered).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("keeps waiting while the child is alive and the server is not up yet", async () => {
    let checks = 0;
    const answered = await waitForServer("http://127.0.0.1:9", () => (checks += 1) > 2, 5);
    expect(answered).toBe(false);
    expect(checks).toBe(3);
  });

  it("wires the exit listener to the wait, and reports which of the two happened", () => {
    expect(scriptSource).toContain('server.on("exit"');
    expect(scriptSource).toContain("exited before answering");
    expect(scriptSource).toContain("waitForServer(target, () => childExited)");
  });

  it("rewrites a portless base to the port the child is given", () => {
    expect(withResolvedPort("http://127.0.0.1")).toBe("http://127.0.0.1:3000");
    expect(withResolvedPort("http://localhost")).toBe("http://localhost:3000");
    expect(withResolvedPort("http://127.0.0.1:3111")).toBe("http://127.0.0.1:3111");
    // A default port is not written into the URL, which is what makes it the same address.
    expect(withResolvedPort("https://fairshare.invalid")).toBe("https://fairshare.invalid");
  });

  it("probes and checks the rewritten base, not the URL as typed", () => {
    // The bug this pins: the child is spawned on the resolved port while the probe and the checks
    // still used the portless URL, so a portless `--start` waited out the budget on port 80.
    expect(scriptSource).toContain("target = withResolvedPort(BASE)");
    expect(scriptSource).toContain("await fetch(`${target}${check.path}`");
    expect(scriptSource).not.toContain("await fetch(`${BASE}${check.path}`");
  });

  it("asks startProblem before it spawns next start", () => {
    const problem = scriptSource.indexOf("await startProblem(BASE)");
    const spawnCall = scriptSource.indexOf('spawn("npx", ["next", "start"');
    expect(problem).toBeGreaterThan(-1);
    expect(problem).toBeLessThan(spawnCall);
  });
});


describe("#188 a portless --start run reaches the server it spawned", () => {
  it("passes every check in seconds against a stand-in next", async () => {
    // A stub `npx` that serves the expected answers on whatever port it is handed. It is the
    // reviewer's repro: with the base left portless, the probe and the checks go to port 80, nothing
    // answers there, and the run only ends after the sixty-second budget.
    const dir = mkdtempSync(join(tmpdir(), "wire-"));
    const shim = join(dir, "npx");
    writeFileSync(join(dir, "serve.mjs"), `
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const http = await import("node:http");
http.createServer((req, res) => {
  if (req.url === "/ar/this-page-does-not-exist") { res.statusCode = 404; res.end('<html lang="ar" dir="rtl"><title>الصفحة غير موجودة · FairShare</title></html>'); return; }
  if (req.url === "/en/this-page-does-not-exist") { res.statusCode = 404; res.end('<html lang="en" dir="ltr"></html>'); return; }
  if (req.url === "/nope") { res.statusCode = 307; res.setHeader("location", "/en/nope"); res.end(); return; }
  const esc = (s) => s.replace(/"/g, String.fromCharCode(92) + '"');
  if (req.url === "/en/dashboard/groups/not-a-uuid") { res.statusCode = 404; res.end('<html lang="en" dir="ltr"><title>Group not found · FairShare</title>' + esc(JSON.stringify({ href: "/en/dashboard/groups" })) + '</html>'); return; }
  if (req.url === "/ar/dashboard/groups/not-a-uuid") { res.statusCode = 404; res.end('<html lang="ar" dir="rtl"><title>المجموعة غير موجودة · FairShare</title>' + esc(JSON.stringify({ href: "/ar/dashboard/groups" })) + '</html>'); return; }
  res.statusCode = 200; res.end("ok");
}).listen(port, "127.0.0.1");
`);
    writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "serve.mjs")}" "$@"\n`);
    chmodSync(shim, 0o755);

    const started = Date.now();
    const run = spawn(process.execPath, ["scripts/wire-status.mjs", "--start", "--base", "http://127.0.0.1"], {
      cwd: process.cwd(),
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    });
    let out = "";
    run.stdout.on("data", (chunk) => { out += chunk; });
    run.stderr.on("data", (chunk) => { out += chunk; });
    const code = await new Promise((resolve) => run.on("exit", resolve));
    const elapsed = Date.now() - started;

    // The count is read from the script rather than written here, so a check added to CHECKS does
    // not leave this assertion quietly passing against a stale number.
    expect(out).toContain(`all ${CHECKS.length} checks passed against http://127.0.0.1:3000`);
    expect(code).toBe(0);
    expect(elapsed).toBeLessThan(30_000);
  }, 40_000);
});
