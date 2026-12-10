/**
 * The arrival: a duck coming down into the pond, and the camera meeting it.
 *
 * Two screens play one. The fortune reveal drops a preview duck before
 * anything has been made, and a release drops the real one. Both frame the
 * landing in the water a sheet leaves clear, so the timing and the framing
 * live here, once.
 */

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
