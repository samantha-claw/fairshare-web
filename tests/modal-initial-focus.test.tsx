// @vitest-environment jsdom
// #439 — the shared Modal opened without moving focus into the dialog. FocusTrap runs with
// `initialFocus: false` so a child's own autoFocus is not overridden, but nothing else took focus
// either, so the dialog opened with focus still on the trigger behind the overlay and a screen
// reader was given no announcement. These cases pin what the primitive owes every caller: focus
// lands inside on open, a child's autoFocus still wins, Escape still closes, and focus still
// returns to the trigger on close.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Modal } from "@/components/ui/modal";

afterEach(cleanup);

function Harness({ withAutofocus = false }: { withAutofocus?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Test dialog">
        {withAutofocus ? (
          <input aria-label="Amount" autoFocus />
        ) : (
          <button type="button">Inside control</button>
        )}
      </Modal>
    </div>
  );
}

/** Opens the dialog the way a pointer or keyboard would: focus the trigger, then activate it. */
function openDialog() {
  const trigger = screen.getByRole("button", { name: "Open dialog" });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

describe("Modal initial focus (#439)", () => {
  it("moves focus into the dialog when it opens", () => {
    render(<Harness />);
    openDialog();

    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("does not steal focus from a child that autofocuses itself", () => {
    render(<Harness withAutofocus />);
    openDialog();

    const amount = screen.getByLabelText("Amount");
    expect(document.activeElement).toBe(amount);
  });

  it("still closes on Escape", () => {
    render(<Harness />);
    openDialog();
    expect(screen.getByRole("dialog", { name: "Test dialog" })).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("still returns focus to the trigger when it closes", () => {
    render(<Harness />);
    const trigger = openDialog();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.activeElement).toBe(trigger);
  });
  it("keeps focus inside the dialog once it is open", () => {
    render(<Harness />);
    openDialog();

    const outside = screen.getByRole("button", { name: "Open dialog" });
    outside.focus();

    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});
