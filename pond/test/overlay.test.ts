/**
 * Cards and sheets as dialogs: Escape closes the top one, focus goes in and
 * comes back. SCREENS.md has promised this since the first draft.
 *
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDialog } from "../src/client/ui/overlay.js";

function key(name: string, shift = false): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { key: name, shiftKey: shift, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(e);
  return e;
}

function panel(...labels: string[]): HTMLElement {
  const node = document.createElement("div");
  for (const label of labels) {
    const b = document.createElement("button");
    b.textContent = label;
    node.append(b);
  }
  document.body.append(node);
  return node;
}

beforeEach(() => {
  // Close anything a previous test left open, then start from a bare page.
  for (let i = 0; i < 5; i++) key("Escape");
  document.body.replaceChildren();
});

describe("a dialog", () => {
  it("is announced as one, and takes focus", () => {
    const node = panel("Bump");
    openDialog(node, { label: "Mika's duck", onClose: () => node.remove() });
    expect(node.getAttribute("role")).toBe("dialog");
    expect(node.getAttribute("aria-modal")).toBe("true");
    expect(node.getAttribute("aria-label")).toBe("Mika's duck");
    expect(document.activeElement).toBe(node);
  });

  it("closes on Escape and hands focus back to what opened it", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();

    const node = panel("Bump");
    const onClose = vi.fn(() => node.remove());
    openDialog(node, { label: "duck", onClose });

    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(node.isConnected).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  /*
   * Typing Chinese: Escape dismisses the candidate window, and that same
   * keypress used to close the say sheet and take the sentence with it.
   */
  it("leaves Escape to the input method while a word is being composed", () => {
    const node = panel("Say");
    const onClose = vi.fn(() => node.remove());
    openDialog(node, { label: "say", onClose });

    const composing = new KeyboardEvent("keydown", {
      key: "Escape", isComposing: true, bubbles: true, cancelable: true,
    });
    node.dispatchEvent(composing);
    expect(onClose).not.toHaveBeenCalled();
    expect(composing.defaultPrevented).toBe(false);

    // Safari reports the composing key as 229 and says nothing else.
    const legacy = new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true });
    node.dispatchEvent(legacy);
    expect(onClose).not.toHaveBeenCalled();

    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes only the top one", () => {
    const under = panel("under");
    const over = panel("over");
    const closeUnder = vi.fn(() => under.remove());
    const closeOver = vi.fn(() => over.remove());
    openDialog(under, { label: "under", onClose: closeUnder });
    openDialog(over, { label: "over", onClose: closeOver });

    key("Escape");
    expect(closeOver).toHaveBeenCalledTimes(1);
    expect(closeUnder).not.toHaveBeenCalled();
    key("Escape");
    expect(closeUnder).toHaveBeenCalledTimes(1);
  });

  it("closing by hand runs onClose exactly once", () => {
    const node = panel("x");
    const onClose = vi.fn(() => node.remove());
    const dialog = openDialog(node, { label: "duck", onClose });
    dialog.close();
    dialog.close();
    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("forgets a dialog that was removed behind its back", () => {
    const gone = panel("gone");
    const onGone = vi.fn();
    openDialog(gone, { label: "gone", onClose: onGone });
    gone.remove();

    const node = panel("here");
    const onClose = vi.fn(() => node.remove());
    openDialog(node, { label: "here", onClose });
    key("Escape");
    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onGone).not.toHaveBeenCalled();
  });

  it("keeps Tab inside, in both directions", () => {
    const node = panel("first", "middle", "last");
    const [first, , last] = [...node.querySelectorAll("button")] as HTMLButtonElement[];
    openDialog(node, { label: "duck", onClose: () => node.remove() });

    last!.focus();
    expect(key("Tab").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    expect(key("Tab", true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    // From the panel itself, Shift+Tab goes to the end rather than out.
    node.focus();
    key("Tab", true);
    expect(document.activeElement).toBe(last);
  });

  it("leaves Escape alone when nothing is open", () => {
    expect(key("Escape").defaultPrevented).toBe(false);
  });
});
