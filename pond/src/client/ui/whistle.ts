/**
 * The count, and the whistle behind it.
 *
 * "The count IS the whistle" — tapping it opens the gather list, so the
 * gesture costs no chrome over the water. Picking a card calls that
 * card's ducks in and pushes everyone else clear of the frame; the label
 * reads "30 of 113" while it is active.
 */

import type { PondDuck } from "../core/types.js";
import { button, el } from "./dom.js";
import { t } from "./strings.js";

export interface Whistle {
  /** The count chip. Goes in the HUD; pressing it opens the list. */
  count: HTMLButtonElement;
  /** Says whose circle you are in, with its own way out. Hidden until then. */
  pill: HTMLElement;
  /** The list of who can be called. Hidden until the count is pressed. */
  sheet: HTMLElement;
  /** The pond changed: say the new number. */
  sync(): void;
  /** Call one keeper's ducks, or everyone with null. */
  call(keeper: string | null): void;
}

export function whistle(opts: {
  /** Where the scrim behind the open list goes. */
  root: HTMLElement;
  /**
   * What is in the pond, asked for each time it is needed.
   *
   * Asked for, not handed over. The list opens on the pond as it is at
   * that moment, including after a refresh that fetched new ducks and then
   * failed before anything was told. A copy kept here went stale exactly
   * then.
   */
  ducks(): readonly PondDuck[];
  /**
   * The pond's part: gather these ducks, or let everyone go with null. This
   * file knows who is being called and says so; it does not move anything.
   */
  onCall(keeper: string | null): void;
}): Whistle {
  let calling: string | null = null;
  const sheet = el("div", "p-sheet");
  sheet.hidden = true;

  const count = el("button", "p-count");
  count.type = "button";
  count.setAttribute("aria-label", t("pond.13"));

  const syncCount = () => {
    const ducks = opts.ducks();
    if (calling === null) {
      count.textContent =
        ducks.length === 0 ? t("live.count.none")
        : ducks.length === 1 ? t("live.count.one")
        : t("live.count", { n: String(ducks.length) });
      return;
    }
    const n = ducks.filter((d) => d.keeper === calling).length;
    count.textContent = t("live.count.of", { n: String(n), total: String(ducks.length) });
  };

  /*
   * ══ A FILTER YOU CAN SEE, AND LEAVE ══
   * Whistling gathers one keeper's ducks and leaves the rest of the pond
   * where it is. That is a MODE, and the only sign of it was the count
   * quietly changing from "13 ducks" to "5 of 13" — which reads as the
   * pond having lost ducks rather than as you having narrowed it.
   *
   * So the pill says whose circle you are in, and carries its own way out.
   * A mode with no visible exit is a trap, and this one is easy to enter
   * by tapping the count to see what it does.
   */
  const pill = el("div", "p-whistle");
  pill.hidden = true;
  const whistleWho = el("span", "p-whistle-who", "");
  pill.append(
    whistleWho,
    button("p-whistle-x", "✕", () => call(null), t("pond.03")),
  );

  const call = (keeper: string | null) => {
    calling = keeper;
    opts.onCall(keeper);
    pill.hidden = keeper === null;
    whistleWho.textContent = keeper === null ? "" : t("live.whistling", { keeper });

    syncCount();
    sheet.hidden = true;
    scrim.remove();
  };

  /*
   * ══ WHISTLE FOR ══
   * One row per thing you can call, each with how many ducks answer to it,
   * ordered by how many — the biggest circle first, because that is the one
   * most likely to be wanted and the one that best explains what the list
   * is for.
   *
   * "Everyone" is always first and is never absent: a filter list whose
   * only rows are filters gives you no way back to the whole pond.
   */
  const openGather = () => {
    sheet.replaceChildren();
    sheet.append(el("p", "p-field-label", t("pond.04")));

    const byKeeper = new Map<string, number>();
    const ducks = opts.ducks();
    for (const d of ducks) {
      if (d.keeper) byKeeper.set(d.keeper, (byKeeper.get(d.keeper) ?? 0) + 1);
    }

    const rows: { key: string | null; label: string; count: number }[] = [
      { key: null, label: t("live.everyone"), count: ducks.length },
      ...[...byKeeper.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => ({ key: k, label: t("live.whistling", { keeper: k }), count: n })),
    ];

    const list = el("div", "p-glist");
    for (const row of rows) {
      const b = button("p-grow", "", () => call(row.key));
      b.append(row.label, el("i", "p-grow-n", String(row.count)));
      // Pressed, not just coloured: this is the one control that reports
      // which of several states the pond is in.
      b.setAttribute("aria-pressed", String(calling === row.key));
      b.classList.toggle("on", calling === row.key);
      list.append(b);
    }
    sheet.append(list);

    // Only a keeper's own ducks can be whistled for. An unclaimed card has
    // no name to call, so it is simply part of the pond.
    if (byKeeper.size === 0) sheet.append(el("p", "p-note", t("live.nokeepers")));

    sheet.hidden = false;
    opts.root.append(scrim);
  };

  const scrim = el("div", "p-scrim");
  scrim.addEventListener("click", () => {
    sheet.hidden = true;
    scrim.remove();
  });

  count.addEventListener("click", openGather);

  return {
    count,
    pill,
    sheet,
    sync: syncCount,
    call,
  };
}
