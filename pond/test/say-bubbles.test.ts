/**
 * Speech bubbles: real text, glued over a drawn duck.
 *
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it } from "vitest";
import type { PondDuck } from "../src/client/core/types.js";
import { sayBubbles } from "../src/client/ui/say-bubbles.js";

const duck = (id: string, text?: string): PondDuck =>
  ({ id, say: text ? { text } : null }) as unknown as PondDuck;

const box = (top: number, height: number): DOMRect =>
  ({ left: 0, top, width: 400, height, right: 400, bottom: top + height }) as DOMRect;

let where: Record<string, { x: number; y: number; r: number } | null>;

function build() {
  const bubbles = sayBubbles((id) => where[id] ?? null);
  bubbles.root.getBoundingClientRect = () => box(0, 800);
  document.body.append(bubbles.root);
  return bubbles;
}

beforeEach(() => {
  document.body.replaceChildren();
  where = { a: { x: 100, y: 300, r: 20 }, b: { x: 250, y: 500, r: 20 } };
});

describe("speech bubbles", () => {
  it("gives a duck that is saying something a bubble with its words", () => {
    const bubbles = build();
    bubbles.sync([duck("a", "hello pond"), duck("b")]);
    const said = [...bubbles.root.querySelectorAll(".p-say")];
    expect(said.map((n) => n.textContent)).toEqual(["hello pond"]);
  });

  it("keeps the same element when the words change, and removes it when they stop", () => {
    const bubbles = build();
    bubbles.sync([duck("a", "one")]);
    const first = bubbles.root.querySelector(".p-say");
    bubbles.sync([duck("a", "two")]);
    expect(bubbles.root.querySelector(".p-say")).toBe(first);
    expect(first!.textContent).toBe("two");
    bubbles.sync([duck("a")]);
    expect(bubbles.root.querySelector(".p-say")).toBeNull();
  });

  it("puts the bubble over its duck's head, a gap above it", () => {
    const bubbles = build();
    bubbles.sync([duck("a", "hi")]);
    const node = bubbles.root.querySelector<HTMLElement>(".p-say")!;
    expect(node.hidden).toBe(false);
    // 300 down, less half a duck (20), less the 6px of breathing room.
    expect(node.style.transform).toContain("translate(100px, 274px)");
  });

  it("follows the duck when asked to place again", () => {
    const bubbles = build();
    bubbles.sync([duck("a", "hi")]);
    where.a = { x: 140, y: 400, r: 20 };
    bubbles.position();
    expect(bubbles.root.querySelector<HTMLElement>(".p-say")!.style.transform)
      .toContain("translate(140px, 374px)");
  });

  it("hides the bubble of a duck that is not on screen", () => {
    const bubbles = build();
    where.a = null;
    where.b = { x: 900, y: 300, r: 20 };
    bubbles.sync([duck("a", "unseen"), duck("b", "off the side")]);
    const hidden = [...bubbles.root.querySelectorAll<HTMLElement>(".p-say")].map((n) => n.hidden);
    expect(hidden).toEqual([true, true]);
  });

  it("never lays a bubble across the chrome at the top or the bar at the bottom", () => {
    const hud = document.createElement("div");
    hud.className = "p-hud";
    hud.getBoundingClientRect = () => box(0, 60);
    const bar = document.createElement("div");
    bar.className = "p-cta";
    bar.getBoundingClientRect = () => box(720, 80);
    document.body.append(hud, bar);

    const bubbles = build();
    where = { a: { x: 100, y: 70, r: 20 }, b: { x: 100, y: 760, r: 20 } };
    bubbles.sync([duck("a", "under the count"), duck("b", "behind the bar")]);
    const hidden = [...bubbles.root.querySelectorAll<HTMLElement>(".p-say")].map((n) => n.hidden);
    expect(hidden).toEqual([true, true]);
  });
});
