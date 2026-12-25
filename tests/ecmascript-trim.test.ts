// @vitest-environment node
// #652: the database trims what the client trims. `btrim(x)` with one argument strips U+0020 only, so
// a trailing tab or a no-break space was measured by the function and removed by the form, and the two
// disagreed about a value nobody could see.
//
// The set in the migration is a literal list of escapes. A literal list is exactly the kind of thing
// that drifts from the spec it claims to encode, so this reads it out of the migration and compares it
// against the runtime's own `trim()` - the same function the browser calls. If ECMAScript ever adds a
// character, or someone edits the list, one side fails.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/20261225050000_ecmascript_trim.sql"),
  "utf8"
);

/** The `btrim(..., E'...')` set from the helper, decoded from its \uXXXX escapes. */
function migrationSet(): string {
  const found = migration.match(/btrim\(coalesce\(p_value, ''\), E'((?:\\u[0-9A-Fa-f]{4})+|\\[^u])'\)/);
  if (!found) throw new Error("no btrim set found in the ecmascript_trim helper");
  return found[1].replace(/\\u([0-9A-Fa-f]{4})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** Every code point `String.prototype.trim` removes, enumerated rather than listed by hand. */
function specSet(): string {
  const chars: string[] = [];
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    const ch = String.fromCodePoint(cp);
    if (ch.trim() === "") chars.push(ch);
  }
  return chars.join("");
}

const fromMigration = migrationSet();
const fromSpec = specSet();

describe("#652 the SQL trim set is ECMAScript's, character for character", () => {
  it("is the same number of code points as the runtime's trim", () => {
    expect([...fromMigration].length).toBe(25);
    expect([...fromSpec].length).toBe(25);
  });

  it("names every code point the runtime trims, and no others", () => {
    const missing = [...fromSpec].filter((ch) => !fromMigration.includes(ch));
    const extra = [...fromMigration].filter((ch) => !fromSpec.includes(ch));
    expect(missing.map((ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase()}`)).toEqual([]);
    expect(extra.map((ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase()}`)).toEqual([]);
  });

  it("trims each of the 25 on both sides, one character at a time", () => {
    for (const ch of fromSpec) {
      const hex = `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
      // The browser's answer, which is what the form and the counters use.
      expect(`${ch}x${ch}`.trim(), `${hex} is not trimmed by the runtime`).toBe("x");
      // And the migration's set, applied the way Postgres will apply it.
      let start = 0;
      let end = `${ch}x${ch}`.length;
      const value = `${ch}x${ch}`;
      while (start < end && fromMigration.includes(value[start])) start++;
      while (end > start && fromMigration.includes(value[end - 1])) end--;
      expect(value.slice(start, end), `${hex} is not trimmed by the migration's set`).toBe("x");
    }
  });

  it("leaves a character that only looks like whitespace alone, so the set is not over-broad", () => {
    // U+200B ZERO WIDTH SPACE and U+00AD SOFT HYPHEN are not in ECMAScript's set: they are invisible,
    // and trimming them would silently change a value the client keeps.
    for (const ch of ["\u200b", "\u00ad", "x", "\u0640"]) {
      expect(`${ch}x${ch}`.trim()).not.toBe("x");
      expect(fromMigration.includes(ch)).toBe(false);
    }
  });

  it("does not reach for a POSIX class, which would silently trim the letters in it", () => {
    expect(migration).not.toContain("btrim(coalesce(p_value, ''), '[:space:]')");
    expect(migration).toContain("[:space:]"); // named in the comment as the trap it is
  });
});
