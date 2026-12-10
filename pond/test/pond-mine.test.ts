/**
 * Which duck wears the YOU tag.
 *
 * @vitest-environment jsdom
 */

import { describe, expect, it } from "vitest";
import { PondView } from "../src/client/pond-view.js";
import type { PondDuck } from "../src/client/types.js";

function duck(id: string, extra: Partial<PondDuck> = {}): PondDuck {
  return {
    id, slug: `slug-${id}`, fortune: 1, tint: 0, stickers: [], paint: "",
    name: id, message: "", created: 1, bumps: 0, rescues: 0, fire: null, say: null, keeper: null,
    ...extra,
  } as PondDuck;
}

function view(): PondView {
  const canvas = document.createElement("canvas");
  // jsdom has no canvas. Nothing here draws; it only needs to construct.
  canvas.getContext = (() => ({ imageSmoothingEnabled: false })) as never;
  return new PondView({ canvas } as never);
}

describe("your duck, across a refresh", () => {
  it("is marked when the pond learns which one it is AFTER the first load", () => {
    const v = view();
    v.setDucks([duck("a"), duck("b")]);
    expect(v.find("b")?.mine).toBeFalsy();

    // The key resolves later; the next list says so.
    v.setDucks([duck("a"), duck("b", { mine: true })]);
    expect(v.find("b")?.mine).toBe(true);
    expect(v.find("a")?.mine).toBeFalsy();
  });

  it("stays marked on the refreshes that follow", () => {
    const v = view();
    v.setDucks([duck("a", { mine: true })]);
    v.setDucks([duck("a")]);
    expect(v.find("a")?.mine).toBe(true);
  });
});
