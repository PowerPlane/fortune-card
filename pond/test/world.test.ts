/**
 * The shape of the pond's world.
 *
 * Today it is a square that wraps: swim off one edge and you come back on
 * the other. Everything that asks "where is this" or "how far is that" asks
 * through these four functions, which is what will let a pond with a shore
 * be a second shape rather than a rewrite of the camera.
 */

import { describe, expect, it } from "vitest";
import { duckSpread, worldSide, wrap, wrapDelta } from "../src/client/engine/world.js";

describe("a coordinate on a wrapping world", () => {
  it("always comes back inside the world, from either side", () => {
    expect(wrap(370, 360)).toBe(10);
    expect(wrap(-10, 360)).toBe(350);
    expect(wrap(360, 360)).toBe(0);
    expect(wrap(-720, 360)).toBe(0);
  });

  it("is left alone when it is already inside", () => {
    expect(wrap(0, 360)).toBe(0);
    expect(wrap(359.5, 360)).toBe(359.5);
  });
});

describe("a distance on a wrapping world", () => {
  it("is measured the short way round", () => {
    expect(wrapDelta(5, 355, 360)).toBe(-10);
    expect(wrapDelta(355, 5, 360)).toBe(10);
  });

  it("is the plain difference when nothing crosses the seam", () => {
    expect(wrapDelta(100, 130, 360)).toBe(30);
    expect(wrapDelta(130, 100, 360)).toBe(-30);
  });

  it("is never more than half a world", () => {
    for (let a = 0; a < 360; a += 37) {
      for (let b = 0; b < 360; b += 41) {
        expect(Math.abs(wrapDelta(a, b, 360))).toBeLessThanOrEqual(180);
      }
    }
  });
});

describe("how big the world is", () => {
  it("is never smaller than 2.4 frames, so there is always somewhere to drag to", () => {
    expect(worldSide(400, 0)).toBe(960);
    expect(worldSide(400, 3)).toBe(960);
  });

  it("grows with the crowd once the crowd outgrows that floor", () => {
    expect(worldSide(100, 400)).toBe(duckSpread(400));
    expect(duckSpread(400)).toBeGreaterThan(duckSpread(100));
  });

  it("spreads ducks by the square root of how many there are", () => {
    expect(duckSpread(0)).toBe(34);
    expect(duckSpread(1)).toBe(34);
    expect(duckSpread(100)).toBe(340);
  });
});
