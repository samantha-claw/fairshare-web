// [API] #42: a guard on where a profile row comes from.
//
// This is a source-level test and it says so. It proves that the sign-up paths do not write to
// `profiles`, and that the migration which does create the row exists and still writes the columns
// the app used to write. It does not open a session, call Supabase, or exercise a real signup: no
// test in this repo does, and CI therefore proves nothing about signup behaviour end to end.
//
// What it does catch is the regression #42 removed - a client-side or callback-side write to
// `profiles` coming back and racing the trigger that owns the row.

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

function read(relativePath: string): string {
  return readFileSync(`${root}${relativePath}`, "utf8");
}

// `.from("profiles")` followed by a write verb, allowing for the newline these chains always have.
const PROFILE_WRITE =
  /\.from\(\s*["']profiles["']\s*\)\s*\.(insert|update|upsert|delete)\s*\(/;

const SIGNUP_PATHS = [
  "hooks/use-auth.ts",
  "app/[locale]/auth/callback/route.ts",
];

describe.each(SIGNUP_PATHS)("%s", (path) => {
  it("does not write to profiles", () => {
    expect(read(path)).not.toMatch(PROFILE_WRITE);
  });
});

describe("sign-up still hands the username to the trigger", () => {
  const source = read("hooks/use-auth.ts");

  it("calls auth.signUp", () => {
    expect(source).toMatch(/supabase\.auth\.signUp\(/);
  });

  it("passes username and full_name as user metadata, which is what the trigger reads", () => {
    expect(source).toMatch(/data:\s*\{[\s\S]{0,200}?username:\s*username\.trim\(\)\.toLowerCase\(\)/);
    expect(source).toMatch(/data:\s*\{[\s\S]{0,200}?full_name:\s*fullName\.trim\(\)/);
  });
});

describe("the callback still does its own job", () => {
  const source = read("app/[locale]/auth/callback/route.ts");

  it("exchanges the code for a session", () => {
    expect(source).toMatch(/exchangeCodeForSession\(code\)/);
  });

  it("redirects to the dashboard on success and to login on failure", () => {
    expect(source).toMatch(/\/dashboard/);
    expect(source).toMatch(/login\?error=auth_failed/);
  });
});

describe("the trigger that owns profile creation", () => {
  const migrationFiles = readdirSync(`${root}supabase/migrations`).filter((file) =>
    file.endsWith(".sql")
  );
  const migrations = migrationFiles
    .map((file) => read(`supabase/migrations/${file}`))
    .join("\n");

  it("attaches on_auth_user_created to auth.users", () => {
    expect(migrations).toMatch(
      /CREATE TRIGGER on_auth_user_created\s+AFTER INSERT ON auth\.users/
    );
  });

  it("writes every column the app used to write, so removing the app's write loses nothing", () => {
    const columnLists = [...migrations.matchAll(/INSERT INTO public\.profiles \(([^)]*)\)/g)].map(
      (match) => match[1]
    );

    expect(columnLists.length).toBeGreaterThan(0);

    const coversAppFields = columnLists.some((columns) =>
      ["username", "full_name", "display_name", "is_public"].every((column) =>
        new RegExp(`\\b${column}\\b`).test(columns)
      )
    );

    expect(coversAppFields).toBe(true);
  });
});
