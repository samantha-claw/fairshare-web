// Which `amount` columns exist, what each one stores, and which function variables can hold them,
// read from a migration chain.
//
// The parity test between `STORED_AMOUNT_SCALE` and the money columns needs the *effective* declaration
// per table, not every declaration ever written: the baseline creates these columns at `numeric(12,2)`,
// one of them is renamed by a later migration, and a later one alters the scale. Reading the text
// naively reports the baseline's value forever - and worse, a reader that only matches one spelling
// (`CREATE TABLE ... public."x"`, or only the quoted `"amount" numeric(p,s)`) sees none of the others,
// so it can certify a claim that is false. That is the failure this file exists to prevent, so it fails
// loudly on anything it does not understand rather than skipping it.
//
// It is deliberately literal: it reads the statements this repository writes, and it is asserted
// against synthetic chains in `tests/amount-columns-scan.test.ts` - a scanner that is wrong is worse
// than a constant that is wrong, because every later test trusts it.
export interface AmountDeclaration {
  /** The migration that last decided this column. */
  file: string;
  /** Precision of `numeric(p,s)`: total digits. NaN when unreadable. */
  precision: number;
  /** Scale of `numeric(p,s)`: digits after the point. NaN when unreadable. */
  scale: number;
  /**
   * True when the column was found but its scale could not be read - a bare `numeric`, or a type this
   * reader does not know. A caller must treat this as a failure, not as "no declaration": the column
   * exists and nobody knows how many decimals it holds.
   */
  unreadable: boolean;
}

export interface Migration {
  file: string;
  sql: string;
}

type Event =
  | { at: number; kind: "declare"; table: string; precision: number; scale: number }
  | { at: number; kind: "unreadable"; table: string; why: string }
  | { at: number; kind: "rename"; from: string; to: string }
  | { at: number; kind: "dropColumn"; table: string }
  | { at: number; kind: "dropTable"; table: string };

/** `public.` is optional everywhere: a migration may qualify a table or not. */
const TABLE = String.raw`(?:(?:public|"public")\s*\.\s*)?"?(\w+)"?`;
/** `numeric`/`decimal`, with or without a scale. */
const NUMERIC = String.raw`(?:numeric|decimal)`;

/** Statements in one migration that change what a table's `amount` column is. */
function eventsIn(sql: string): Event[] {
  const found: Event[] = [];

  // CREATE TABLE [IF NOT EXISTS] [public.]"expenses" ( ... );
  for (const match of sql.matchAll(
    new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?${TABLE}\\s*\\(([\\s\\S]*?)\\);`, "g")
  )) {
    const body = match[2];
    // The column has to be there at all; anything else in the body is not this file's business.
    if (!/"?amount"?\s+\w/.test(body)) continue;

    const column = body.match(
      new RegExp(`"?amount"?\\s+${NUMERIC}\\s*\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\)`)
    );
    if (column) {
      found.push({
        at: match.index ?? 0,
        kind: "declare",
        table: match[1],
        precision: Number(column[1]),
        scale: Number(column[2]),
      });
      continue;
    }

    // A numeric column with no scale, or a type this reader does not know: both are "the column
    // exists and its scale is unknown", and both have to fail rather than vanish.
    const type = body.match(/"?amount"?\s+([a-z]+)/i);
    found.push({
      at: match.index ?? 0,
      kind: "unreadable",
      table: match[1],
      why: type ? `declared as ${type[1]} without a scale this reader can read` : "declared in a form this reader cannot read",
    });
  }

  // ALTER TABLE [public.]expenses ALTER COLUMN amount [SET DATA TYPE|TYPE] numeric(14,4)
  for (const match of sql.matchAll(
    new RegExp(
      `ALTER TABLE (?:IF EXISTS )?${TABLE}\\s+ALTER COLUMN "?amount"?\\s+(?:SET DATA TYPE|TYPE)\\s+${NUMERIC}\\s*\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\)`,
      "g"
    )
  )) {
    found.push({
      at: match.index ?? 0,
      kind: "declare",
      table: match[1],
      precision: Number(match[2]),
      scale: Number(match[3]),
    });
  }

  // The same statement with no scale: `ALTER COLUMN amount TYPE numeric`.
  for (const match of sql.matchAll(
    new RegExp(
      `ALTER TABLE (?:IF EXISTS )?${TABLE}\\s+ALTER COLUMN "?amount"?\\s+(?:SET DATA TYPE|TYPE)\\s+${NUMERIC}\\b(?!\\s*\\()`,
      "g"
    )
  )) {
    found.push({
      at: match.index ?? 0,
      kind: "unreadable",
      table: match[1],
      why: "altered to a numeric type with no scale",
    });
  }

  // ALTER TABLE [public.]balances RENAME TO balances_archive
  for (const match of sql.matchAll(
    new RegExp(`ALTER TABLE (?:IF EXISTS )?${TABLE}\\s+RENAME TO "?(\\w+)"?`, "g")
  )) {
    found.push({ at: match.index ?? 0, kind: "rename", from: match[1], to: match[2] });
  }

  // ALTER TABLE [public.]expenses DROP COLUMN amount
  for (const match of sql.matchAll(
    new RegExp(`ALTER TABLE (?:IF EXISTS )?${TABLE}\\s+DROP COLUMN (?:IF EXISTS )?"?amount"?`, "g")
  )) {
    found.push({ at: match.index ?? 0, kind: "dropColumn", table: match[1] });
  }

  // DROP TABLE [IF EXISTS] [public.]balances
  for (const match of sql.matchAll(new RegExp(`DROP TABLE (?:IF EXISTS )?${TABLE}`, "g"))) {
    found.push({ at: match.index ?? 0, kind: "dropTable", table: match[1] });
  }

  return found.sort((a, b) => a.at - b.at);
}

/**
 * The amount column in force for each table, after the whole chain.
 *
 * `migrations` must be in the order they run: oldest first.
 */
export function effectiveAmountColumns(migrations: Migration[]): Map<string, AmountDeclaration> {
  const columns = new Map<string, AmountDeclaration>();
  for (const { file, sql } of migrations) {
    for (const event of eventsIn(sql)) {
      if (event.kind === "declare") {
        columns.set(event.table, {
          file,
          precision: event.precision,
          scale: event.scale,
          unreadable: false,
        });
        continue;
      }
      if (event.kind === "unreadable") {
        columns.set(event.table, { file, precision: NaN, scale: NaN, unreadable: true });
        continue;
      }
      if (event.kind === "rename") {
        const carried = columns.get(event.from);
        columns.delete(event.from);
        if (carried) columns.set(event.to, carried);
        continue;
      }
      columns.delete(event.table);
    }
  }
  return columns;
}

/**
 * Every CREATE TABLE in the chain whose body names an `amount` column, and whether this reader
 * produced a declaration for it. Anything in the second list is a style the reader does not
 * understand: the caller must fail on it rather than let a money column go unseen.
 */
export function unreadableCreates(
  migrations: Migration[]
): { file: string; table: string }[] {
  const missed: { file: string; table: string }[] = [];
  for (const { file, sql } of migrations) {
    for (const match of sql.matchAll(
      new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?${TABLE}\\s*\\(([\\s\\S]*?)\\);`, "g")
    )) {
      const body = match[2];
      if (!/"?amount"?\s+\w/.test(body)) continue;
      const understood =
        new RegExp(`"?amount"?\\s+${NUMERIC}\\s*\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\)`).test(body) ||
        new RegExp(`"?amount"?\\s+${NUMERIC}\\b`).test(body);
      if (!understood) missed.push({ file, table: match[1] });
    }
  }
  return missed;
}

export interface ScaledNumericVariable {
  file: string;
  function: string;
  name: string;
  precision: number;
  scale: number;
}

/**
 * Every scaled `numeric(p,s)` value a function declares or returns, in the newest definition of each
 * function, whatever it is called.
 *
 * This is the other half of the same defect: a function can declare `v_amount numeric(12,2)` and round
 * away a fourth decimal before any column sees it, which no column scan can catch. Casts (`::numeric`,
 * `CAST(x AS numeric)`) are not declarations and are ignored; a variable declared without a scale holds
 * any scale and is fine.
 *
 * The name is deliberately not part of the test. An earlier version only looked at names containing
 * `amount`, which meant `v_split_total numeric(12,2)` - the exact shape of the split-sum invariant's
 * second variable - could hold a rounded total and the guard would report nothing. A guard that depends
 * on what somebody named a variable is wrong again the next time somebody writes `v_sum`. The cost of
 * dropping the filter is that a non-money scaled numeric narrower than the money columns also fails;
 * this chain declares two such variables, both `numeric(14,4)`, so the cost today is nothing.
 *
 * Both spellings are read, `CREATE FUNCTION` and `CREATE OR REPLACE FUNCTION`. Reading only the
 * second left a plain `CREATE FUNCTION` invisible to this guard while the SQL guard still saw its
 * body, because that one walks `pg_proc` - the two layers disagreed about which functions exist. Four
 * definitions in the chain use the plain spelling and none declares a scaled numeric.
 *
 * A return type is deliberately not checked, here or in the SQL guard, and the measurement behind that
 * is worth keeping: PostgreSQL does not enforce a function's return typmod. A function declared
 * `RETURNS numeric(5,2)` that returns `123456.789` hands back `123456.789`, in plpgsql and in sql, where
 * a real cast `123456.789::numeric(5,2)` errors with "numeric field overflow". `pg_typeof` is `numeric`
 * and `pg_get_function_result` prints `numeric`, so the typmod is neither preserved nor applied. A
 * narrow return type is documentation, so failing it would add a false positive of exactly the class
 * this guard exists to remove. An earlier version of this file did check it, on the assumption that a
 * narrow return rounds; that assumption was wrong and #420's review caught it.
 *
 * The distinction to keep, because it is the tempting mistake: it is true that the catalogue cannot see
 * a return typmod, and that is a fact about visibility, not a hazard. A guard needs the hazard to exist
 * first. Checking a shape that cannot lose precision is how a guard ends up certifying a non-defect,
 * which is the failure this whole line of work exists to remove - so do not add the rule back on the
 * strength of the visibility argument alone.
 */
export function scaledNumericVariables(migrations: Migration[]): ScaledNumericVariable[] {
  const newestBody = new Map<string, { file: string; body: string }>();

  for (const { file, sql } of migrations) {
    for (const match of sql.matchAll(
      /CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?"?(\w+)"?[\s\S]*?AS \$([A-Za-z_]*)\$([\s\S]*?)\$\2\$/g
    )) {
      newestBody.set(match[1], { file, body: match[3] });
    }
  }

  const found: ScaledNumericVariable[] = [];
  for (const [name, { file, body }] of newestBody) {
    // Comments are stripped first, the way the SQL guard in `supabase/tests/money_scale_columns.sql`
    // does it: the invariant's own body explains that it was "widened from numeric(12,2)", and without
    // the strip that sentence reads as a declaration of `from numeric(12,2)`.
    const code = body.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");

    for (const match of code.matchAll(
      new RegExp(`(?<!:)\\b([A-Za-z_]\\w*)\\s+${NUMERIC}\\s*\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\)`, "gi")
    )) {
      // `AS numeric(p,s)` is a cast, not a declaration: the word before the type is the CAST keyword.
      if (/^(as|cast)$/i.test(match[1])) continue;
      found.push({
        file,
        function: name,
        name: match[1],
        precision: Number(match[2]),
        scale: Number(match[3]),
      });
    }
  }
  return found;
}
