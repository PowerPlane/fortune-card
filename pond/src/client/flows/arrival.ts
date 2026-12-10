/**
 * The arrival: a duck coming down into the pond, and the camera meeting it.
 *
 * Two screens play one. The fortune reveal drops a preview duck before
 * anything has been made, and a release drops the real one. Both frame the
 * landing in the water a sheet leaves clear, so the timing and the framing
 * live here, once.
 */

import { GRID } from "../core/codec.js";
import { HOME_CELL } from "../engine/camera.js";
import type { PondView } from "../engine/pond-view.js";
import { TAG } from "../engine/render.js";
import { prefersReducedMotion } from "../engine/viewport.js";

/** What an arrival asks of the pond. Named so a test can stand in for it. */
export type ArrivalView = Pick<
  PondView,
  "camera" | "frameAt" | "addLocal" | "arrive" | "focusClear" | "removeLocal" | "stageHeight" | "pxPerCss"
>;

/**
 * How hard the pond tries to find your duck before giving up on showing it
 * arrive. Three goes over about a second — long enough to cover a slow
 * write, short enough that nobody is left staring at water.
 */
export const ARRIVAL_TRIES = 3;
export const ARRIVAL_RETRY_MS = 400;

/*
 * The arrival's own clock. All of these are the prototype's, and they are
 * an order rather than a set of independent knobs: the duck lands, its
 * effect reads, the camera closes in, the sheet arrives. Shortening any one
 * of them puts the next beat on top of the one before it.
 */
/** A little above centre, so the sheet never covers where it lands. */
export const ARRIVAL_DROP_Y = 0.34;
/** How long the fortune's effect gets before the camera moves. */
export const ARRIVAL_CLOSE_WAIT_MS = 700;
/** 大吉 is the loudest arrival; cutting it short throws the moment away. */
export const ARRIVAL_CLOSE_GREAT_MS = 850;
/**
 * Close enough to look at rather than to locate — as a PROPORTION.
 *
 * The prototype closes to a fixed cell 8, which is right on the phone it
 * was drawn for. On a short screen it is not: the sheet takes 275px
 * whatever the screen is, so a 568-tall phone has 293px of water left, and
 * a duck-plus-tag at cell 8 is 120 of it. That is not "closed in on the
 * duck", it is the duck wearing the screen.
 *
 * So the rung is chosen from the water actually available. 8 stays the
 * ceiling — it is as close as the pond ever goes — and 6 the floor, so it
 * is always nearer than the framing you arrived from.
 */
export const ARRIVAL_CLOSE_CELL = 8;
export const ARRIVAL_MIN_CELL = 6;
/** How much of the visible water the duck and its tag may take. */
export const ARRIVAL_BLOCK_SHARE = 0.4;
/** Where the duck sits once the camera arrives, down the visible frame. */
export const ARRIVAL_DUCK_Y = 0.3;
export const ARRIVAL_CLOSE_MS = 900;
/** When the sheet rises. After the landing AND after the effect reads. */
export const ARRIVAL_SHEET_MS = 1100;
export const ARRIVAL_SHEET_GREAT_MS = 1500;
/** With motion reduced there is no effect to wait for, only the fact. */
export const ARRIVAL_SHEET_REDUCED_MS = 340;

/**
 * ══ THE ARRIVAL IS THE MOMENT THE WHOLE THING EXISTS FOR ══
 *
 * The prototype's sequence, and every beat of it is deliberate:
 *
 *   1. START WIDE. The fall and the fortune's effect need room — a 大吉
 *      firework cropped to a close-up is not a firework.
 *   2. DROP IT WHERE IT SHOULD APPEAR: a little above centre of the
 *      VISIBLE frame, so the sheet that rises later never covers it.
 *      Expressed as a fraction of what can be seen, because the world is
 *      far bigger than the window.
 *   3. Once the effect has READ — 850ms for 大吉, which is the loudest,
 *      700 for the rest — close in on the duck. This is the moment the
 *      card exists for, and a duck you have to look for is not a moment.
 *   4. The sheet waits for all of that. Showing it immediately would put
 *      chrome on top of the one thing this whole flow is for.
 *
 * What this replaced was a sheet containing a PICTURE of a duck, shown
 * instantly. Everything above was already built and none of it ran.
 */
export function playArrival(
  view: ArrivalView,
  fortune: number,
  tint: number,
  sheet: HTMLElement,
  onSheet: () => void,
): () => void {
  const id = "arrival-preview";
  // Wide, and at the pond's own framing rather than wherever the camera
  // was left. There is nothing to look at yet but the water it will hit.
  view.camera.snap({ cell: HOME_CELL });
  const at = view.frameAt(0.5, ARRIVAL_DROP_Y);
  const duck = view.addLocal({
    id, slug: id, fortune, tint, stickers: [], paint: "", name: "", message: "",
    created: Date.now(), bumps: 0, rescues: 0, fire: null, say: null, keeper: null,
    mine: true,
    // This screen closes in on it itself, on its own schedule.
    selfDirected: true,
  }, at);
  view.arrive(duck);

  const timers = [
    /*
     * Close in, once the effect has said its piece — and centre it in the
     * water the sheet is ABOUT to leave, not in the whole screen. The
     * sheet is laid out already precisely so it can be measured here.
     */
    window.setTimeout(
      () => {
        const covered = sheet.getBoundingClientRect().height;
        view.focusClear(id, closeCell(view, covered), covered, ARRIVAL_CLOSE_MS);
      },
      fortune === 0 ? ARRIVAL_CLOSE_GREAT_MS : ARRIVAL_CLOSE_WAIT_MS,
    ),
    // And only then the sheet.
    window.setTimeout(
      onSheet,
      prefersReducedMotion() ? ARRIVAL_SHEET_REDUCED_MS
        : fortune === 0 ? ARRIVAL_SHEET_GREAT_MS : ARRIVAL_SHEET_MS,
    ),
  ];

  return () => {
    timers.forEach(clearTimeout);
    view.removeLocal(id);
  };
}

/**
 * The closest rung that still leaves the duck room to be looked at.
 *
 * The block is the duck plus the tag above it — 30 sprite cells, not 24 —
 * because the tag is what a person is reading as much as the duck.
 */
export function closeCell(
  view: Pick<PondView, "stageHeight" | "pxPerCss">,
  coveredCss: number,
): number {
  const water = Math.max(0, view.stageHeight() - coveredCss);
  const BLOCK_CELLS = GRID + -TAG.Y;
  /*
   * ══ DEVICE PIXELS ARE NOT CSS PIXELS ══
   * `cell` is DEVICE pixels per sprite pixel, so `BLOCK_CELLS * cell` is
   * a device-pixel height — and it was being compared against `water`,
   * which `stageHeight` returns in CSS pixels. On any retina screen that
   * made the block read twice its real size, so every rung failed the
   * test and this fell through to the minimum almost always.
   *
   * Two things followed. The fortune arrival never closed in as far as
   * it was written to. And the landing after a release was framed at
   * whatever the pond was already at — which is HOME_CELL — so the
   * pull-back on Done had nothing to pull back FROM and read as broken.
   * Reported as exactly that: "the zoom out only after click done is not
   * working."
   *
   * `dpr()` is clamped to 2, so the conversion is the view's own, not
   * `window.devicePixelRatio`.
   */
  const blockCss = (BLOCK_CELLS * 1) / view.pxPerCss();
  for (const cell of [ARRIVAL_CLOSE_CELL, 6, 4, 3, 2]) {
    if (cell < ARRIVAL_MIN_CELL) break;
    if (blockCss * cell <= water * ARRIVAL_BLOCK_SHARE) return cell;
  }
  return ARRIVAL_MIN_CELL;
}
