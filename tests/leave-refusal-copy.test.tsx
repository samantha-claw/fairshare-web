// @vitest-environment jsdom
// #480 — the leave refusal asked the `toasts` translator for `groupSettings.settleFirst` and
// `groupSettings.ownerCannotLeave`. Those sentences live at the top level of the catalog, not under
// `toasts.groupSettings`, and the repo configures no `getMessageFallback`, so the user was shown the
// key path at the exact moment the server refused the leave and they needed a reason.
//
// The catalog is loaded here for real instead of mocked to return keys: the defect was a missing key,
// so a test whose t() returns the key it was asked for would have passed on the broken code. These
// tests assert the sentence the user reads, for both SQLSTATEs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  rpcResult: { data: null, error: null } as { data: unknown; error: unknown },
}));

vi.mock("next/navigation", () => {
  const router = { replace: h.replace, push: h.push, refresh: () => {} };
  return { useRouter: () => router };
});

vi.mock("@/i18n/navigation", () => {
  const router = { replace: h.replace, push: h.push, refresh: () => {} };
  return { useRouter: () => router, Link: "a" };
});

// The real English catalog, resolved the way next-intl resolves it: a namespace, then a dotted key
// inside it. A key that is not there comes back as its path, which is exactly what the broken code
// showed the user, so an assertion on the sentence fails on the defect instead of passing through it.
vi.mock("next-intl", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  // Both catalogues, switchable per test: a claim that the Arabic sentence reaches the reader has to
  // come from rendering it in Arabic.
  const catalogues = {
    en: JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8")),
    ar: JSON.parse(readFileSync(join(process.cwd(), "messages", "ar.json"), "utf8")),
  } as Record<string, any>;
  const active = () =>
    (globalThis as { __testLocale?: string }).__testLocale === "ar" ? catalogues.ar : catalogues.en;

  const resolve = (namespace: string | undefined, key: string, values?: Record<string, unknown>) => {
    let node: unknown = namespace
      ? namespace.split(".").reduce<unknown>((acc, part) => (acc as Record<string, unknown>)?.[part], active())
      : active();
    for (const part of key.split(".")) {
      node = (node as Record<string, unknown>)?.[part];
    }
    if (typeof node !== "string") return `${namespace ? `${namespace}.` : ""}${key}`;
    let out = node;
    if (values) {
      for (const [name, value] of Object.entries(values)) {
        out = out.split(`{${name}}`).join(String(value));
      }
    }
    return out;
  };

  return {
    useTranslations: (namespace?: string) => (key: string, values?: Record<string, unknown>) =>
      resolve(namespace, key, values),
    useLocale: () => ((globalThis as { __testLocale?: string }).__testLocale === "ar" ? "ar" : "en"),
  };
});

vi.mock("@/lib/supabase/client", () => {
  const client = {
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "or", "in", "delete", "update", "insert", "upsert", "single", "maybeSingle"]) {
        chain[method] = () => chain;
      }
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve);
      return chain;
    },
    rpc: async () => h.rpcResult,
  };
  return { createClient: () => client };
});

import { ToastProvider } from "@/providers/toast-provider";
import { useGroupSettings } from "@/hooks/group/use-group-settings";
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const catalog = JSON.parse(
  readFileSync(join(process.cwd(), "messages", "en.json"), "utf8")
) as Record<string, any>;

const GROUP = { id: GROUP_ID, name: "Trip", currency: "USD", owner_id: "someone-else" } as never;

function Surface() {
  const settings = useGroupSettings(GROUP_ID, GROUP, ME, []);

  return (
    <SettingsModal archiving={false} onArchiveGroup={() => {}}
      isOpen
      onClose={() => {}}
      group={GROUP}
      members={[]}
      isOwner={false}
      canLeave
      myNetBalance={0}
      deleteConfirmText={settings.deleteConfirmText}
      onDeleteConfirmTextChange={settings.setDeleteConfirmText}
      deletingGroup={settings.deletingGroup}
      deleteError={settings.deleteError}
      leavingGroup={settings.leavingGroup}
      transferring={false}
      onTransferOwnership={async () => null}
      leaveError={settings.leaveError}
      onDeleteGroup={settings.handleDeleteGroup}
      onLeaveGroup={settings.handleLeaveGroup}
    />
  );
}

async function leaveWithRefusal(
  code: string,
  labels: { leave: string; confirm: string } = {
    leave: catalog.groupSettings.leaveGroup,
    confirm: catalog.toasts.groupSettings.leaveConfirmConfirm,
  }
) {
  h.rpcResult = { data: null, error: { code, message: "refused" } };

  render(
    <ToastProvider>
      <Surface />
    </ToastProvider>
  );

  // The modal labels both its heading and its button "Leave group", so the click goes to the button.
  const leaveButton = screen
    .getAllByText(labels.leave)
    .map((node) => node.closest("button"))
    .find(Boolean) as HTMLButtonElement | undefined;
  if (!leaveButton) throw new Error("leave button not found");
  fireEvent.click(leaveButton);
  fireEvent.click(await screen.findByText(labels.confirm));
}

// #485: the refusal is rendered beside the Leave button, not as a toast. The toast container is the
// tree's only `role="region"` and every toast is an alert inside it, so an alert that is not inside
// that region is the one next to the button. A refusal that went back to a toast would leave no such
// node, and this throws instead of passing.
async function inlineAlert() {
  return waitFor(() => {
    const alert = screen
      .getAllByRole("alert")
      .find((node) => !node.closest('[role="region"]'));
    if (!alert) throw new Error("no alert beside the Leave button");
    return alert;
  });
}

beforeEach(() => {
  h.replace.mockReset();
  h.push.mockReset();
  h.rpcResult = { data: null, error: null };
});

afterEach(() => {
  cleanup();
});

describe("#480 the leave refusal says the sentence, not the key path", () => {
  it("shows the settle-first sentence when the server refuses with 23514", async () => {
    await leaveWithRefusal("23514");

    // #485: the refusal is now shown beside the Leave button rather than as a toast that disappears
    // while the person is still reading it, so the sentence must be the alert's own text.
    const alert = await inlineAlert();
    expect(alert.textContent).toBe(catalog.groupSettings.settleFirst);
    // #485 review: the settled sentence and the refusal cannot both be on screen. Before the click the
    // modal says "you can leave"; once the server refuses, that sentence has to step aside, or the
    // reader gets the wrong answer first and the alert second.
    expect(screen.queryByText(catalog.groupSettings.canLeave)).toBeNull();
    // The defect: the toast carried the path instead of the sentence.
    expect(screen.queryByText("toasts.groupSettings.settleFirst")).toBeNull();
    expect(screen.queryByText("groupSettings.settleFirst")).toBeNull();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("shows the owner-cannot-leave sentence when the server refuses with 42501", async () => {
    await leaveWithRefusal("42501");

    const alert = await inlineAlert();
    expect(alert.textContent).toBe(catalog.groupSettings.ownerCannotLeave);
    expect(screen.queryByText("groupSettings.ownerCannotLeave")).toBeNull();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("keeps the plain failure message for a refusal that is neither", async () => {
    await leaveWithRefusal("XX000");

    // An unexpected code keeps the toast: it is not a refusal the server sends on purpose, so it is a
    // notification rather than a reason to read. Asserted in the toast, and asserted absent from
    // beside the button, so moving it inline would fail here too.
    await waitFor(() =>
      expect(screen.getByText(catalog.groupSettings.unexpectedError)).toBeTruthy()
    );
    const inline = screen
      .queryAllByRole("alert")
      .filter((node) => !node.closest('[role="region"]'));
    expect(inline).toHaveLength(0);
    // An unexpected failure says nothing about the balance, so the settled sentence stays: only a
    // refusal displaces it.
    expect(screen.getByText(catalog.groupSettings.canLeave)).toBeTruthy();
  });

  it("shows the Arabic sentence in Arabic, from the Arabic catalogue", async () => {
    (globalThis as { __testLocale?: string }).__testLocale = "ar";
    const arCatalog = JSON.parse(
      readFileSync(join(process.cwd(), "messages", "ar.json"), "utf8")
    ) as Record<string, any>;
    try {
      await leaveWithRefusal("23514", {
        leave: arCatalog.groupSettings.leaveGroup,
        confirm: arCatalog.toasts.groupSettings.leaveConfirmConfirm,
      });
      // The sentence the reader gets, in Arabic, from rendering - not from reading the JSON.
      const arabicAlert = await inlineAlert();
      expect(arabicAlert.textContent).toBe(arCatalog.groupSettings.settleFirst);
      expect(arCatalog.groupSettings.settleFirst).not.toBe(catalog.groupSettings.settleFirst);
    } finally {
      delete (globalThis as { __testLocale?: string }).__testLocale;
    }
  });

  it("asks no toasts-scoped translator for a groupSettings key", async () => {
    // The guard, not just the instance: the hook's translator is scoped to `toasts`, and every key it
    // asks for has to live under `toasts`. A `groupSettings.*` key through that translator is the bug
    // this file exists for, so the source may not contain one.
    const source = readFileSync(join(process.cwd(), "hooks/group/use-group-settings.ts"), "utf8");
    // The guard is about the refusal's own keys: those must not go through the `toasts` translator.
    // Other groupSettings keys legitimately do - the confirm dialog and the delete branch read them -
    // so the assertion names the two refusal keys instead of the whole namespace.
    for (const key of ["settleFirst", "ownerCannotLeave"]) {
      expect(source, key).not.toContain(`t("groupSettings.${key}`);
      expect(source, key).toContain(`tSettings("${key}")`);
    }
    // And both sentences the refusal needs are still in the catalog under the scope now used.
    for (const key of ["settleFirst", "ownerCannotLeave"]) {
      expect(typeof catalog.groupSettings[key]).toBe("string");
      expect(catalog.groupSettings[key].length).toBeGreaterThan(10);
    }
  });
});
