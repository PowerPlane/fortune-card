/**
 * A duck in the water: where it is, and whether it is alight.
 *
 * The server sends a `PondDuck`, which is what a duck IS. `Placed` is that
 * plus everything the pond needs to draw it and move it. Nothing here needs
 * a canvas or a camera, which is the point of keeping it apart from the
 * view: every rule in this file can be tested in a few lines.
 */

import type { PondDuck } from "../core/types.js";
import { duckSpread, wrap, wrapDelta } from "./world.js";

/** How far apart ducks are kept, in sprite pixels. */
const SEPARATION = 30;

export interface Placed extends PondDuck {
  wx: number;
  wy: number;
  flip: boolean;
  /** The heading it is currently wandering along, in radians. */
  head?: number;
  /** Stable per-duck character: where on the ring it aims, and how hard it pulls. */
  r?: number;
  /** True while the whistle has pushed it out of the frame. */
  shoved?: boolean;
  /** True while it is still in the air — a shadow, not yet a duck. */
  falling?: boolean;
  /** A bump in flight: where it left, where it stops, and when it set off. */
  dartFromX?: number;
  dartFromY?: number;
  dartToX?: number;
  dartToY?: number;
  dartAt?: number;
  dartTarget?: string;
  /** Yours: the one duck on screen you are actually looking for. */
  mine?: boolean;
  /**
   * The caller is moving the camera itself, so landing must not.
   * See `land`.
   */
  selfDirected?: boolean;
  /**
   * Until when this duck is given a wider berth than everybody else,
   * because it has just arrived. See ARRIVED_ROOM.
   */
  roomUntil?: number;
  /** Left over from being bumped, or from bumping. Decays to nothing. */
  vx?: number;
  vy?: number;
  /**
   * When this duck's fire goes out on its own, as a LOCAL clock reading.
   *
   * Local, not the server's, on purpose: the server sends how long a fire
   * has LEFT, and the client turns that into a deadline of its own. A device
   * whose clock is a few minutes off would otherwise show every fire as
   * either already over or never-ending, and phone clocks are off all the time.
   */
  burnUntil?: number;
  /** Whether the steam has already gone up for this fire. */
  misted?: boolean;
  /**
   * Which of the server's fires this is, so a poll can tell "the one I just
   * put out" from "a new one". Undefined for the arrival burn, which the
   * server never hears about.
   */
  fireLitAt?: number;
  /** Derived from `fire` on arrival, then owned by the client. See mergeFire. */
  burning: boolean;
}

/**
 * Set a duck alight for a while.
 *
 * `ms` is how long the fire has LEFT, not when it started — so the same call
 * serves a duck arriving on fire (620ms) and one the server says has been
 * burning for 70 of its 90 seconds (20000ms).
 *
 * `litAt` names the fire where the server started it. The arrival burn has
 * no name, because the server never hears about it: 凶 catching light as it
 * lands is a beat in the animation, not a row in a table.
 */
export function ignite(duck: Placed, ms: number, litAt?: number, now = performance.now()): void {
  duck.burning = true;
  duck.misted = false;
  duck.burnUntil = now + ms;
  duck.fireLitAt = litAt;
}

/**
 * ══ THE SERVER LIGHTS FIRES; THE CLIENT PUTS THEM OUT ══
 *
 * The pond is polled every twenty seconds, so a poll's answer can be twenty
 * seconds stale — and the one thing a person definitely knows better than a
 * stale snapshot is the fire they just tapped. Taking the server's word on
 * every refresh re-lit a duck that had visibly been put out, for a whole
 * poll cycle, which reads as the tap not having worked.
 *
 * So the two halves are split by who is better informed:
 *
 *   IGNITION is the server's. It decides which 凶 catches light and when,
 *   and a fire it names with a `litAt` this browser has not seen is new.
 *
 *   EXTINCTION is the client's. Once this browser has watched a fire go out
 *   — by hand or by burning down — no snapshot re-lights it. The server
 *   agrees on the next poll and never argues in the meantime.
 *
 * The remaining case is a fire the server has never heard of: the 620ms burn
 * a 凶 arrives with. `fire: null` must not stamp that out, so a local burn
 * with time still on it survives a poll that says nothing is alight.
 *
 * A free function rather than a method because it is pure bookkeeping over
 * one duck — no canvas, no camera — and that is the difference between a
 * rule that can be tested in four lines and one that needs a whole view.
 */
export function mergeFire(duck: Placed, fire: PondDuck["fire"], now: number): void {
  if (fire) {
    // A fire this browser has not seen. Light it with the time the server
    // says is left, not a fresh full burn.
    if (duck.fireLitAt !== fire.litAt) ignite(duck, fire.burnsFor * 1000, fire.litAt, now);
    return;
  }
  if (duck.burning && duck.burnUntil !== undefined && now < duck.burnUntil) return;
  duck.burning = false;
  duck.burnUntil = undefined;
  duck.fireLitAt = undefined;
}

/**
 * A stable pseudo-random number from a duck's id.
 *
 * Every duck sits where its id says, so the pond is the same place each
 * time it is opened. Reshuffling on every load would make it a feed.
 */
export function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/**
 * Scatter the ducks, then push them apart.
 *
 * Best-candidate sampling would be better still, but separation on a
 * uniform grid is O(n) and enough at pond scale: what matters is that ducks
 * never overlap, because two ducks in the same water read as one duck with
 * a rendering bug.
 */
export function placeDucks(ducks: PondDuck[], side: number): Placed[] {
  // Ducks occupy the population area, centred in the world — NOT the whole
  // world, which has a floor of 2.4 frames so there is somewhere to drag to.
  // Scattering across all of it put three ducks in a 1036-pixel world seen
  // through a 432-pixel window: an empty screen, and no way to know which
  // way to look.
  const spread = Math.min(duckSpread(ducks.length), side);
  const origin = (side - spread) / 2;

  const placed: Placed[] = ducks.map((d) => {
    const a = hashId(d.id);
    const b = hashId(d.id + "y");
    return {
      ...d,
      /*
       * A duck arrives already alight if the server says so. `mergeFire`
       * owns it from here; this is only the first reading.
       *
       * `Boolean(d.fire)`, never `d.fire !== null` — a MISSING field is not
       * a fire. Written the other way, one stale cached response set every
       * duck in the pond alight at once, because `undefined !== null`. The
       * default for "I do not know" has to be the calm one.
       */
      burning: Boolean(d.fire),
      burnUntil: d.fire ? performance.now() + d.fire.burnsFor * 1000 : undefined,
      fireLitAt: d.fire?.litAt,
      wx: origin + a * spread,
      wy: origin + b * spread,
      flip: hashId(d.id + "f") > 0.5,
    };
  });

  // A few relaxation passes. More than this and it stops being worth it.
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]!;
        const b = placed[j]!;
        // Separation has to respect the wrap, or ducks pile up along a seam
        // that does not exist.
        const dx = wrapDelta(a.wx, b.wx, side);
        const dy = wrapDelta(a.wy, b.wy, side);

        const dist = Math.hypot(dx, dy);
        if (dist >= SEPARATION || dist === 0) continue;

        const push = (SEPARATION - dist) / 2;
        const ux = dx / dist;
        const uy = dy / dist;
        a.wx = wrap(a.wx - ux * push, side);
        a.wy = wrap(a.wy - uy * push, side);
        b.wx = wrap(b.wx + ux * push, side);
        b.wy = wrap(b.wy + uy * push, side);
      }
    }
  }

  return placed;
}
