/**
 * The pond as a list, for somebody who cannot see the canvas.
 *
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PondDuck } from "../src/client/core/types.js";
import { duckList } from "../src/client/ui/duck-list.js";
import { fortuneTitle, setLang, t } from "../src/client/ui/strings.js";

const duck = (id: string, name: string, extra: Partial<PondDuck> = {}): PondDuck =>
  ({ id, name, fortune: 1, fire: null, ...extra }) as unknown as PondDuck;

let opened: string[];
let fallback: HTMLButtonElement;

function build() {
  const list = duckList({ onOpen: (id) => opened.push(id), fallback });
  document.body.append(list.root, fallback);
  return list;
}
const buttons = (root: HTMLElement): HTMLButtonElement[] =>
  [...root.querySelectorAll<HTMLButtonElement>(".p-sr-btn")];

// jsdom has no `CSS.escape`. Duck ids are plain here, so passing them
// through is the same answer a browser would give.
vi.stubGlobal("CSS", { escape: (value: string) => value });

beforeEach(() => {
  setLang("en");
  opened = [];
  fallback = document.createElement("button");
  document.body.replaceChildren();
});

describe("the duck list", () => {
  it("is a labelled list with one button per duck, saying whose it is and its fortune", () => {
    const list = build();
    list.sync([duck("a", "Mika"), duck("b", "")]);
    expect(list.root.getAttribute("role")).toBe("list");
    expect(list.root.getAttribute("aria-label")).toBe(t("pond.13"));
    expect(buttons(list.root).map((b) => b.textContent)).toEqual([
      t("live.sr.duck", { name: "Mika", fortune: fortuneTitle(1) }),
      t("live.sr.duck", { name: t("live.sr.anon"), fortune: fortuneTitle(1) }),
    ]);
  });

  it("says when a duck is on fire instead of its fortune", () => {
    const list = build();
    list.sync([duck("a", "Mika", { fire: { since: 1 } as unknown as PondDuck["fire"] })]);
    expect(buttons(list.root)[0]!.textContent).toBe(t("live.sr.burning", { name: "Mika" }));
  });

  it("opens the duck that was pressed", () => {
    const list = build();
    list.sync([duck("a", "Mika"), duck("b", "Sam")]);
    buttons(list.root)[1]!.click();
    expect(opened).toEqual(["b"]);
  });

  it("leaves the buttons alone when a poll changes nothing", () => {
    const list = build();
    list.sync([duck("a", "Mika")]);
    const before = buttons(list.root)[0];
    list.sync([duck("a", "Mika")]);
    expect(buttons(list.root)[0]).toBe(before);
  });

  it("keeps focus on the same duck when the list is rebuilt", () => {
    const list = build();
    list.sync([duck("a", "Mika"), duck("b", "Sam")]);
    buttons(list.root)[1]!.focus();
    list.sync([duck("c", "New"), duck("a", "Mika"), duck("b", "Sam")]);
    expect((document.activeElement as HTMLElement).dataset.duck).toBe("b");
  });

  it("moves focus to whoever stands where a removed duck was", () => {
    const list = build();
    list.sync([duck("a", "Mika"), duck("b", "Sam"), duck("c", "Ren")]);
    buttons(list.root)[1]!.focus();
    list.sync([duck("a", "Mika"), duck("c", "Ren")]);
    expect((document.activeElement as HTMLElement).dataset.duck).toBe("c");
  });

  it("hands focus to the fallback when the last duck goes", () => {
    const list = build();
    list.sync([duck("a", "Mika")]);
    buttons(list.root)[0]!.focus();
    list.sync([]);
    expect(document.activeElement).toBe(fallback);
  });
});
