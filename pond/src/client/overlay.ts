/**
 * Cards and sheets, as dialogs.
 *
 * SCREENS.md has always said it: "The panel is a real dialog, Escape closes
 * it, and focus returns to the duck you came from." None of that was built.
 * A duck's card was a div: a keyboard could open it from the list and then
 * had no way to close it, Tab walked straight out of it into the pond
 * behind, and closing it dropped focus on the document body, which is the
 * very start of the page.
 *
 * One stack, one key listener. Whatever opened last is what Escape closes.
 *
 * ══ FOCUS GOES TO THE PANEL, NOT TO ITS FIRST CONTROL ══
 * On a phone, focusing a text field opens the keyboard, and focusing a
 * button draws a ring on something nobody touched. The panel itself takes
 * focus (tabindex -1): a screen reader announces the dialog by its label,
 * and the first Tab lands on the first control.
 */

interface Open {
  node: HTMLElement;
  close: () => void;
}

const stack: Open[] = [];
let listening = false;

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), ' +
  'select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The top dialog that is still on the page. Removed ones are dropped. */
function top(): Open | null {
  while (stack.length && !stack[stack.length - 1]!.node.isConnected) stack.pop();
  return stack[stack.length - 1] ?? null;
}

function onKey(e: KeyboardEvent): void {
  // A key pressed while an input method is composing belongs to the input
  // method. Escape there dismisses the candidate window; taking it as
  // "close" threw away the sentence somebody was halfway through typing in
  // Chinese. Safari says 229 and nothing else.
  if (e.isComposing || e.keyCode === 229) return;

  const open = top();
  if (!open) return;

  if (e.key === "Escape") {
    e.preventDefault();
    open.close();
    return;
  }

  if (e.key !== "Tab") return;
  const stops = [...open.node.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (stops.length === 0) {
    e.preventDefault();
    return;
  }
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  const at = document.activeElement;
  const inside = at instanceof Node && open.node.contains(at) && at !== open.node;

  if (e.shiftKey && (!inside || at === first)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (!inside || at === last)) {
    e.preventDefault();
    first.focus();
  }
}

export interface Dialog {
  /** Close it: by its own button, by the scrim, or by Escape. Runs once. */
  close(): void;
}

/**
 * Treat `node`, already on the page, as a dialog.
 *
 * `onClose` removes it. It is called exactly once however the dialog is
 * closed, and after it focus goes back to whatever had it before.
 */
export function openDialog(
  node: HTMLElement,
  opts: { label: string; onClose: () => void },
): Dialog {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  node.setAttribute("role", "dialog");
  node.setAttribute("aria-modal", "true");
  node.setAttribute("aria-label", opts.label);
  if (!node.hasAttribute("tabindex")) node.tabIndex = -1;

  let closed = false;
  const entry: Open = {
    node,
    close: () => {
      if (closed) return;
      closed = true;
      const at = stack.indexOf(entry);
      if (at >= 0) stack.splice(at, 1);
      opts.onClose();
      // Back to the duck you came from. If that has gone too (a poll
      // rebuilt the list), leave focus wherever the page put it.
      if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    },
  };
  stack.push(entry);

  if (!listening) {
    listening = true;
    document.addEventListener("keydown", onKey);
  }

  node.focus({ preventScroll: true });
  return { close: entry.close };
}
