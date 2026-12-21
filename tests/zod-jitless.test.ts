// @vitest-environment node
// #337: the app's schemas must not need eval, because the policy does not allow it.
//
// Zod's fast path probes `new Function` and then compiles a validator with it. Under this app's CSP
// - scripts by nonce only, never 'unsafe-eval' - both calls are blocked, and the browser reports each
// blocked call as a `securitypolicyviolation` even though zod swallows the throw and falls back. The
// page works and the console looks broken, which is the kind of noise that hides a real violation.
//
// So the app turns zod's JIT off (lib/validations.ts). These tests pin both halves: the flag is set,
// and a schema really parses without touching `Function`.
import { describe, expect, it } from "vitest";
import { z } from "zod";
// Imported for its side effect: this is what sets the flag.
import "@/lib/validations";

type ZodGlobal = typeof globalThis & { __zod_globalConfig?: { jitless?: boolean } };

describe("#337 the client parses without eval", () => {
  it("turns zod's JIT off, on the global config zod keeps", () => {
    expect((globalThis as ZodGlobal).__zod_globalConfig?.jitless).toBe(true);
  });

  it("builds and parses a schema without calling Function", () => {
    const realFunction = globalThis.Function;
    const calls: string[] = [];
    globalThis.Function = new Proxy(realFunction, {
      apply(target, thisArg, args) {
        calls.push(String(args[0] ?? "").slice(0, 40));
        return Reflect.apply(target, thisArg, args);
      },
      construct(target, args) {
        calls.push(String(args[0] ?? "").slice(0, 40));
        return Reflect.construct(target, args);
      },
    }) as FunctionConstructor;

    try {
      // A fresh schema, so nothing is cached from an earlier test: the fastpass is compiled per
      // schema instance on its first parse, which is exactly the call that must not happen.
      const schema = z.object({ amount: z.number().positive(), label: z.string().min(1) });
      expect(schema.safeParse({ amount: 5, label: "dinner" }).success).toBe(true);
      expect(schema.safeParse({ amount: -1, label: "" }).success).toBe(false);
      expect(calls).toEqual([]);
    } finally {
      globalThis.Function = realFunction;
    }
  });
});
