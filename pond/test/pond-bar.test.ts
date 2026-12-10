/**
 * The bar at the bottom of the pond, in each of its states.
 *
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberEditKey, rememberQuiet, saveDraft, type SessionState } from "../src/client/core/api.js";
import { pondBar } from "../src/client/flows/pond-bar.js";
import { setLang, t } from "../src/client/ui/strings.js";

let overlay: HTMLElement;
let released: SessionState[];
let log: string[];
let asked: string[];

/** Answer `/api/session` with this, and record what was asked. */
function sessionIs(state: SessionState | "offline", wait?: Promise<void>): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(String(url));
    if (wait) await wait;
    // Only the session question is answered. The screens the bar opens ask
    // their own, and those find nobody home.
    if (state === "offline" || !String(url).includes("/session")) throw new TypeError("network");
    return new Response(JSON.stringify(state), { status: 200 });
  }));
}

function build() {
  const bar = pondBar({
    overlay,
    release: (session) => released.push(session),
    pause: () => log.push("pause"),
    resume: () => log.push("resume"),
    refresh: () => log.push("refresh"),
  });
  document.body.append(bar.root, overlay);
  return bar;
}
const buttons = (root: HTMLElement): HTMLButtonElement[] => [...root.querySelectorAll("button")];

beforeEach(() => {
  setLang("en");
  localStorage.clear();
  released = [];
  log = [];
  asked = [];
  overlay = document.createElement("div");
  document.body.replaceChildren();
  // jsdom has no canvas, and the glyphs are drawn. Nothing here looks at pixels.
  HTMLCanvasElement.prototype.getContext = (() =>
    new Proxy({}, { get: () => () => undefined, set: () => true })) as never;
});
afterEach(() => vi.unstubAllGlobals());

describe("a fortune is waiting", () => {
  it("offers one wide button, and pressing it starts the release with that session", async () => {
    sessionIs({ active: true, fortune: 2 });
    const bar = build();
    const session = await bar.sync();
    expect(session).toEqual({ active: true, fortune: 2 });
    expect(buttons(bar.root).map((b) => b.textContent)).toEqual([t("arrival.04")]);
    expect(bar.root.classList.contains("p-cta-glyphs")).toBe(false);
    buttons(bar.root)[0]!.click();
    expect(released).toEqual([{ active: true, fortune: 2 }]);
  });

  it("says finish rather than start when a half-made duck is saved", async () => {
    saveDraft({ tint: 0, stickers: [], paint: "", name: "", message: "", contact: "", scope: "david" });
    sessionIs({ active: true, fortune: 2 });
    const bar = build();
    await bar.sync();
    expect(buttons(bar.root)[0]!.textContent).toBe(t("code.02"));
  });

  it("also offers the card when it is going spare", async () => {
    sessionIs({ active: true, fortune: 2, keeperOffer: true });
    const bar = build();
    await bar.sync();
    expect(buttons(bar.root).map((b) => b.getAttribute("aria-label") ?? b.textContent))
      .toEqual([t("arrival.04"), t("keeper.19")]);
  });
});

describe("no fortune and no duck", () => {
  it("says the card is the way in, on a button that cannot be pressed", async () => {
    sessionIs({ active: false });
    const bar = build();
    await bar.sync();
    const [hint] = buttons(bar.root);
    expect(hint!.textContent).toBe(t("code.06"));
    expect(hint!.disabled).toBe(true);
  });

  it("is the same bar when the pond does not answer", async () => {
    sessionIs("offline");
    const bar = build();
    expect(await bar.sync()).toEqual({ active: false });
    expect(buttons(bar.root)[0]!.textContent).toBe(t("code.06"));
  });

  it("treats a spent fortune as no fortune", async () => {
    sessionIs({ active: true, spent: true });
    const bar = build();
    await bar.sync();
    expect(buttons(bar.root)[0]!.textContent).toBe(t("code.06"));
  });
});

describe("a duck in the pond", () => {
  beforeEach(() => rememberEditKey("key-1"));

  it("asks the server with the key, and gets out of the way: two quiet glyphs", async () => {
    sessionIs({ active: false });
    const bar = build();
    await bar.sync();
    expect(asked[0]).toContain("editKey=key-1");
    expect(bar.root.classList.contains("p-cta-glyphs")).toBe(true);
    expect(buttons(bar.root).map((b) => b.getAttribute("aria-label")))
      .toEqual([t("say.01"), t("say.09")]);
  });

  it("adds the card offer as a third glyph, until it is declined for this duck", async () => {
    sessionIs({ active: false, keeperOffer: true });
    const bar = build();
    await bar.sync();
    expect(buttons(bar.root).map((b) => b.getAttribute("aria-label")))
      .toEqual([t("say.01"), t("say.09"), t("keeper.19")]);

    localStorage.setItem("pond.keeper.offer.dismissed.key-1", "1");
    await bar.sync();
    expect(buttons(bar.root)).toHaveLength(2);
  });

  it("shows the wait on the say button while the duck is quiet", async () => {
    rememberQuiet(273);
    sessionIs({ active: false });
    const bar = build();
    await bar.sync();
    const say = buttons(bar.root)[0]!;
    expect(say.disabled).toBe(true);
    expect(say.querySelector(".p-glyph-count")!.textContent).toMatch(/^4:3\d$/);
    expect(say.getAttribute("aria-label")).toBe(t("say.01"));
  });

  it("opens the say sheet in the overlay", async () => {
    sessionIs({ active: false });
    const bar = build();
    await bar.sync();
    buttons(bar.root)[0]!.click();
    expect(overlay.textContent).toContain(t("say.03"));
  });

  it("pauses the pond while settings are open", async () => {
    sessionIs({ active: false });
    const bar = build();
    await bar.sync();
    buttons(bar.root)[1]!.click();
    expect(log).toEqual(["pause"]);
  });
});

describe("two askers at once", () => {
  it("builds one bar, not two rows of buttons", async () => {
    rememberEditKey("key-1");
    let open!: () => void;
    sessionIs({ active: false }, new Promise<void>((r) => { open = r; }));
    const bar = build();
    const first = bar.sync();
    const second = bar.sync();
    open();
    await Promise.all([first, second]);
    expect(buttons(bar.root)).toHaveLength(2);
  });
});
