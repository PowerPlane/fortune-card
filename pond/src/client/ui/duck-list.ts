/**
 * The pond as a list.
 *
 * ══ THE POND, FOR SOMEBODY WHO CANNOT SEE IT ══
 * Everything in the pond is painted into one canvas. To a screen reader
 * that is a single empty graphic, and to a keyboard it is nothing at
 * all: the ducks, their names, their fortunes, the fires and every card
 * behind them were unreachable without a pointer and working eyes. The
 * count in the corner said "14 ducks" and there was no way to meet one.
 *
 * So the ducks also exist as a list — one button each, off-screen but
 * focusable, saying whose duck it is and what fortune it drew. Pressing
 * one does exactly what tapping the duck does: the camera goes to it and
 * its card opens. Nothing is a special accessible copy of the product;
 * it is the same two calls the tap makes, handed in as `onOpen`.
 *
 * The prototype had this from the start and it was the piece most worth
 * carrying over, because it is the only one nobody would notice missing.
 */

import type { PondDuck } from "../core/types.js";
import { button, el } from "./dom.js";
import { fortuneTitle, t } from "./strings.js";

export interface DuckList {
  root: HTMLElement;
  /** Bring the list into step with the pond. Cheap when nothing changed. */
  sync(ducks: PondDuck[]): void;
}

export function duckList(opts: {
  /** Somebody pressed a duck's button: go to it and open its card. */
  onOpen(duckId: string): void;
  /** Where focus goes if the list empties under it. The pond's own landmark. */
  fallback: HTMLElement;
}): DuckList {
  const root = el("ul", "p-sr");
  root.setAttribute("aria-label", t("pond.13"));
  /*
   * `role="list"` on a list, which looks redundant and is not: Safari
   * drops list semantics from any `ul` whose `list-style` is `none`, and
   * this one's is. Without it VoiceOver announces thirteen loose buttons
   * instead of "list, 13 items" — losing the one piece of information
   * that tells somebody how much pond there is.
   */
  root.setAttribute("role", "list");

  /**
   * What the list currently says, so it is only rebuilt when it is wrong.
   *
   * A poll lands every twenty seconds. Rebuilding blindly would replace
   * the button under somebody's finger four times a minute — and a
   * focused element that is removed drops focus to the document body,
   * which on this page means being thrown out of the pond and back to the
   * start of the tab order, silently, while reading.
   */
  let signatureNow = "";

  const sync = (ducks: PondDuck[]): void => {
    const signature = ducks.map((d) => `${d.id}:${d.name}:${d.fire ? 1 : 0}`).join("|");
    if (signature === signatureNow) return;
    signatureNow = signature;

    /*
     * Whose button had focus, and WHERE it was.
     *
     * The id alone is not enough. A duck can be taken out between polls,
     * and then there is no button to hand focus back to — so focus drops
     * to the document body, which means being thrown silently to the very
     * start of the tab order while reading. The position is the fallback:
     * if that particular duck is gone, focus lands where it was standing,
     * which is the same thing a list does when you delete a row.
     */
    const focused = document.activeElement;
    const wasIn = focused instanceof HTMLElement && root.contains(focused);
    const keep = wasIn ? (focused as HTMLElement).dataset.duck : null;
    const keepAt = wasIn
      ? [...root.querySelectorAll(".p-sr-btn")].indexOf(focused as HTMLElement)
      : -1;

    root.replaceChildren();
    for (const duck of ducks) {
      const who = duck.name || t("live.sr.anon");
      // Boolean(), not a truthiness test on a field that is `undefined`
      // as often as `null` — that exact slip once set thirteen ducks on
      // fire at once.
      const label = Boolean(duck.fire)
        ? t("live.sr.burning", { name: who })
        : t("live.sr.duck", { name: who, fortune: fortuneTitle(duck.fortune) });
      const item = el("li", "");
      const open = button("p-sr-btn", label, () => opts.onOpen(duck.id));
      open.dataset.duck = duck.id;
      item.append(open);
      root.append(item);
    }
    if (keep) {
      const again = root.querySelector<HTMLElement>(`[data-duck="${CSS.escape(keep)}"]`);
      if (again) {
        again.focus();
      } else {
        // That duck has gone. Stay where it stood — clamped, since the
        // list is usually shorter now — and fall back to the pond's own
        // landmark if it emptied entirely.
        const left = [...root.querySelectorAll<HTMLElement>(".p-sr-btn")];
        const at = left[Math.min(Math.max(keepAt, 0), left.length - 1)];
        (at ?? opts.fallback).focus();
      }
    }
  };

  return { root, sync };
}
