/**
 * The water buffer, and the one rule about it that cannot be checked by
 * running anything.
 *
 * ══ WHY THIS IS A SOURCE TEST ══
 * The defect it guards is an ORDER of two statements inside the water
 * layer of `draw()`, and drawing needs a real 2D context — jsdom has none, and adding a native
 * canvas to the test dependencies to assert a line order would be a large
 * price for a small check. `deploy-shape.test.ts` already establishes the
 * idiom here: when the thing that can be wrong is the shape of the source,
 * read the source.
 *
 * ══ WHAT WENT WRONG ══
 * `drawWater` painted the buffer, and `fitWater` — which REPLACES the
 * buffer when the zoom crosses a render-cell boundary — ran after it. The
 * replacement is allocated, not painted, so it is fully transparent, and
 * the water blit is the only thing that clears the canvas. One frame per
 * zoom step drew nothing at all, leaving the previous frame on screen
 * while the element's CSS scale had already moved: the pond, resampled to
 * the wrong size, for 16 ms. That is the flicker people saw on pinch.
 *
 * An instrumented build counted exactly one unpainted blit per zoom step
 * and zero while idle, which is how it was finally pinned down after two
 * wrong theories — both of which measured the camera model, where nothing
 * was ever wrong.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(
  join(__dirname, "..", "src", "client", "engine", "pond-view.ts"),
  "utf8",
);

/** The body of a method, from its signature to the closing brace. */
function methodBody(name: string): string {
  const start = source.indexOf(`private ${name}(`);
  expect(start, `${name} should exist`).toBeGreaterThan(-1);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(open, i);
  }
  throw new Error(`${name} never closes`);
}

describe("the water buffer is sized before it is painted", () => {
  it("fits the buffer to the zoom before drawing into it", () => {
    const body = methodBody("paintWater");
    const fit = body.indexOf("this.fitWater(");
    const paint = body.indexOf("drawWater(");
    expect(fit, "the water layer should fit the water buffer").toBeGreaterThan(-1);
    expect(paint, "the water layer should paint the water buffer").toBeGreaterThan(-1);
    expect(
      fit,
      "fitWater must run BEFORE drawWater — swapping them blits a buffer " +
        "that was never painted, and the water blit is what clears the canvas",
    ).toBeLessThan(paint);
  });

  it("blits after painting, never before", () => {
    const body = methodBody("paintWater");
    expect(body.indexOf("drawWater(")).toBeLessThan(body.indexOf("blitWater("));
  });

  it("paints anything it allocates, so no caller can hand over a blank one", () => {
    /*
     * `resize` also calls `fitWater`, nowhere near a draw. Ordering inside
     * the water layer is not enough on its own — the buffer has to leave `fitWater`
     * with pixels in it whoever asked.
     */
    const body = methodBody("fitWater");
    expect(body).toContain("createWaterBuffer(");
    const made = body.indexOf("createWaterBuffer(");
    const painted = body.indexOf("drawWater(");
    expect(painted, "fitWater must paint the buffer it allocates").toBeGreaterThan(-1);
    expect(painted).toBeGreaterThan(made);
  });

  it("has no clearRect, which is why all of the above matters", () => {
    /*
     * If somebody adds one, this test is the note explaining that the
     * comments above are now describing a rule that no longer bites — and
     * that the cheapest fix for a future frame-clearing bug is a
     * clearRect, not another ordering rule.
     */
    // A CALL, not the word — the comments above discuss it by name, and a
    // test that its own explanation can fail is worse than no test.
    expect(source).not.toMatch(/\.clearRect\s*\(/);
  });
});

describe("a frame is painted in layers, bottom first", () => {
  /** The layer names, in the order the list in the source gives them. */
  function layerNames(): string[] {
    const start = source.indexOf("private readonly layers");
    expect(start, "PondView should keep its layers in a list").toBeGreaterThan(-1);
    const list = source.slice(start, source.indexOf("];", start));
    return [...list.matchAll(/name: "([a-z]+)"/g)].map((m) => m[1]!);
  }

  it("paints water, then shadows, then ducks, then effects", () => {
    expect(layerNames()).toEqual(["water", "shadows", "ducks", "effects"]);
  });

  it("wires each name to its own painter", () => {
    // A name is only a label. The water entry has to CALL the water
    // painter, or the list reads correctly and paints something else.
    const start = source.indexOf("private readonly layers");
    const list = source.slice(start, source.indexOf("];", start));
    const wired = [...list.matchAll(/name: "([a-z]+)", paint: \(p\) => this\.(\w+)\(p\)/g)].map(
      (m) => [m[1], m[2]],
    );
    expect(wired).toEqual([
      ["water", "paintWater"],
      ["shadows", "paintShadows"],
      ["ducks", "paintDucks"],
      ["effects", "paintEffects"],
    ]);
  });

  it("draws by walking that list in order", () => {
    expect(methodBody("draw")).toMatch(/for \(const layer of this\.layers\) layer\.paint\(paint\);/);
  });

  it("puts the water first, because its blit is the only thing that clears the canvas", () => {
    expect(layerNames()[0]).toBe("water");
  });

  it("draws by walking that list, so adding a layer is adding a line", () => {
    const body = methodBody("draw");
    expect(body).toContain("for (const layer of this.layers)");
    // And nothing paints behind the list's back.
    expect(body).not.toMatch(/drawWater\(|drawDuck\(|fillRect\(/);
  });
});
