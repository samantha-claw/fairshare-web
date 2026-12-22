// @vitest-environment jsdom
// #386: the Settle Up sheet was the one dialog on the group page a screen reader was given nothing
// for. Add Expense produced `role="dialog"` in both languages and Settle Up produced no role, no
// `aria-modal` and no accessible name, because it was hand-rolled while the other four sheets on the
// page rendered inside the shared `Modal`. The sheet moves money between two people, so it is the one
// that most needs an announced boundary and an announced title.
//
// These render the real component against the real catalogs, so the assertion is on the sentence a
// user hears ("Settle Up", "تسوية") rather than on the presence of an attribute that could be empty.
// The name comes from `aria-label`, which the primitive sets from the same `title` it is given, so a
// sheet that lost its title would fail here rather than announce an empty name.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { SettleModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settle-modal";
import type { Member } from "@/types/group";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

const SARA: Member = {
  id: "u2",
  username: "sara",
  full_name: "Sara Ahmed",
  display_name: "Sara",
  avatar_url: "",
  profiles: {
    username: "sara",
    full_name: "Sara Ahmed",
    display_name: "Sara",
    avatar_url: "",
  },
};

function renderSheet(locale: "en" | "ar", isOpen = true) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <SettleModal
        isOpen={isOpen}
        onClose={() => {}}
        otherMembers={[SARA]}
        settleReceiver="u2"
        onReceiverChange={() => {}}
        settleAmount="10"
        onAmountChange={() => {}}
        currency="USD"
        submitting={false}
        onSubmit={() => {}}
      />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#386 the settle sheet announces itself as a dialog, in both languages", () => {
  it("exposes a dialog named 'Settle Up' in English", () => {
    renderSheet("en");

    const dialog = screen.getByRole("dialog", { name: "Settle Up" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    // The visible title is the same sentence, so the announced name is not the only place it appears.
    expect(screen.getByRole("heading", { name: "Settle Up" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send Settlement" })).toBeTruthy();
  });

  it("exposes a dialog named 'تسوية' in Arabic", () => {
    renderSheet("ar");

    const dialog = screen.getByRole("dialog", { name: "تسوية" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByRole("button", { name: "إرسال التسوية" })).toBeTruthy();
  });

  it("renders no dialog at all when the sheet is closed", () => {
    renderSheet("en", false);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Settle Up")).toBeNull();
  });

  it("shows the catalog sentence, not the key it came from", () => {
    renderSheet("en");

    expect(screen.queryByText("settleModal.title")).toBeNull();
    expect(screen.queryByText("settleModal.send")).toBeNull();
  });
});
