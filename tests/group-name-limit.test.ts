// @vitest-environment node
// #296, the app-side half: one maximum for a group name, in one constant, agreeing with the function
// that enforces it.
//
// The app used to carry two numbers. `GROUP_NAME_MAX_LENGTH` (80) is what `create_group` refuses above,
// and `groupSettingsSchema` carried its own 100 - the column's limit, not the app's. Nothing imported
// that schema yet, so nothing broke; the day a rename form was wired to it, it would have accepted
// names the database refuses, and the user would have met a plainer error after typing.
//
// The database half of #296 is still open: the `groups.name` CHECK still allows 100, and bringing it
// down is a migration over existing rows with its own preflight. These tests pin the app side and the
// agreement with the function; they cannot pin the column, because nothing here can read it.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  createGroupSchema,
  groupSettingsSchema,
  GROUP_NAME_MAX_LENGTH,
} from "@/lib/validations";

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase/migrations");
const VALIDATIONS = readFileSync(join(ROOT, "lib/validations.ts"), "utf8");

/** A group payload both schemas accept, so only the name can make one fail. */
const payload = (name: string) => ({ name, currency: "USD" });

/** The text between two markers in a source file, so an assertion cannot match elsewhere in it. */
function between(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  expect(start, `marker not found: ${from}`).toBeGreaterThanOrEqual(0);
  expect(end, `marker not found after ${from}: ${to}`).toBeGreaterThan(start);
  return source.slice(start, end);
}

const SCHEMAS: Array<[string, z.ZodType<unknown>]> = [
  ["create", createGroupSchema as unknown as z.ZodType<unknown>],
  ["settings", groupSettingsSchema as unknown as z.ZodType<unknown>],
];

describe("#296 the app has one group-name maximum, and it is the constant", () => {
  it.each(SCHEMAS)("the %s schema accepts the constant and refuses one character more", (_name, schema) => {
    expect(schema.safeParse(payload("a".repeat(GROUP_NAME_MAX_LENGTH))).success).toBe(true);
    expect(schema.safeParse(payload("a".repeat(GROUP_NAME_MAX_LENGTH + 1))).success).toBe(false);
  });

  it("does not give groupSettingsSchema a second number for the name", () => {
    // The behavioural test above fails if the schema goes back to 100; this one fails if it goes to
    // any other number, which a behavioural test at one boundary would not necessarily catch.
    const nameField = between(VALIDATIONS, "export const groupSettingsSchema", "description: z");
    expect(nameField).toContain("GROUP_NAME_MAX_LENGTH");
    expect(nameField, "groupSettingsSchema hardcodes a maximum again").not.toMatch(/\.max\(\s*\d/);
  });

  it("keeps createGroupSchema reading the constant too", () => {
    const nameField = between(VALIDATIONS, "export const createGroupSchema", "description: z");
    expect(nameField).toContain("GROUP_NAME_MAX_LENGTH");
    expect(nameField, "createGroupSchema hardcodes a maximum").not.toMatch(/\.max\(\s*\d/);
  });

  it("matches the limit create_group enforces, read from the newest migration that defines it", () => {
    // Without a database, the function's own source is the closest thing to its limit that a test can
    // read. This is a source assertion, not a live one: it proves the migration text agrees with the
    // constant, not that the deployed function does. The newest definition wins, because a later
    // migration may redefine the function.
    const defining = readdirSync(MIGRATIONS)
      .filter((file) => file.endsWith(".sql"))
      .sort()
      .filter((file) =>
        /create\s+or\s+replace\s+function\s+(public\.)?create_group\s*\(/i.test(
          readFileSync(join(MIGRATIONS, file), "utf8")
        )
      );

    expect(defining.length, "no migration defines create_group").toBeGreaterThan(0);

    const newest = readFileSync(join(MIGRATIONS, defining[defining.length - 1]), "utf8");
    const check = newest.match(/char_length\(\s*v_name\s*\)\s*>\s*(\d+)/i);

    expect(check, `${defining[defining.length - 1]} has no name-length check`).not.toBeNull();
    expect(Number(check![1]), "create_group and GROUP_NAME_MAX_LENGTH disagree").toBe(
      GROUP_NAME_MAX_LENGTH
    );
  });
});
