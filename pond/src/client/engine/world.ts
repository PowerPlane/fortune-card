/**
 * The shape of the pond's world.
 *
 * ══ TODAY: A SQUARE THAT WRAPS ══
 * The pond has no edges. Swim off one side and you arrive on the other, so
 * nothing is ever clamped and nobody is ever stuck in a corner. That is
 * rule 2 in camera.ts, and docs/pond/POND-CAMERA.md is why.
 *
 * ══ WHY THIS IS ITS OWN FILE ══
 * "Where is this" and "how far is that" are questions about the world, not
 * about the camera looking at it. They lived in camera.ts and were asked in
 * fifty places across the camera and the view, always through the two
 * functions at the bottom of this file. So the shape of the world is
 * already one decision, and it is written down here once.
 *
 * A pond with land around it is a different shape: it has an edge, `wrap`
 * would hold a coordinate inside it instead of carrying it round, and
 * `wrapDelta` would be a plain difference. That is a second set of these
 * four functions chosen per pond, not a change to the camera's rules, and
 * it is not built. Nothing here should grow a branch for it until it is.
 */

/**
 * How big the world is, in sprite pixels.
 *
 * More cards means a bigger pond, never a more crowded one. The 2.4× floor
 * exists so there is somewhere to drag to even when the pond is nearly
 * empty — without it the world equalled the frame at default zoom and
 * panning did nothing, which reads as broken rather than as "you have seen
 * it all".
 */
export function worldSide(frameSpritePx: number, ducks: number): number {
  return Math.max(frameSpritePx * 2.4, duckSpread(ducks));
}

/**
 * How far the POPULATION spreads, which is not the same as how far you can
 * pan.
 *
 * `worldSide` has a 2.4x floor so there is somewhere to drag to even when
 * the pond is nearly empty. Scattering ducks across all of that is a
 * different thing, and doing it put three ducks in a 1036-pixel world with
 * a 432-pixel window — an empty screen and no way to know which way to
 * look.
 *
 * So ducks occupy this much, centred, and the extra world is water around
 * them. More cards means a bigger pond, never a more crowded one; an empty
 * pond means a small crowd in a large lake, not three specks in a desert.
 */
export function duckSpread(ducks: number): number {
  return Math.ceil(Math.sqrt(Math.max(ducks, 1)) * 34);
}

/**
 * The shortest signed distance from `a` to `b` on a wrapping axis.
 *
 * This is what "the world wraps" actually means in arithmetic: a duck one
 * pixel off the left edge is one pixel away, not a world away. Every
 * distance the camera and the view measure goes through here.
 */
export function wrapDelta(a: number, b: number, side: number): number {
  let d = (b - a) % side;
  if (d > side / 2) d -= side;
  if (d < -side / 2) d += side;
  return d;
}

/**
 * Bring a coordinate back into [0, side). Never clamps: see rule 2 in
 * camera.ts.
 */
export function wrap(v: number, side: number): number {
  return ((v % side) + side) % side;
}
