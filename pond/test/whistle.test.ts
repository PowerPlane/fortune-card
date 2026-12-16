/**
 * The count, and the whistle behind it.
 *
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it } from "vitest";
import type { PondDuck } from "../src/client/core/types.js";
import { setLang, t } from "../src/client/ui/strings.js";
import { whistle } from "../src/client/ui/whistle.js";

const duck = (id: string, keeper: string | null): PondDuck => ({ id, keeper }) as unknown as PondDuck;
const POND = [duck("1", "Sam"), duck("2", "Ana"), duck("3", "Ana"), duck("4", null)];

let root: HTMLElement;
let calls: (string | null)[];

/** What the pond screen holds. The whistle reads it; it does not keep a copy. */
let pond: PondDuck[];

function build() {
  const w = whistle({ root, ducks: () => pond, onCall: (keeper) => calls.push(keeper) });
  root.append(w.count, w.pill, w.sheet);
  return w;
}
/** A refresh that went through: the list changes, then the count is told. */
function show(w: { sync(): void }, list: PondDuck[]): void {
  pond = list;
  w.sync();
}
const rows = (w: { sheet: HTMLElement }): HTMLButtonElement[] =>
  [...w.sheet.querySelectorAll<HTMLButtonElement>(".p-grow")];

beforeEach(() => {
  setLang("en");
  calls = [];
  pond = [];
  root = document.createElement("div");
  document.body.replaceChildren(root);
});

describe("the count", () => {
  it("says how many ducks there are, in words that fit the number", () => {
    const w = build();
    show(w, []);
    expect(w.count.textContent).toBe(t("live.count.none"));
    show(w, [POND[0]!]);
    expect(w.count.textContent).toBe(t("live.count.one"));
    show(w, POND);
    expect(w.count.textContent).toBe(t("live.count", { n: "4" }));
  });
});

describe("the whistle", () => {
  it("opens on the pond as it is now, not as it was when the count last changed", () => {
    /*
     * A refresh can fail halfway: the new list is in hand, and drawing it
     * throws before the count is told. The count then says "couldn't
     * refresh" and keeps its old number, but the list behind it has always
     * shown who is actually there. A whistle with its own copy of the pond
     * showed last time's keepers instead.
     */
    const w = build();
    show(w, POND);
    pond = [duck("9", "Zed")];
    w.count.click();
    expect(rows(w).map((b) => b.textContent)).toEqual([
      `${t("live.everyone")}1`,
      `${t("live.whistling", { keeper: "Zed" })}1`,
    ]);
    // Nobody told the count, so it has not moved.
    expect(w.count.textContent).toBe(t("live.count", { n: "4" }));
  });

  it("starts closed, with no pill", () => {
    const w = build();
    expect(w.sheet.hidden).toBe(true);
    expect(w.pill.hidden).toBe(true);
  });

  it("lists everyone first, then each keeper by how many ducks answer", () => {
    const w = build();
    show(w, POND);
    w.count.click();
    expect(w.sheet.hidden).toBe(false);
    expect(root.querySelector(".p-scrim")).not.toBeNull();
    expect(rows(w).map((b) => b.textContent)).toEqual([
      `${t("live.everyone")}4`,
      `${t("live.whistling", { keeper: "Ana" })}2`,
      `${t("live.whistling", { keeper: "Sam" })}1`,
    ]);
    expect(rows(w)[0]!.getAttribute("aria-pressed")).toBe("true");
  });

  it("says so when no card has a name to call", () => {
    const w = build();
    show(w, [duck("1", null)]);
    w.count.click();
    expect(w.sheet.textContent).toContain(t("live.nokeepers"));
  });

  it("calls a keeper's ducks: tells the pond, shows whose circle it is, and closes", () => {
    const w = build();
    show(w, POND);
    w.count.click();
    rows(w)[1]!.click();
    expect(calls).toEqual(["Ana"]);
    expect(w.pill.hidden).toBe(false);
    expect(w.pill.textContent).toContain(t("live.whistling", { keeper: "Ana" }));
    expect(w.count.textContent).toBe(t("live.count.of", { n: "2", total: "4" }));
    expect(w.sheet.hidden).toBe(true);
    expect(root.querySelector(".p-scrim")).toBeNull();
  });

  it("marks the circle you are in when the list is opened again", () => {
    const w = build();
    show(w, POND);
    w.call("Ana");
    w.count.click();
    expect(rows(w).map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
  });

  it("carries its own way out on the pill", () => {
    const w = build();
    show(w, POND);
    w.call("Ana");
    w.pill.querySelector<HTMLButtonElement>(".p-whistle-x")!.click();
    expect(calls).toEqual(["Ana", null]);
    expect(w.pill.hidden).toBe(true);
    expect(w.count.textContent).toBe(t("live.count", { n: "4" }));
  });

  it("closes on a tap outside, without changing who is called", () => {
    const w = build();
    show(w, POND);
    w.count.click();
    root.querySelector<HTMLElement>(".p-scrim")!.click();
    expect(w.sheet.hidden).toBe(true);
    expect(root.querySelector(".p-scrim")).toBeNull();
    expect(calls).toEqual([]);
  });
});
