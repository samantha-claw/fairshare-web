// [API] Stage 2B Step 5: turn the RFC #1 golden vectors into a SQL test.
//
// tests/fixtures/money-vectors.json is the one place the cases live. tests/money-vectors.test.ts
// asserts lib/money.ts reproduces every one of them, and this script writes the same cases into
// supabase/tests/money_vectors.sql so the write path is checked against the same numbers. The SQL
// file is generated, never edited: a test regenerates it in memory and fails if the file on disk
// differs, so a hand-edited SQL file cannot drift away from the vectors.
//
// Determinism, because the drift test depends on it: participants and cases are emitted in the
// order the fixture lists them, amounts are rendered from integer minor units by string arithmetic
// (never a float, never a locale-dependent formatter), and the output uses LF line endings only.
//
//   node scripts/gen-money-vectors.mjs           # rewrite supabase/tests/money_vectors.sql
//   node scripts/gen-money-vectors.mjs --check   # exit 1 if the file is out of date

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIXTURE = new URL("../tests/fixtures/money-vectors.json", import.meta.url);
const OUTPUT = new URL("../supabase/tests/money_vectors.sql", import.meta.url);

/** 1234 minor units of a 2-decimal currency is "12.34", by string arithmetic. */
function toAmountString(minorUnits, exponent) {
  const negative = minorUnits < 0;
  const digits = String(Math.abs(minorUnits)).padStart(exponent + 1, "0");
  const whole = exponent === 0 ? digits : digits.slice(0, digits.length - exponent);
  const fraction = exponent === 0 ? "" : `.${digits.slice(digits.length - exponent)}`;
  return `${negative ? "-" : ""}${whole}${fraction}`;
}

const EXPONENTS = { USD: 2, JPY: 0, KWD: 3 };

function groupId(index) {
  return `b3000000-0000-4000-8000-00000000a${String(index).padStart(3, "0")}`;
}

export function generateVectorsSql(fixture) {
  const participants = Object.entries(fixture.participants);
  const dbCases = fixture.cases.filter((testCase) => testCase.dbCase);

  // One group per currency, because validate_expense_currency stamps the group's currency on the
  // expense and the storage assertion would otherwise be comparing across currencies.
  const currencies = [];
  for (const testCase of dbCases) {
    if (!currencies.includes(testCase.currency)) currencies.push(testCase.currency);
  }

  const lines = [];
  const push = (line = "") => lines.push(line);

  push("-- GENERATED FILE - do not edit by hand.");
  push("-- Source: tests/fixtures/money-vectors.json");
  push("-- Regenerate: node scripts/gen-money-vectors.mjs");
  push("--");
  push("-- [API] #35 / RFC #1: the write path must store exactly the golden vectors' splits.");
  push("-- tests/money-vectors.test.ts proves lib/money.ts produces these numbers; this file proves");
  push("-- the RPC persists them unchanged, so the allocator and the database cannot disagree about");
  push("-- a cent. Cases marked dbCase:false in the fixture are not here: a negative total and a zero");
  push("-- total are refused by the RPC's positive-amount rule, and a three-decimal currency cannot");
  push("-- be stored exactly in numeric(12,2), which is RFC #1's storage decision rather than an");
  push("-- allocator question.");
  push();
  push("\\set ON_ERROR_STOP on");
  push("BEGIN;");
  push();
  push("CREATE TEMP TABLE t_users (k text PRIMARY KEY, v uuid NOT NULL);");
  push("INSERT INTO t_users (k, v) VALUES");
  push(
    participants
      .map(([key, id]) => `  ('${key}', '${id}')`)
      .join(",\n") + ";"
  );
  push();
  push("-- handle_new_user() creates the profile row from this insert.");
  push("INSERT INTO auth.users (id, email, raw_user_meta_data)");
  push("SELECT v, 'mv_' || k || '@example.test', jsonb_build_object('username', 'mv_' || k)");
  push("FROM t_users;");
  push();

  currencies.forEach((currency, index) => {
    push(`-- group for ${currency}`);
    // #34: groups.invite_token is gone; invite links are rows in public.group_invites now.
    push("INSERT INTO public.groups (id, name, owner_id, currency)");
    push(
      `VALUES ('${groupId(index + 1)}', 'Money vectors ${currency}', (SELECT v FROM t_users WHERE k = 'u1'), '${currency}');`
    );
    push("INSERT INTO public.group_members (group_id, user_id, role)");
    push("SELECT");
    push(`  '${groupId(index + 1)}',`);
    push("  v,");
    push("  CASE WHEN k = 'u1' THEN 'owner'::group_role ELSE 'member'::group_role END");
    push("FROM t_users;");
    push();
  });

  for (const testCase of dbCases) {
    const exponent = EXPONENTS[testCase.currency];
    const currencyIndex = currencies.indexOf(testCase.currency) + 1;
    const entries = Object.entries(testCase.expectedMinor);
    const caller = Object.keys(testCase.weights)[0];

    push(`-- case: ${testCase.name} (${testCase.currency}, ${testCase.totalMinor} minor units)`);
    push("DO $$");
    push("DECLARE");
    push(`  v_group uuid := '${groupId(currencyIndex)}';`);
    push(`  v_payer uuid := (SELECT v FROM t_users WHERE k = '${caller}');`);
    // Read every id before the role switch: inside the block the role is `authenticated`, which has
    // no privilege on the temp table, so a subselect in the argument list would fail there.
    const userKeys = [...new Set([caller, ...entries.map(([key]) => key)])];
    for (const key of userKeys) {
      push(`  v_${key} uuid := (SELECT v FROM t_users WHERE k = '${key}');`);
    }
    push("  v_expense uuid;");
    push("  v_stored numeric;");
    push("BEGIN");
    push(
      `  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);`
    );
    push("  EXECUTE 'SET LOCAL ROLE authenticated';");
    push("  v_expense := public.add_expense_custom_split(");
    push(`    v_group,`);
    push(`    '[VEC] ${testCase.name}',`);
    push(`    ${toAmountString(testCase.totalMinor, exponent)},`);
    push("    jsonb_build_array(");
    // The weight travels with the split: since #35 the RPC stores it, and since the trigger change
    // a shares row without one is refused, so the vector has to send what the form sends.
    const splitType = splitTypeOf(testCase);
    const weightOf = (key) => {
      if (splitType === "shares") return `, 'shares', ${testCase.weights[key]}`;
      if (splitType === "percentage") return `, 'percentage', ${(testCase.weights[key] / 100).toFixed(2)}`;
      return "";
    };
    push(
      entries
        .map(
          ([key, minor]) =>
            `      jsonb_build_object('user_id', v_${key}, 'amount', ${toAmountString(minor, exponent)}${weightOf(key)})`
        )
        .join(",\n")
    );
    push("    ),");
    push(`    '${splitTypeOf(testCase)}',`);
    push("    v_payer,");
    push("    'other'");
    push("  );");
    push("  EXECUTE 'RESET ROLE';");
    push("  PERFORM set_config('request.jwt.claims', '', true);");
    push();
    push("  -- every stored split is the vector's amount, and they sum to the vector's total");
    entries.forEach(([key, minor]) => {
      push("  SELECT amount INTO v_stored FROM public.expense_splits");
      push(`  WHERE expense_id = v_expense AND user_id = v_${key};`);
      push("  IF v_stored IS DISTINCT FROM " + toAmountString(minor, exponent) + "::numeric THEN");
      push(
        `    RAISE EXCEPTION 'FAILED: ${testCase.name} stored % for ${key}, expected ${toAmountString(minor, exponent)}', v_stored;`
      );
      push("  END IF;");
    });
    push("  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;");
    push(`  IF v_stored IS DISTINCT FROM ${toAmountString(testCase.totalMinor, exponent)}::numeric THEN`);
    push(
      `    RAISE EXCEPTION 'FAILED: ${testCase.name} splits sum to %, expected ${toAmountString(testCase.totalMinor, exponent)}', v_stored;`
    );
    push("  END IF;");
    push("END $$;");
    push();
  }

  push("ROLLBACK;");

  return lines.join("\n") + "\n";
}

function splitTypeOf(testCase) {
  if (testCase.name.startsWith("percentage")) return "percentage";
  if (testCase.name.startsWith("shares")) return "shares";
  return "equal";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const sql = generateVectorsSql(fixture);
  const check = process.argv.includes("--check");

  if (check) {
    const current = readFileSync(OUTPUT, "utf8");
    if (current !== sql) {
      console.error("supabase/tests/money_vectors.sql is out of date. Run: node scripts/gen-money-vectors.mjs");
      process.exit(1);
    }
    console.log("supabase/tests/money_vectors.sql matches the fixture.");
  } else {
    writeFileSync(OUTPUT, sql);
    console.log(`wrote ${fileURLToPath(OUTPUT)}`);
  }
}
