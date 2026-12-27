import { z } from "zod";
import { isPinnedCurrency } from "@/lib/currencies";
import { USERNAME_CHARSET } from "@/lib/username-availability";

// No eval, on purpose (#337). Zod's fast path probes `new Function` and then compiles a validator
// with it. The app's CSP allows scripts only by nonce and never 'unsafe-eval', so both calls are
// blocked, and a blocked call is reported as a `securitypolicyviolation` even though zod swallows
// the throw and falls back to the interpreter - so the parse works and the console fills with
// violations that read like a broken policy. `jitless` skips the probe and the compile. It is set
// here because this module is where the schemas are built, and it runs before any of them parses;
// zod keeps the flag on `globalThis`, so it covers every bundled copy. The server pays the same
// interpreter cost, which does not matter at these schema sizes.
z.config({ jitless: true });

// ── Auth ──────────────────────────────────────────────────────
export const signInSchema = z.object({
  email: z
    .string()
    .min(1, "Email is required.")
    .email("Please enter a valid email address."),
  password: z
    .string()
    .min(1, "Password is required."),
});

export const signUpSchema = z.object({
  username: z
    .string()
    .min(3, "Username must be at least 3 characters.")
    .max(30, "Username must be under 30 characters.")
    .regex(USERNAME_CHARSET, "Username can only contain lowercase letters, numbers, and underscores."),
  fullName: z
    .string()
    .max(100, "Full name must be under 100 characters.")
    .optional(),
  email: z
    .string()
    .min(1, "Email is required.")
    .email("Please enter a valid email address."),
  password: z
    .string()
    .min(6, "Password must be at least 6 characters."),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords do not match.",
  path: ["confirmPassword"],
});

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .min(1, "Email is required.")
    .email("Please enter a valid email address."),
});

// ── Profile ───────────────────────────────────────────────────

/**
 * #643: the four profile bounds, in characters - code points, which is the unit `char_length` counts.
 * `profiles_display_name_len`, `profiles_full_name_len`, `profiles_bio_len` and `username_length` carry
 * the same numbers, so the schema, the counters and the fields read them from here rather than each
 * carrying a literal.
 */
export const PROFILE_DISPLAY_NAME_MAX_LENGTH = 50;
export const PROFILE_USERNAME_MAX_LENGTH = 30;
export const PROFILE_FULL_NAME_MAX_LENGTH = 100;
export const PROFILE_BIO_MAX_LENGTH = 250;

export const profileEditSchema = z.object({
  display_name: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters.")
    .max(
      PROFILE_DISPLAY_NAME_MAX_LENGTH,
      `Display name must be under ${PROFILE_DISPLAY_NAME_MAX_LENGTH} characters.`
    ),
  username: z.preprocess(
    (val) => (typeof val === "string" ? val.toLowerCase().trim() : val),
    z
      .string()
      .min(3, "Username must be at least 3 characters.")
      .max(
        PROFILE_USERNAME_MAX_LENGTH,
        `Username must be under ${PROFILE_USERNAME_MAX_LENGTH} characters.`
      )
      .regex(USERNAME_CHARSET, "Username can only contain lowercase letters, numbers, and underscores.")
  ),
  full_name: z
    .string()
    .max(
      PROFILE_FULL_NAME_MAX_LENGTH,
      `Full name must be under ${PROFILE_FULL_NAME_MAX_LENGTH} characters.`
    )
    .optional(),
  bio: z
    .string()
    .max(
      PROFILE_BIO_MAX_LENGTH,
      `Bio must be under ${PROFILE_BIO_MAX_LENGTH} characters.`
    )
    .optional(),
  avatar_url: z.string().optional(),
});

// ── Groups ────────────────────────────────────────────────────

/**
 * #41: the one maximum for a group name. `create_group` raises 'Group name is too long.' above 80
 * characters (supabase/migrations/20261212380000_create_group_rpc.sql), so the schema, the input's
 * maxLength and the counter on the create page all read the number from here instead of each carrying
 * their own.
 */
export const GROUP_NAME_MAX_LENGTH = 80;

/**
 * #635: the one maximum for a group description, in characters - code points, which is the unit
 * `char_length` counts in PostgreSQL. `group_description_length` (20261224120000), `create_group` and
 * `update_group_description` all refuse above this number, so the schema and the create form's counter
 * read it from here instead of each carrying a 500.
 */
export const GROUP_DESCRIPTION_MAX_LENGTH = 500;

/**
 * #635: counts characters the way the database does - code points - rather than UTF-16 code units.
 * `"😀".length` is 2 while `char_length('😀')` is 1, so a count built on `.length` reports a limit at
 * half the length for anything outside the basic plane: 250 emoji read as 500. `[...value]` iterates
 * code points, which is the number `char_length` returns, so a count shown to the user cannot disagree
 * with the function that will refuse or accept the save.
 */
export const countCharacters = (value: string): number => [...value].length;

/**
 * #639: the UTF-16 cap to put on an input whose real bound is `maxCharacters` code points.
 *
 * An HTML `maxLength` is counted in UTF-16 code units and a code point is one or two of them, so a cap
 * of `maxCharacters` refuses astral text at half the stated length - which is what both group fields did
 * before #635 and #639. `maxCharacters * 2` is the smallest cap that cannot refuse a legal value; this
 * leaves four times that, so text someone is still writing past the bound is not cut mid-thought while a
 * runaway paste is still bounded. The number is deliberately not the bound: the schema and the function
 * are the bound, and both count code points.
 */
export const pasteGuard = (maxCharacters: number): number => maxCharacters * 8;

export const createGroupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Group name is required.")
    // #41: create_group rejects a name over GROUP_NAME_MAX_LENGTH, so this has to stop the user first.
    // Zod counts code points here and char_length counts them there, so the two limits are the same
    // limit, astral characters included - a name that passes this cannot be rejected by the function
    // for length.
    .max(
      GROUP_NAME_MAX_LENGTH,
      `Group name must be under ${GROUP_NAME_MAX_LENGTH} characters.`
    ),
  description: z
    .string()
    // #649: `.trim()` before `.max`, for the same reason the name has it: `create_group` stores
    // `nullif(btrim(coalesce(p_description, '')), '')` and `update_group_description` the same, so the
    // function measures the trimmed value. Without this the form refused 501 characters for text the
    // function stores as 500, and the counter beside it agreed with the schema rather than the function.
    .trim()
    // #635: the bound is code points, the same number the CHECK and both functions enforce. Zod 4's
    // `.max` counts a string in code points (it only uses the UTF-16 count when that count is already
    // inside the bound, where both measures give the same answer), so this agrees with `char_length`
    // instead of counting an astral character twice the way `.length` does. That is zod's behaviour
    // rather than the language's, so tests/group-description-counter.test.tsx pins it: an upgrade that
    // went back to code units would fail there rather than silently halving the limit.
    .max(
      GROUP_DESCRIPTION_MAX_LENGTH,
      `Description must be under ${GROUP_DESCRIPTION_MAX_LENGTH} characters.`
    )
    .optional(),
  currency: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(
      z.string().refine(isPinnedCurrency, {
        message: "Currency must be one of the currencies the app offers (e.g. USD).",
      })
    )
    .default("USD"),
});

export const groupSettingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Group name is required.")
    // #296: the same maximum as creation, read from the same constant. This schema carried its own
    // 100, which is the column's limit rather than the app's - `create_group` refuses anything over
    // GROUP_NAME_MAX_LENGTH, so a rename form wired to this schema would have accepted names the
    // database refuses. The column followed on 21 Dec: `20261221160000_group_name_max_80` re-added
    // `group_name_length` as 1 to 80 (0 rows were in the 81-100 band), so this constant, the
    // function and the constraint now carry one number.
    .max(GROUP_NAME_MAX_LENGTH, `Group name must be under ${GROUP_NAME_MAX_LENGTH} characters.`),
  description: z
    .string()
    // #643: the last literal 500 in this file. Nothing consumes this schema's description today, so
    // folding it onto the constant is a one-line change with no behaviour behind it - and it is one
    // fewer number to drift when #633's rename form starts reading it.
    .max(
      GROUP_DESCRIPTION_MAX_LENGTH,
      `Description must be under ${GROUP_DESCRIPTION_MAX_LENGTH} characters.`
    )
    .optional(),
  currency: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(
      z.string().refine(isPinnedCurrency, {
        message: "Currency must be one of the currencies the app offers (e.g. USD).",
      })
    ),
});

// ── Expenses ──────────────────────────────────────────────────
export const expenseSplitSchema = z.object({
  user_id: z.string().uuid("Invalid user ID."),
  amount: z.number().positive("Each split amount must be positive."),
  percentage: z.number().positive("Each split percentage must be positive.").optional(),
  percent: z.number().positive("Each split percentage must be positive.").optional(),
}).superRefine((split, ctx) => {
  if (
    typeof split.percentage === "number" &&
    typeof split.percent === "number" &&
    Math.abs(split.percentage - split.percent) > 0.000001
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Use either percentage or percent, or provide matching values.",
      path: ["percentage"],
    });
  }
});

export const expenseSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Expense name is required.")
    .max(200, "Expense name must be under 200 characters."),
  amount: z
    .number("Amount must be a number.")
    .positive("Amount must be greater than zero.")
    .max(1_000_000, "Amount seems too large."),
  paid_by: z.string().uuid("Invalid payer."),
  split_type: z.enum(["equal", "exact", "custom", "percentage", "shares"]),
  category: z.string().trim().min(1, "Please select a category."),
  notes: z
    .string()
    .max(500, "Notes must be under 500 characters.")
    .optional(),
  splits: z.array(expenseSplitSchema).min(1, "At least one split is required."),
}).superRefine((data, ctx) => {
  // No tolerance: the splits must add up to the expense to the last minor unit. Compared in whole
  // cents so float addition cannot open a gap of its own.
  const toCents = (value: number) => Math.round(value * 100);

  if (data.split_type === "custom" || data.split_type === "exact" || data.split_type === "shares") {
    const totalCents = data.splits.reduce((sum, s) => sum + toCents(s.amount), 0);
    if (totalCents !== toCents(data.amount)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Split values must match the expense total.",
        path: ["splits"],
      });
    }
  }

  const hasAnyPercentage = data.splits.some(
    (s) => typeof s.percentage === "number" || typeof s.percent === "number"
  );
  const shouldValidatePercentages = data.split_type === "percentage" || hasAnyPercentage;

  if (!shouldValidatePercentages) return;

  const percentages = data.splits.map((s, index) => {
    const value = typeof s.percentage === "number"
      ? s.percentage
      : typeof s.percent === "number"
        ? s.percent
        : null;

    if (value === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Each split must include a percentage in percentage mode.",
        path: ["splits", index, "percentage"],
      });
    }

    return value;
  });

  if (percentages.some((p) => p === null)) return;

  const resolvedPercentages = percentages as number[];
  const totalPercent = resolvedPercentages.reduce((sum, p) => sum + p, 0);
  if (Math.round(totalPercent * 100) !== 10000) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "For percentage splits, percentages must total 100%.",
      path: ["splits"],
    });
    return;
  }

  data.splits.forEach((split, index) => {
    const percentage = resolvedPercentages[index];
    // In cents, like the other side of the comparison. This used to mix dollars and cents, so every
    // percentage split failed: 3.33 in cents is 333, and the expected share was computed as 3.333.
    const expectedCents = Math.round(data.amount * 100 * percentage) / 100;

    // The allocation is largest-remainder, so a split can sit one minor unit away from its exact
    // proportional amount. More than that means the amount and the percentage disagree.
    if (Math.abs(toCents(split.amount) - expectedCents) > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Split amount must match the amount implied by its percentage.",
        path: ["splits", index, "amount"],
      });
    }
  });
});

// ── Settlements ───────────────────────────────────────────────
// #707: the settlement ceiling is 10,000,000, ten times the single-expense cap above. A settlement can
// legitimately clear a balance built from many expenses, so it is not held to one expense's limit; the
// expense cap stays where it is.
//
// This is the only bound on a settlement's amount today. The `settlements` table carries
// `settlement_positive` (amount > 0) and the currency scale rule, and no upper bound; the database half
// of #707 caps expenses and leaves settlements alone. So this ceiling is a client guard and nothing
// else until that half lands - which is why it is written here rather than assumed to be enforced twice.
export const settlementSchema = z.object({
  to_user: z.string().uuid("Please select who you are paying."),
  amount: z
    .number("Amount must be a number.")
    .positive("Amount must be greater than zero.")
    .max(10_000_000, "Amount seems too large."),
  notes: z
    .string()
    .max(500, "Notes must be under 500 characters.")
    .optional(),
});

// ── Friends ───────────────────────────────────────────────────
export const friendSearchSchema = z.object({
  query: z
    .string()
    .min(1, "Please enter a username to search.")
    .max(30, "Search query too long.")
    .regex(USERNAME_CHARSET, "Search by username only (lowercase letters, numbers, underscores)."),
});

// ── Inferred Types ────────────────────────────────────────────
export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ProfileEditInput = z.infer<typeof profileEditSchema>;
export type CreateGroupInput = z.infer<typeof createGroupSchema>;
export type GroupSettingsInput = z.infer<typeof groupSettingsSchema>;
export type ExpenseInput = z.infer<typeof expenseSchema>;
export type SettlementInput = z.infer<typeof settlementSchema>;
export type FriendSearchInput = z.infer<typeof friendSearchSchema>;
