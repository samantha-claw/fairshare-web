// #373 — the username rule was written out in five places, and the character class in seven. All of
// them agreed, which is why nothing had broken yet; the risk was one being edited and the rest not,
// and the signup form, the profile form and the zod schemas then disagreeing about what a username is.
//
// The alphabet now lives in `lib/username-availability.ts` as a single string, and every rule is built
// from it. This file holds two things: that no other file has its own copy of the class, and that the
// rules built from it still behave the way each caller needs.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  USERNAME_CHARSET,
  USERNAME_CHARSET_CLASS,
  USERNAME_PATTERN,
  USERNAME_STRIP,
} from "@/lib/username-availability";
import { profileEditSchema, signUpSchema } from "@/lib/validations";

const ROOT = process.cwd();
const SOURCE_DIRS = ["app", "components", "lib", "hooks"];
const OWNER = "lib/username-availability.ts";

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, entry);
    const full = join(ROOT, rel);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules") continue;
      out.push(...sourceFiles(rel));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(rel);
    }
  }
  return out;
}

describe("#373 the username alphabet is written once", () => {
  it("no file outside lib/username-availability.ts carries its own copy of the class", () => {
    const files = SOURCE_DIRS.flatMap(sourceFiles);
    // The scan has to be looking at the app before an empty result means anything.
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain(OWNER);

    const offenders = files
      .filter((file) => file !== OWNER)
      .filter((file) => readFileSync(join(ROOT, file), "utf8").includes(USERNAME_CHARSET_CLASS))
      .map((file) => `${file}`);
    expect(offenders).toEqual([]);
  });

  it("builds every rule from that one string", () => {
    // The class is the source; the three rules are derived, so a change to the alphabet moves all of
    // them at once. This is the assertion that would catch a rule being rewritten by hand.
    expect(USERNAME_PATTERN.source).toBe(`^[${USERNAME_CHARSET_CLASS}]{3,30}$`);
    expect(USERNAME_CHARSET.source).toBe(`^[${USERNAME_CHARSET_CLASS}]+$`);
    expect(USERNAME_STRIP.source).toBe(`[^${USERNAME_CHARSET_CLASS}]`);
    expect(USERNAME_STRIP.global).toBe(true);
  });
});

describe("#373 the rules built from it behave as each caller needs", () => {
  it("the full pattern enforces the length bound and the alphabet", () => {
    for (const good of ["abc", "a_b", "khaled_new_2026", "x".repeat(30)]) {
      expect(USERNAME_PATTERN.test(good)).toBe(true);
    }
    for (const bad of ["ab", "x".repeat(31), "ABC", "a-b", "a b", "", "a.b"]) {
      expect(USERNAME_PATTERN.test(bad)).toBe(false);
    }
  });

  it("the charset alone leaves the length to the schema that wraps it", () => {
    // `validations.ts` enforces 3 to 30 with `.min()`/`.max()` so the message a person sees names the
    // length rather than the alphabet, which is why that one gets the charset and not the pattern.
    expect(USERNAME_CHARSET.test("ab")).toBe(true);
    expect(USERNAME_CHARSET.test("x".repeat(31))).toBe(true);
    expect(USERNAME_CHARSET.test("a-b")).toBe(false);
  });

  it("the sanitiser strips every character outside the alphabet, not just the first", () => {
    expect("Kh-A l!ed_1".toLowerCase().replace(USERNAME_STRIP, "")).toBe("khaled_1");
    // A fresh copy each call: a global regex carries `lastIndex` between `.test()` calls.
    expect(USERNAME_STRIP.source).toBe(`[^${USERNAME_CHARSET_CLASS}]`);
  });

  it("both zod schemas accept and refuse through the shared rule", () => {
    const signUp = signUpSchema.safeParse({
      username: "khaled_new_2026",
      email: "a@example.com",
      password: "secret1",
      confirmPassword: "secret1",
    });
    expect(signUp.success).toBe(true);

    for (const username of ["ab", "x".repeat(31), "Khaled", "kha-led"]) {
      const parsed = signUpSchema.safeParse({
        username,
        email: "a@example.com",
        password: "secret1",
        confirmPassword: "secret1",
      });
      expect(parsed.success).toBe(false);
    }

    const profile = profileEditSchema.safeParse({
      display_name: "Khaled",
      username: "khaled_new_2026",
    });
    expect(profile.success).toBe(true);

    const tooShort = profileEditSchema.safeParse({ display_name: "Khaled", username: "ab" });
    expect(tooShort.success).toBe(false);
  });
});
