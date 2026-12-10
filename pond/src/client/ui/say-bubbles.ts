/**
 * Speech bubbles over the ducks.
 *
 * ══ SPEECH BUBBLES ARE DOM, NOT CANVAS ══
 * Everything else in the pond is drawn, and a bubble drawn into the
 * canvas would match perfectly — and be invisible to a screen reader,
 * unreadable in Chinese without a bitmap font covering it, and unable to
 * wrap. Sixty characters of somebody's own words is exactly the content
 * that has to be REAL text.
 *
 * So it is an element, dressed to belong: the pond's ink, its mono face,
 * its pixel corners. It is glued to its duck on the same frame the duck
 * moves (the pond screen calls `position` from the view's `onDraw`), which
 * is what keeps it from swimming behind.
 */

import type { PondDuck } from "../core/types.js";
import { el } from "./dom.js";

/**
 * The gap between a duck's head and the bubble over it, in CSS pixels.
 *
 * The LIFT itself is half a duck, which the view measures, because a duck
 * is twice as tall at cell 8 as at cell 4 — a fixed lift tuned at one
 * rung sits on the duck's head at the next one. Only the breathing room
 * is a constant.
 */
const SAY_GAP = 6;

export interface SayBubbles {
  /** The layer the bubbles live in. Goes over the canvas, under the chrome. */
  root: HTMLElement;
  /** Bring the bubbles into step with what the pond just said. */
  sync(list: PondDuck[]): void;
  /** Put every bubble over its duck. Call on every drawn frame. */
  position(): void;
}

/**
 * @param screenOf Where a duck is on screen right now, in CSS pixels, with
 *   `r` half its drawn height. Null when it is not in the pond.
 */
export function sayBubbles(
  screenOf: (id: string) => { x: number; y: number; r: number } | null,
): SayBubbles {
  const root = el("div", "p-says");
  root.setAttribute("aria-live", "polite");

  /** The bubbles currently on screen, by duck id. */
  const bubbles = new Map<string, HTMLElement>();

  /** Reused between frames so a bubble sync allocates nothing. */
  const placements: { node: HTMLElement; x: number; y: number; off: boolean }[] = [];

  /**
   * The band a bubble is allowed to float in.
   *
   * ══ A BUBBLE MUST NOT SIT ON A BUTTON ══
   * Reported from a real screenshot: a bubble over the count chip, and
   * another over the bar. Both are chrome — things you press — and text
   * lying across them makes the pond look broken and the button look
   * unpressable, even though it still works.
   *
   * Measured from the chrome itself rather than guessed, because all three
   * move: the HUD sits under the notch, the bar sits above the home
   * indicator, and both change with the safe-area insets on every phone.
   * A bubble whose duck is inside the band is simply not drawn — better a
   * missing bubble than one lying over the controls, and the duck is still
   * there to be tapped.
   */
  function safeBand(box: DOMRect): { top: number; bottom: number } {
    const clear = (sel: string, edge: "top" | "bottom"): number => {
      const e = document.querySelector(sel);
      if (!e) return edge === "top" ? 0 : box.height;
      const r = e.getBoundingClientRect();
      if (!r.height) return edge === "top" ? 0 : box.height;
      return edge === "top" ? r.bottom - box.top : r.top - box.top;
    };
    return { top: Math.max(0, clear(".p-hud", "top")), bottom: clear(".p-cta", "bottom") };
  }

  /**
   * Put every bubble over its duck.
   *
   * Runs on every drawn frame, so it does the least it can: no layout
   * reads, no allocation, and a transform rather than top/left so the
   * browser never reflows the page to move one.
   */
  function position(): void {
    if (!bubbles.size) return;
    /*
     * ══ READ EVERYTHING, THEN WRITE EVERYTHING ══
     * This runs on every drawn frame. Interleaved, each write invalidates
     * layout and the next read forces the browser to recompute it — a
     * thrash that costs more the more people are talking, which is exactly
     * backwards. Both the layer's box and each duck's position are read
     * first, into a list reused between frames, and only then is anything
     * touched.
     */
    const box = root.getBoundingClientRect();
    const band = safeBand(box);
    placements.length = 0;
    for (const [id, node] of bubbles) {
      const at = screenOf(id);
      /*
       * A duck outside the window has no bubble. The world WRAPS, so a duck
       * two screens away still projects to a real position — it is simply
       * one nobody can see, and a bubble hanging there is a sentence with
       * nothing saying it.
       */
      const x = at ? at.x - box.left : 0;
      const duckY = at ? at.y - box.top : 0;
      const y = duckY - (at?.r ?? 0) - SAY_GAP;
      const off = !at ||
        // Off the sides, or off the top and bottom of the window entirely.
        x < 0 || x > box.width || duckY < 0 || duckY > box.height ||
        // Or the bubble would land on the chrome.
        y - node.offsetHeight < band.top || duckY > band.bottom;
      placements.push({ node, x, y, off });
    }
    for (const p of placements) {
      p.node.hidden = p.off;
      if (p.off) continue;
      p.node.style.transform = `translate(-50%, -100%) translate(${p.x}px, ${p.y}px)`;
    }
  }

  /**
   * Bring the bubbles into step with what the pond just said.
   *
   * The server only sends a `say` while it is live, so a duck whose bubble
   * has expired simply stops mentioning it — there is no separate expiry
   * to run here, and nothing to get out of step with.
   */
  function sync(list: PondDuck[]): void {
    const live = new Set<string>();
    for (const d of list) {
      if (!d.say?.text) continue;
      live.add(d.id);
      let node = bubbles.get(d.id);
      if (!node) {
        node = el("p", "p-say");
        bubbles.set(d.id, node);
        root.append(node);
      }
      if (node.textContent !== d.say.text) node.textContent = d.say.text;
    }
    for (const [id, node] of bubbles) {
      if (live.has(id)) continue;
      node.remove();
      bubbles.delete(id);
    }
    position();
  }

  return { root, sync, position };
}
