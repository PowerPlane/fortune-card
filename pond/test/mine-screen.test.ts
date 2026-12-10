/**
 * Your duck's settings, on the days it cannot be shown.
 *
 * Every failure to load used to say "That link does not open a duck", which
 * told somebody in a tunnel that their duck had been deleted. And taking a
 * duck out left its key saved, so the pond went on offering say and
 * settings for a duck that no longer existed.
 *
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recallEditKey, rememberEditKey } from "../src/client/core/api.js";
import { mineScreen } from "../src/client/flows/mine.js";
import { setLang, t } from "../src/client/ui/strings.js";

const KEY = "a".repeat(32);

const DUCK = {
  id: "duck-1", slug: "humble-lily", fortune: 1, tint: 0, stickers: [], paint: "",
  name: "Mika", message: "", created: 1, bumps: 0, rescues: 0, fire: null, say: null,
  keeper: null,
};

type Reply = () => Response;
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

/** A pond whose answers to this duck's key can be swapped mid-test. */
function pond(first: Reply | "offline") {
  const state = { load: first as Reply | "offline", removed: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith(`/api/duck/${KEY}`) && method === "DELETE") {
      state.removed += 1;
      return json({ ok: true });
    }
    if (url.endsWith(`/api/duck/${KEY}`) && method === "GET") {
      if (state.load === "offline") throw new TypeError("network");
      return state.load();
    }
    // Bumpers, card state, and anything else the screen asks in passing.
    return json({ bumpers: [], ok: true });
  }));
  return state;
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const byText = (root: HTMLElement, text: string): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === text);

let root: HTMLElement;

beforeEach(() => {
  localStorage.clear();
  setLang("en");
  root = document.createElement("div");
  document.body.replaceChildren(root);
  // jsdom has no canvas. Nothing here looks at pixels.
  HTMLCanvasElement.prototype.getContext = (() =>
    new Proxy({}, { get: () => () => undefined, set: () => true })) as never;
});
afterEach(() => vi.unstubAllGlobals());

describe("opening your duck's settings", () => {
  it("says the link is dead, and forgets the key, when the pond says there is no such duck", async () => {
    rememberEditKey(KEY);
    pond(() => json({ error: "not found" }, 404));
    mineScreen({ root, editKey: KEY, onPond: () => {} });
    await settle();

    expect(root.textContent).toContain(t("live.nolink"));
    expect(byText(root, t("live.retry"))).toBeUndefined();
    expect(recallEditKey()).toBeNull();
  });

  it("keeps the key and offers another try when the pond cannot be reached", async () => {
    rememberEditKey(KEY);
    const state = pond("offline");
    mineScreen({ root, editKey: KEY, onPond: () => {} });
    await settle();

    expect(root.textContent).toContain(t("live.mine.offline"));
    expect(root.textContent).not.toContain(t("live.nolink"));
    expect(recallEditKey()).toBe(KEY);

    // Back in signal. The same button gets them to their duck.
    state.load = () => json({ duck: DUCK });
    byText(root, t("live.retry"))!.click();
    await settle();
    expect(root.textContent).not.toContain(t("live.mine.offline"));
    expect(root.textContent).toContain(t("mine.02"));
    const names = [...root.querySelectorAll("input")].map((i) => i.value);
    expect(names).toContain("Mika");
  });

  it("does not take a host error page's word that the duck is gone", async () => {
    rememberEditKey(KEY);
    pond(() => new Response("<html>404: NOT_FOUND</html>", { status: 404 }));
    mineScreen({ root, editKey: KEY, onPond: () => {} });
    await settle();

    expect(root.textContent).toContain(t("live.mine.offline"));
    expect(recallEditKey()).toBe(KEY);
  });

  it("treats a server error like no answer, not like a dead link", async () => {
    rememberEditKey(KEY);
    pond(() => json({ error: "server error" }, 500));
    mineScreen({ root, editKey: KEY, onPond: () => {} });
    await settle();

    expect(root.textContent).toContain(t("live.mine.offline"));
    expect(recallEditKey()).toBe(KEY);
  });
});

describe("taking your duck out", () => {
  it("forgets the key, so the pond stops offering a duck that is gone", async () => {
    rememberEditKey(KEY);
    const state = pond(() => json({ duck: DUCK }));
    mineScreen({ root, editKey: KEY, onPond: () => {} });
    await settle();

    byText(root, t("manage.09"))!.click();
    byText(root, t("live.remove.yes"))!.click();
    await settle();

    expect(state.removed).toBe(1);
    expect(root.textContent).toContain(t("live.removed"));
    expect(recallEditKey()).toBeNull();
  });
});
