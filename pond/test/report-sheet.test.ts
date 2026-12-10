/**
 * Reporting a duck, and every way out of it.
 *
 * Cancel used to remove the inside of the card and leave its empty frame on
 * the water. A sent report left one line and no button. A failed one threw
 * away what had been typed.
 *
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportSheet } from "../src/client/ui/report-sheet.js";
import { setLang, t } from "../src/client/ui/strings.js";

const settle = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 0));
};

const byText = (root: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);

function answer(status: number | "offline") {
  const fetchMock = vi.fn(async () => {
    if (status === "offline") throw new TypeError("network");
    return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: "no" }), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

let card: HTMLElement;
let name: HTMLElement;
let closed: number;

beforeEach(() => {
  setLang("en");
  closed = 0;
  card = document.createElement("div");
  name = document.createElement("h2");
  name.textContent = "Mika";
  const report = document.createElement("button");
  report.textContent = "Report";
  card.append(name, report);
  document.body.replaceChildren(card);
});
afterEach(() => vi.unstubAllGlobals());

const open = (): void => reportSheet(card, "duck-1", { onClose: () => { closed += 1; } });

describe("the report sheet", () => {
  it("puts the duck's card back on Cancel, the very same nodes", () => {
    open();
    expect(card.textContent).toContain(t("pond.29"));
    byText(card, t("pond.37"))!.click();

    expect(card.isConnected).toBe(true);
    expect(card.firstElementChild).toBe(name);
    expect(card.textContent).toBe("MikaReport");
  });

  it("cannot be sent without a reason", () => {
    open();
    expect(byText(card, t("pond.36"))!.disabled).toBe(true);
    byText(card, t("pond.31"))!.click();
    expect(byText(card, t("pond.36"))!.disabled).toBe(false);
  });

  it("says it was sent, and offers the way out", async () => {
    const sent = answer(200);
    open();
    byText(card, t("pond.30"))!.click();
    byText(card, t("pond.36"))!.click();
    await settle();

    expect(sent).toHaveBeenCalledTimes(1);
    expect(card.textContent).toContain(t("code.05"));
    byText(card, t("pond.22"))!.click();
    expect(closed).toBe(1);
  });

  it("keeps the form and what was typed when sending fails", async () => {
    answer("offline");
    open();
    byText(card, t("pond.32"))!.click();
    const note = card.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")!;
    note.value = "posted the same link forty times";
    byText(card, t("pond.36"))!.click();
    await settle();

    expect(card.textContent).toContain(t("live.offline"));
    expect(note.isConnected).toBe(true);
    expect(note.value).toBe("posted the same link forty times");
    expect(byText(card, t("pond.36"))!.disabled).toBe(false);

    // And the second try goes through.
    answer(200);
    byText(card, t("pond.36"))!.click();
    await settle();
    expect(card.textContent).toContain(t("code.05"));
  });
});
