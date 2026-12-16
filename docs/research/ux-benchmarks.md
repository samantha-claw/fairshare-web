# UX and feature benchmarks: Splitwise, Tricount, Splid

Part of #27. Read on 16 December 2026. Everything here is a comparison of published product
pages, not a test of the competitor apps and not a claim that FairShare is missing a signed-in
feature. Where a source does not state something, the row says so instead of guessing.

Sources, all public, read on the date above:

- Splitwise home page — https://www.splitwise.com/
- Tricount, multi-currency — https://www.tricount.com/en-us/features/multi-currency-support
- Splid, English home page — https://splid.app/english

FairShare's own column is read from this repository at `0d17770`, with the file named for each
claim, so a reviewer can check it rather than take it on trust.

## 1. Currency conversion

| Product | What the source says |
| --- | --- |
| Tricount | "Pay in local currency and keep the group's expenses together. tricount converts costs into one currency for your trip." The expense flow asks for "the currency on the bill", and the trip total shows "the converted cost". |
| Splid | "Choose from more than 150 currencies and let Splid automatically convert the amount." |
| Splitwise | The home page does not mention currency at all. Multi-currency handling is not stated there. |
| FairShare | Each group carries one currency, and balances are kept in that currency. `lib/profile/balances.ts` deliberately leaves `other_currency_balances` out of the profile total rather than adding unlike currencies together — so amounts in a second currency are bucketed, never converted. No exchange rate exists in the app: a case-insensitive search for `exchange_rate` across the repository finds nothing outside this document, and the only related hits (`rg -i 'exchange.rate'`) are two planning lines in `STUDY.md` that name `exchangerate.host` as a future integration. |

The gap is real and it is the one with the largest design surface: a rate has to come from
somewhere (a daily feed or a manual rate per expense), it has to be frozen at entry so a later
rate change does not rewrite history, and the balance maths has to stay exact. That is an RFC, not
a polish task.

## 2. Offline expense entry

| Product | What the source says |
| --- | --- |
| Splid | "Works on and offline. Create an offline group and get settling up under control within seconds. Or, activate the sync to enter expenses together." Offline entry is a first-class mode, not a cache. |
| Tricount | Not stated on the page read. |
| Splitwise | Not stated on the page read. |
| FairShare | There is an offline page (`app/[locale]/offline/page.tsx`) with a retry button, and the PWA install prompt. The retry is a `window.location.reload()`, so the page cannot do anything with what was typed before the connection dropped. Nothing queues an expense written while offline, and nothing replays it later. |

## 3. Import

| Product | What the source says |
| --- | --- |
| Tricount | Not stated on the page read; the page links to a general features index that was not read. |
| Splid | Not stated on the page read. |
| Splitwise | Not stated on the page read. |
| FairShare | No import path exists: no CSV or spreadsheet reader anywhere in the app, and expenses are created only through the expense form. |

Import is cheap to scope and expensive to get right: a CSV needs a column mapping, a preview, a
duplicate rule, and a partial-failure story that does not leave half a group imported.

## 4. Receipts

| Product | What the source says |
| --- | --- |
| Tricount | A quoted review on the page mentions "the ability to upload photos for each expense as a reference". That is a user's description, not the product's own claim. |
| Splid | Not stated on the page read. |
| Splitwise | Not stated on the page read. |
| FairShare | No attachment field on an expense. The only `Receipt` in the expenses tab is the lucide icon used for the empty state (`expenses-tab.tsx:10`). |

An attachment is the smallest of the five in product terms and the largest in infrastructure: it
needs a storage bucket, an RLS policy per expense, a size and MIME check, and a deletion path that
runs with the expense. #226 already showed how much of that is easy to get wrong.

## 5. Recurring expenses

| Product | What the source says |
| --- | --- |
| Splitwise | Not stated on the home page. |
| Tricount | Not stated on the page read. |
| Splid | Not stated on the page read. |
| FairShare | No recurrence field, no scheduler, no job that creates an expense on a date. |

## What this document does not establish

- Whether Splitwise, Tricount or Splid offer import, receipts or recurring expenses in the app
  itself. Their public pages do not say, and reading a competitor's signed-in product is out of
  scope here.
- How any of them behave on a slow or flaky connection, beyond Splid's own claim.
- Anything about pricing or limits.

Closing any of these is a product decision for LEAD, and the first two (conversion, offline entry)
touch the money path, so they need an RFC before code.
