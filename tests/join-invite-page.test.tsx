// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

// The page's job is one decision: is this invite usable, and is the visitor signed in. These tests
// hold it to that, with the modal stubbed so the assertions are about what the page passes it, and
// with next-intl and the router stubbed so no locale or framework behaviour is assumed.
const h = vi.hoisted(() => ({
  search: { value: "" },
  replace: vi.fn(),
  push: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(h.search.value),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace, push: h.push }),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => `joinPage.${key}`,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getSession: h.getSession } }),
}));

vi.mock("@/components/modals/join-group-confirm-modal", () => ({
  JoinGroupConfirmModal: (props: { groupId: string; token?: string | null; isOpen: boolean }) => (
    <div
      data-testid="join-modal"
      data-group={props.groupId}
      data-token={props.token ?? ""}
      data-open={String(props.isOpen)}
    />
  ),
}));

import { JoinRoute } from "@/components/join/join-invite-page";
import { recallInvite, rememberInvite } from "@/lib/join/invite-store";

const GROUP = "3f2b1c8e-6a1d-4f7b-9c2e-8d5a4b7c1e90";
const TOKEN = "9a7c4e21-3b6d-4c8f-a1e2-5d9b8c7f6a30";

const signedIn = () => h.getSession.mockResolvedValue({ data: { session: { access_token: "test" } } });
const signedOut = () => h.getSession.mockResolvedValue({ data: { session: null } });

const OTHER_GROUP = "b1d4a7f2-5c8e-4a3b-9f6d-2e1c0b9a8d70";

beforeEach(() => {
  sessionStorage.clear();
  h.search.value = "";
  h.replace.mockReset();
  h.push.mockReset();
  h.getSession.mockReset();
});

afterEach(cleanup);

describe("/join page states (#45)", () => {
  it("mounts the join modal for a valid invite and a signed-in visitor", async () => {
    h.search.value = `?id=${GROUP}&token=${TOKEN}`;
    signedIn();

    render(<JoinRoute />);

    const modal = await screen.findByTestId("join-modal");
    expect(modal.getAttribute("data-group")).toBe(GROUP);
    // The token still reaches the modal: stripping the URL must not break the join.
    expect(modal.getAttribute("data-token")).toBe(TOKEN);
    expect(modal.getAttribute("data-open")).toBe("true");

    // #34: once the page has taken the invite, the token leaves the URL. The modal above is the proof
    // that the page still holds it; this is the proof that the address bar no longer does.
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith(`/join?id=${GROUP}`));
    expect(h.replace.mock.calls.flat().join(" ")).not.toContain(TOKEN);
  });

  it("renders the invite modal and nothing of its own behind it (#357)", async () => {
    h.search.value = `?id=${GROUP}&token=${TOKEN}`;
    signedIn();

    render(<JoinRoute />);

    // The invitee state is the one under test: the modal is mounted and open.
    const modal = await screen.findByTestId("join-modal");
    expect(modal.getAttribute("data-open")).toBe("true");

    // And the page contributes no heading of its own. It used to draw an icon and an <h1> here, which
    // the modal's scrim then dimmed into what looked like an empty screen on mobile.
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByText("joinPage.title")).toBeNull();

    // The assertion above is only worth something if this page can render a heading at all, so the
    // next state is the contrast: the same query finds the heading the incomplete state owns. It uses
    // a different group id, because the invitee render above remembered this one for the tab (#34)
    // and asking for it again would put the modal back.
    cleanup();
    h.search.value = `?id=${OTHER_GROUP}`;
    render(<JoinRoute />);
    const heading = await screen.findByRole("heading");
    expect(heading.textContent).toBe("joinPage.incompleteTitle");
  });

  it("sends a signed-out visitor to login with this invite as next, and mounts nothing", async () => {
    h.search.value = `?id=${GROUP}&token=${TOKEN}`;
    signedOut();

    render(<JoinRoute />);

    expect(await screen.findByText("joinPage.signingIn")).toBeTruthy();
    expect(h.replace).toHaveBeenCalledTimes(1);
    expect(h.replace).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent(`/join?id=${GROUP}&token=${TOKEN}`)}`
    );
    expect(screen.queryByTestId("join-modal")).toBeNull();
  });

  it("treats a rejected session read as signed out instead of hanging on the spinner", async () => {
    h.search.value = `?id=${GROUP}&token=${TOKEN}`;
    h.getSession.mockRejectedValue(new Error("storage unavailable"));

    render(<JoinRoute />);

    expect(await screen.findByText("joinPage.signingIn")).toBeTruthy();
    expect(h.replace).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent(`/join?id=${GROUP}&token=${TOKEN}`)}`
    );
    expect(screen.queryByTestId("join-modal")).toBeNull();
    expect(screen.queryByText("joinPage.checking")).toBeNull();
  });

  it("shows the incomplete state when the token is missing, and never queries for the group", async () => {
    h.search.value = `?id=${GROUP}`;
    signedIn();

    render(<JoinRoute />);

    expect(await screen.findByText("joinPage.incompleteTitle")).toBeTruthy();
    expect(screen.getByText("joinPage.incompleteBody")).toBeTruthy();
    expect(screen.queryByTestId("join-modal")).toBeNull();
    // The legacy direct-query path would have needed a session lookup; the page must not take it.
    expect(h.getSession).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("shows the incomplete state when the group id is missing", async () => {
    h.search.value = `?token=${TOKEN}`;
    signedIn();

    render(<JoinRoute />);

    expect(await screen.findByText("joinPage.incompleteTitle")).toBeTruthy();
    expect(screen.queryByTestId("join-modal")).toBeNull();
  });

  it("shows the invalid state for a token that is not a token", async () => {
    h.search.value = `?id=${GROUP}&token=not-a-token`;
    signedIn();

    render(<JoinRoute />);

    expect(await screen.findByText("joinPage.invalidTitle")).toBeTruthy();
    expect(screen.queryByTestId("join-modal")).toBeNull();
    expect(h.getSession).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("ignores an incoming next param instead of forwarding it (#29)", async () => {
    h.search.value = `?id=${GROUP}&token=${TOKEN}&next=//evil.com`;
    signedOut();

    render(<JoinRoute />);

    await screen.findByText("joinPage.signingIn");
    const href = h.replace.mock.calls[0][0] as string;
    expect(href).not.toContain("evil.com");
    expect(href).toBe(`/login?next=${encodeURIComponent(`/join?id=${GROUP}&token=${TOKEN}`)}`);
  });

  it("offers a way back to the groups list from the incomplete state", async () => {
    h.search.value = "";
    signedIn();

    render(<JoinRoute />);

    const button = await screen.findByRole("button", { name: "joinPage.backToGroups" });
    button.click();
    expect(h.push).toHaveBeenCalledWith("/dashboard/groups");
  });
});

describe("/join page survives losing the token from the URL (#34)", () => {
  it("restores the invite this tab already took when the URL has an id but no token", async () => {
    // The reload case: the page stripped the token, the visitor reloaded, and the address bar now
    // carries only the group id. Before the store this was a dead end with no way back into the join.
    rememberInvite({ groupId: GROUP, token: TOKEN, problem: null });
    h.search.value = `?id=${GROUP}`;
    signedIn();

    render(<JoinRoute />);

    const modal = await screen.findByTestId("join-modal");
    expect(modal.getAttribute("data-group")).toBe(GROUP);
    expect(modal.getAttribute("data-token")).toBe(TOKEN);
    expect(screen.queryByText("joinPage.incompleteTitle")).toBeNull();
  });

  it("keeps the invite for this tab when it strips the token from the URL", async () => {
    h.search.value = `?id=${GROUP}&token=${TOKEN}`;
    signedIn();

    render(<JoinRoute />);

    await waitFor(() => expect(h.replace).toHaveBeenCalledWith(`/join?id=${GROUP}`));
    expect(recallInvite(GROUP)?.token).toBe(TOKEN);
  });

  it("does not borrow another group's stored invite", async () => {
    rememberInvite({ groupId: OTHER_GROUP, token: TOKEN, problem: null });
    h.search.value = `?id=${GROUP}`;
    signedIn();

    render(<JoinRoute />);

    expect(await screen.findByText("joinPage.incompleteTitle")).toBeTruthy();
    expect(screen.queryByTestId("join-modal")).toBeNull();
    expect(h.getSession).not.toHaveBeenCalled();
  });
});
