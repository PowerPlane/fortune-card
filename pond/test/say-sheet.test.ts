/**
 * Saying something: sixty characters over the pond.
 *
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quietFor } from "../src/client/core/api.js";
import { SAY_MAX_CHARS, openSaySheet } from "../src/client/ui/say-sheet.js";
import { setLang, t } from "../src/client/ui/strings.js";

const settle = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 0));
};
const byText = (root: HTMLElement, text: string): HTMLButtonElement =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;

let overlay: HTMLElement;
let log: string[];
let sent: unknown[];

function answer(status: number, body: unknown, headers: Record<string, string> = {}): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify(body), { status, headers });
  }));
}

function open(): HTMLInputElement {
  openSaySheet({
    overlay,
    key: () => "key-1",
    onSaid: () => log.push("said"),
    onQuiet: () => log.push("quiet"),
  });
  return overlay.querySelector("input, textarea") as HTMLInputElement;
}

beforeEach(() => {
  setLang("en");
  localStorage.clear();
  log = [];
  sent = [];
  overlay = document.createElement("div");
  document.body.replaceChildren(overlay);
});
afterEach(() => vi.unstubAllGlobals());

describe("the say sheet", () => {
  it("is one field, already focused, that stops at the server's limit", () => {
    const input = open();
    expect(document.activeElement).toBe(input);
    // Twice the limit in UTF-16 units: the field counts code points itself
    // and this is only the backstop. See `field` in ui/dom.ts.
    expect(input.maxLength).toBe(SAY_MAX_CHARS * 2);
    expect(overlay.querySelector("[role=dialog]")!.getAttribute("aria-label")).toBe(t("say.02"));
  });

  it("sends nothing for an empty message", () => {
    answer(200, { ok: true });
    open().value = "   ";
    byText(overlay, t("say.05")).click();
    expect(sent).toEqual([]);
  });

  it("says it: trimmed, with the duck's key, then closes and tells the pond", async () => {
    answer(200, { ok: true, cooldown: 600 });
    open().value = "  hello pond  ";
    byText(overlay, t("say.05")).click();
    await settle();
    expect(sent).toEqual([{ editKey: "key-1", text: "hello pond" }]);
    expect(overlay.hasChildNodes()).toBe(false);
    expect(log).toEqual(["said"]);
    // The server said how long the duck stays quiet; the bar counts it down.
    expect(quietFor()).toBeGreaterThan(590);
  });

  it("says when, not just no, if the duck is still quiet, and keeps the words", async () => {
    answer(429, { error: "cooldown", retryAfter: 125 }, { "retry-after": "125" });
    const input = open();
    input.value = "again";
    byText(overlay, t("say.05")).click();
    await settle();
    expect(overlay.textContent).toContain(t("say.07", { minutes: "3" }));
    expect(input.value).toBe("again");
    expect(log).toEqual(["quiet"]);
    expect(byText(overlay, t("say.05")).disabled).toBe(false);
  });

  it("says the pond is not answering for any other failure", async () => {
    answer(500, { error: "boom" });
    open().value = "hello";
    byText(overlay, t("say.05")).click();
    await settle();
    expect(overlay.textContent).toContain(t("say.08"));
    expect(log).toEqual([]);
  });

  it("goes away on Not now", () => {
    open();
    byText(overlay, t("say.06")).click();
    expect(overlay.hasChildNodes()).toBe(false);
    expect(log).toEqual([]);
  });
});
