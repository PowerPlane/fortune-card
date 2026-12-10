/**
 * Which duck wears the YOU tag.
 *
 * @vitest-environment jsdom
 */

import { describe, expect, it } from "vitest";
import { markMine } from "../src/client/core/my-duck.js";
import { PondView } from "../src/client/engine/pond-view.js";
import type { PondDuck } from "../src/client/core/types.js";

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

  /*
   * The newest list decides. It used to be "once yours, always yours", so
   * somebody who came back, tapped the card and released a second duck saw
   * two ducks tagged YOU until they reloaded.
   */
  it("moves with the list when a different duck becomes yours", () => {
    const v = view();
    v.setDucks([duck("a", { mine: true }), duck("b")]);
    v.setDucks([duck("a"), duck("b", { mine: true })]);
    expect(v.find("a")?.mine).toBeFalsy();
    expect(v.find("b")?.mine).toBe(true);
  });
});

describe("stamping a fresh list", () => {
  it("marks exactly the one duck, every time", () => {
    const list = [duck("a", { mine: true }), duck("b"), duck("c")];
    markMine(list, "b");
    expect(list.map((d) => Boolean(d.mine))).toEqual([false, true, false]);
  });

  it("marks none when this browser holds no duck", () => {
    const list = [duck("a", { mine: true }), duck("b")];
    markMine(list, null);
    expect(list.some((d) => d.mine)).toBe(false);
  });
});
