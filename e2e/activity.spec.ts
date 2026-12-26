import { test, expect, type Page } from "@playwright/test";

// #662: the activity page on a real session. The login form is driven the way a person drives it -
// email and password into the real inputs and the real submit - so this covers the auth path and the
// page, not a session injected around the app.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');

  // Wait on the pathname, not a glob: a glob matches `?next=/en/dashboard/activity` inside the login
  // URL itself, so a failed sign-in would satisfy it. On a timeout, put the page's own words in the
  // error - the login form renders the reason it refused, and a bare timeout hides it.
  try {
    await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, {
      timeout: 45_000,
    });
  } catch {
    const text = await page.evaluate(() => document.body.innerText);
    throw new Error(`sign-in did not leave the login page. The page said: ${text}`);
  }

  await page.goto(`/${locale}/dashboard/activity`);
  await page.waitForFunction(
    (path) => window.location.pathname === path,
    `/${locale}/dashboard/activity`,
    { timeout: 45_000 }
  );
}

// The two terminal states the page can reach, in both locales: rows rendered, or the page's own
// failure copy. Waiting for either is a statement about the page, not about the data - and it is the
// only wait that cannot return early, because the loading state is not one of the two.
// A feed row isolates its user-entered strings in a `<bdi>` (#660), so the wait looks for one inside a
// row's own link. It used to look for any `<bdi>` at all, on the reading that the nav carried none -
// true until #660 isolated the signed-in display name in the header and the sidebar, at which point the
// bare selector matched the chrome and this wait returned before the feed had rendered. The href pins
// it to a row: the sidebar's own Groups link is `/dashboard/groups` with no id after it.
const ROW = 'a[href*="/dashboard/groups/"] bdi';
const TERMINAL = [
  "Activity could not be loaded.",
  "تعذّر تحميل النشاط.",
  "No activity yet",
  "لا نشاط بعد",
];

async function waitForFeedOutcome(page: Page) {
  try {
    await page.waitForFunction(
      ({ row, terminal }) =>
        document.querySelectorAll(row).length > 0 ||
        terminal.some((copy) => document.body.innerText.includes(copy)),
      { row: ROW, terminal: TERMINAL },
      { timeout: 45_000 }
    );
  } catch {
    const text = await page.evaluate(() => document.body.innerText);
    throw new Error(
      `the feed never reached rows or a failure state within 45s. The page said: ${text}`
    );
  }
}

// ==========================================
// ⚙️ THE DAY-HEADER CHECK
// ==========================================
//
// #666: this spec used to assert that the page contained the literal `TODAY` and `YESTERDAY`. That
// made the wall clock part of the assertion, and it failed when the seed ran before UTC midnight and
// the page rendered after it: every seeded row was stamped on 25 December, the page's "today" had
// rolled to the 26th, and the spec called a correctly grouped page broken. The clamp that was added
// to the seed to work around it could not bind at the failing instant - `greatest(date_trunc('day',
// now()), now() - interval '5 hours')` at 23:59:50Z returns the plain offset - so it has been removed
// along with the guard test that modelled it.
//
// What is left is the property that was always the point: every row sits under the header for its own
// timestamp. The check below reads each header and the relative times of the rows beneath it, and
// requires the header to be a day the row's own printed age allows. It never asks what day it is, so
// it passes on the shape that used to fail and still fails when a row is filed under the wrong day.

// #680-CHECK-BEGIN
/** A day header and the relative times of the rows beneath it, as the page prints them. */
interface DayBlock {
  header: string;
  ages: string[];
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The page's own day key for an instant, in the reader's zone. */
export function dayKeyOf(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * The day keys a row's timestamp could fall in, given only the precision the page prints.
 *
 * `2h ago` means the row is between two and three hours old, so it covers two instants an hour apart
 * and, if it straddles a day boundary, two days. Both are allowed - the page never claimed more
 * precision than that, and narrowing it here would be inventing one.
 */
export function ageDayKeys(age: string, now: number, timeZone: string): string[] | null {
  const text = age.trim().toLowerCase();
  let low: number;
  let high: number;
  if (text === "just now") {
    low = now - 60_000;
    high = now;
  } else {
    const span = /^(\d+)([mhd]) ago$/.exec(text);
    if (!span) return null;
    const unit = span[2] === "m" ? 60_000 : span[2] === "h" ? 3_600_000 : 86_400_000;
    const count = Number(span[1]);
    low = now - (count + 1) * unit;
    high = now - count * unit;
  }
  return [...new Set([dayKeyOf(new Date(low), timeZone), dayKeyOf(new Date(high), timeZone)])];
}

/**
 * The calendar day before a day key, stepped in UTC.
 *
 * Not `now - 86_400_000`: a local day is 23 or 25 hours long twice a year, so subtracting a fixed
 * 24 hours from the instant lands on the day before the one the page means - or on the same day -
 * exactly when a DST change falls in between. Stepping the date itself cannot be off by an hour.
 */
export function previousDayKey(dayKey: string): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  const previous = new Date(Date.UTC(year, month - 1, day));
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

/** The day key a header names: `Today`, `Yesterday`, or the date the page printed itself. */
export function headerDayKey(header: string, now: number, timeZone: string): string | null {
  const text = header.trim().toLowerCase();
  if (text === "today") return dayKeyOf(new Date(now), timeZone);
  if (text === "yesterday") return previousDayKey(dayKeyOf(new Date(now), timeZone));
  const dated = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(text);
  if (!dated) return null;
  const month = MONTHS.indexOf(dated[2]);
  if (month < 0) return null;
  return `${dated[3]}-${String(month + 1).padStart(2, "0")}-${String(Number(dated[1])).padStart(2, "0")}`;
}

/** Every row that sits under a header its own timestamp does not allow. Empty means the page agrees with itself. */
export function misgroupedRows(blocks: DayBlock[], now: number, timeZone: string): string[] {
  const problems: string[] = [];
  for (const block of blocks) {
    const headerKey = headerDayKey(block.header, now, timeZone);
    if (!headerKey) {
      problems.push(`the header ${JSON.stringify(block.header)} is not a day this check can read`);
      continue;
    }
    if (block.ages.length === 0) {
      problems.push(`the header ${JSON.stringify(block.header)} has no rows under it`);
    }
    for (const age of block.ages) {
      const keys = ageDayKeys(age, now, timeZone);
      if (!keys) {
        problems.push(
          `a row under ${JSON.stringify(block.header)} prints ${JSON.stringify(age)}, which is not an age this check can read`
        );
      } else if (!keys.includes(headerKey)) {
        problems.push(
          `a row under ${JSON.stringify(block.header)} (${headerKey}) prints ${JSON.stringify(age)}, which places it on ${keys.join(" or ")}`
        );
      }
    }
  }
  return problems;
}
// #680-CHECK-END

/** The page as the check needs it: the day headers, the ages beneath them, and one clock for both. */
interface FeedSnapshot {
  blocks: DayBlock[];
  now: number;
  timeZone: string;
}

/**
 * Reads the feed's day headers and the ages under them out of the DOM.
 *
 * Self-contained on purpose. It is serialised with `toString()` and run inside the page twice - once
 * on the real feed and once on the fixture in the case below - so the case and the page exercise the
 * same reader rather than two versions of it. It was the untested part of this file until a CI run
 * showed what `textContent` does to a row: an amount and an age arriving as "123,4005h ago", and a
 * name and an age arriving as "Maadijust now" with no word boundary for the pattern to hold on to.
 * `innerText` keeps the line breaks a reader sees.
 */
function readFeedBlocks(): DayBlock[] {
  const first = document.querySelector("h2");
  const container = first?.parentElement?.parentElement;
  if (!container) return [];

  const blocks: DayBlock[] = [];
  let current: DayBlock | null = null;
  for (const child of Array.from(container.children)) {
    const heading = child.querySelector("h2");
    if (heading) {
      current = { header: ((heading as HTMLElement).innerText || heading.textContent || "").trim(), ages: [] };
      blocks.push(current);
    }
    if (!current) continue;
    const rendered = (child as HTMLElement).innerText || child.textContent || "";
    const headingText = heading ? ((heading as HTMLElement).innerText || heading.textContent || "").trim() : "";
    const body = headingText ? rendered.split(headingText).join(" ") : rendered;
    for (const match of body.matchAll(/\b(just now|\d+[mhd] ago)\b/gi)) current.ages.push(match[0]);
  }
  return blocks;
}

/** The reader as a source string, so the page and the fixture below run the same code. */
const READ_FEED = `(${readFeedBlocks.toString()})()`;

/**
 * One `page.evaluate`, so the headers, the ages, the clock and the zone all come from the same moment
 * in the same context. Sampling the clock in a second round trip would let the two disagree - and a
 * check that spans two clocks can be wrong in a way neither of them shows.
 */
async function feedSnapshot(page: Page): Promise<FeedSnapshot> {
  return page.evaluate(`(() => {
    let timeZone = "UTC";
    try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) {}
    const blocks = ${READ_FEED};
    return { blocks, now: Date.now(), timeZone };
  })()`) as Promise<FeedSnapshot>;
}

test("a real session renders the feed, with the collapsed settlement and headers that match their rows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await waitForFeedOutcome(page);
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).toContain("Activity");
  // the collapsed settlement carries its step and its time, not a bare age
  expect(text).toMatch(/approved · \d+h ago/);
  // the seeded expense name is there and the page did not fall back to the empty state
  expect(text).toContain("Reimbursementforantidisestablishmentarianism");
  expect(text).not.toContain("No activity yet");

  // The fixture spans three days, so the page has to draw a header for more than one of them. Which
  // labels those are depends on the clock the run happens at, and nothing below cares.
  const { blocks, now, timeZone } = await feedSnapshot(page);
  expect(blocks.length, "the feed drew a header for more than one day").toBeGreaterThan(1);
  expect(
    misgroupedRows(blocks, now, timeZone),
    `every row sits under the header for its own day, in ${timeZone}. The page gave ${JSON.stringify(blocks)}`
  ).toEqual([]);
});

// A pure case rather than a page one: no browser, no fixture, just the functions the page check uses.
// It sits here because this file is the only place they live, and it runs as part of the same E2E job.
test("yesterday is the previous local day across a DST change", () => {
  // London, the night the clocks go forward: 29 March 2026 is 23 hours long. At 00:30 local on the
  // 30th, subtracting 24 hours from the instant lands on 28 March, not on the 29th.
  const now = Date.parse("2026-03-29T23:30:00Z");
  expect(dayKeyOf(new Date(now), "Europe/London"), "the clock is just past local midnight").toBe("2026-03-30");
  expect(dayKeyOf(new Date(now - 86_400_000), "Europe/London"), "which is what a fixed 24 hours gets wrong").toBe("2026-03-28");
  expect(headerDayKey("Yesterday", now, "Europe/London"), "yesterday is the 29th").toBe("2026-03-29");
  // And the check agrees: a row an hour old is on the 29th, under the header that says Yesterday.
  expect(misgroupedRows([{ header: "Yesterday", ages: ["1h ago"] }], now, "Europe/London")).toEqual([]);
});

// No server, no database, no build: a static page with the exact adjacency that broke the reader in
// CI, where the amount sits inline against the age and the name sits inline against "just now". With
// `textContent` this returns ["4005h ago"] and nothing for the second row; with `innerText` it returns
// what the reader is supposed to see.
test("the reader takes each row's own age out of the DOM, adjacency and all", async ({ page }) => {
  await page.setContent(`<!doctype html><html><body>
    <div>
      <div><h2>Today</h2><div>Expense added<span>¥123,400</span><div>5h ago</div></div></div>
      <div><div>Member joined<span>Flat 3 · Maadi</span><div>just now</div></div></div>
    </div>
  </body></html>`);
  const blocks = (await page.evaluate(READ_FEED)) as DayBlock[];
  expect(blocks).toEqual([{ header: "Today", ages: ["5h ago", "just now"] }]);
});

test("a 45-character unbroken title does not push the page wide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
  }));
  expect(overflow.doc).toBeLessThanOrEqual(overflow.win);
});

test("Arabic is RTL and prints Western digits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "ar");
  await waitForFeedOutcome(page);
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).not.toMatch(/[\u0660-\u0669]/);
  expect(text).toContain("النشاط");
});
