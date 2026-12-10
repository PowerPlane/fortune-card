/**
 * The bar at the bottom of the pond: what this visitor can do next.
 *
 * It has three states and they follow the person through the product. A
 * fortune waiting is one wide button. No fortune and no duck is a hint that
 * the card is the way in. A duck in the pond is two quiet glyphs, say
 * something and settings, plus a third when the card they tapped is going
 * spare.
 */

import {
  ApiError, api, loadDraft, quietFor, recallEditKey,
  type SessionState,
} from "../core/api.js";
import { button, el } from "../ui/dom.js";
import { icon } from "../ui/icons.js";
import { openSaySheet } from "../ui/say-sheet.js";
import { t } from "../ui/strings.js";
import { cardSetup } from "./keeper.js";
import { mineScreen } from "./mine.js";

export interface PondBar {
  root: HTMLElement;
  /**
   * Ask the server what this visitor can do and rebuild the bar to match.
   * Hands the answer back so the caller need not ask the same question.
   */
  sync(): Promise<SessionState>;
}

export function pondBar(opts: {
  /** Where the screens the bar opens go: the pond's overlay. */
  overlay: HTMLElement;
  /** Start the release flow for the fortune this session is holding. */
  release(session: SessionState): void;
  /** Stop and restart the pond's refresh while a screen covers the water. */
  pause(): void;
  resume(): void;
  /** Fetch the pond again now. Something was just said. */
  refresh(): void;
}): PondBar {
  const root = el("div", "p-cta");

  // ── what this visitor can do ──────────────────────────────────────────
  //
  // Re-checked rather than remembered: the CTA is built once, and after a
  // duck is released the session is spent — so leaving it on screen offers
  // a second fortune that the server will refuse. `sync` runs again when
  // the flow hands back.
  /*
   * ══ READ THE KEY, DO NOT REMEMBER IT ══
   * This was captured once when the pond screen was built. But the private
   * link is written DURING this screen's lifetime — the release flow saves
   * it and then asks the bar to rebuild — so the one person guaranteed to
   * have just got a duck was the one shown the bar for having none.
   */
  const hasDuck = (): string | null => recallEditKey();

  /*
   * Two things ask for the bar at once often enough: settings closing while
   * a release hands back, or either of those during the first build. Each
   * call empties the bar and then waits on the network, so two of them in
   * flight both emptied it and then both filled it: two rows of buttons.
   * Only the newest call builds.
   */
  let ctaAsk = 0;

  async function sync(): Promise<SessionState> {
    const ask = ++ctaAsk;
    root.replaceChildren();
    // The key goes with the question: `keeperOffer` cannot be answered for
    // somebody returning to a card later without knowing which duck is
    // theirs. Null when they have none, which is most people.
    const session = await api.session(hasDuck())
      .catch(() => ({ active: false }) as SessionState);
    if (ask === ctaAsk) buildCta(session);
    // Handed back so the caller can decide whether a tap goes straight to
    // the arrival, rather than asking the server the same question twice.
    return session;
  }

  function buildCta(session: SessionState): void {
    // Only the two-glyph state is a row; every other state is a wide button.
    root.classList.remove("p-cta-glyphs");
    const mine = hasDuck();
    if (session.active && !session.spent) {
    // A fortune is waiting. This is the only CTA that ever appears, and it
    // is the whole reason the pond can be the default screen: someone with
    // nothing to make sees a pond, not a form.
    /*
     * ══ THE BAR SAYS WHERE YOU ARE IN THE FLOW ══
     * The prototype's pond CTA has three states and this had one. It said
     * "Decorate it" whether you had never started or were three screens
     * deep with a half-decorated duck saved — so the button that resumed
     * your work was worded as though it would begin it.
     *
     * COPY.md code.02 / code.06. The one adaptation: the prototype reaches
     * the pond AFTER the arrival, so its CTA is always a resume. Here the
     * pond is the default screen, so a session with no draft is genuinely
     * a start and says so.
     */
    /*
     * ══ AND THE OFFER, EVEN HERE ══
     * This branch used to `return` before the offer was ever considered,
     * so somebody coming back to an unclaimed card — a fresh tap, a duck
     * they already made — saw "Decorate it" and no way to keep the card.
     * The path existed on the server and nothing could reach it. Codex
     * traced it from the client wrapper inward.
     *
     * Both are true at once and both belong on screen: there is a fortune
     * waiting, AND this card is going spare.
     */
    const resuming = loadDraft() !== null;
    const go = el(
      "button",
      "p-btn p-btn-quiet",
      resuming ? t("code.02") : t("arrival.04"),
    );
    go.type = "button";
    go.addEventListener("click", () => opts.release(session));
    root.append(go);
    if (session.keeperOffer && !offerDismissed()) root.append(keeperGlyph());
    return;
  }

    /*
     * No fortune waiting, and no duck of your own: the card is the only way
     * to get one, and saying so is kinder than an empty bar that leaves
     * somebody wondering what the pond wants from them.
     */
    if (!mine) {
      const hint = el("button", "p-btn p-btn-quiet", t("code.06"));
      hint.type = "button";
      hint.disabled = true;
      root.append(hint);
      return;
    }

    /*
     * ══ ONCE YOUR DUCK IS IN, THE BAR GETS OUT OF THE WAY ══
     * There is nothing you still owe it — the pond IS the destination —
     * so the wide button goes and leaves two quiet glyphs: say something,
     * and your duck's settings. A CTA here would be asking for an action
     * that does not exist.
     *
     * This used to append a "Back to the pond" button while the comment
     * beside it said the CTA hides entirely. The comment was right.
     */
    root.classList.add("p-cta-glyphs");
    root.append(sayButton(), settingsButton());

    /*
     * ══ AN INVITATION NEEDS WORDS — AND THE SHEET IS WHERE THEY GO ══
     * The first version was a wide labelled row above the glyphs, on the
     * argument that a glyph cannot explain an action nobody has heard of.
     * Seen on a phone it was wrong in two ways at once: it dominated a bar
     * whose whole job is to get out of the way, and its dismiss sat in the
     * row as a third control competing with the two that matter.
     *
     * The words were never the problem — their PLACE was. They belong in
     * the sheet, which is where somebody who taps has actually stopped to
     * read. So the bar gets a third glyph the same size as the other two,
     * and the explanation, the decision and the way to decline all live
     * one tap in.
     *
     * That also fixes something worse than layout: the row CLAIMED the
     * card the moment it was pressed and explained afterwards. The sheet's
     * primary claims now, after the reading — and "no thanks" has an
     * honest place to be, which it could not have once the card was
     * already taken.
     */
    if (session.keeperOffer && !offerDismissed()) root.append(keeperGlyph());
  }

  /*
   * ══ DISMISSED FOR THIS CARD, NOT FOR EVER ══
   * One global flag meant shrugging at a friend's card in a bar silenced
   * the offer on every card this browser ever meets afterwards — including
   * a card of your own. Codex found it.
   *
   * Keyed on the duck instead. The offer only ever appears when you have a
   * duck FROM the card being offered, so the duck identifies the card
   * without the client ever learning the serial — which it must not, since
   * the serial is half of what a claim is keyed on and the server
   * deliberately never sends it.
   */
  const OFFER_KEY = "pond.keeper.offer.dismissed";
  const offerKeyFor = (): string => `${OFFER_KEY}.${hasDuck() ?? "none"}`;
  const offerDismissed = (): boolean => {
    try {
      return localStorage.getItem(offerKeyFor()) === "1";
    } catch {
      // Private mode, or storage turned off. Showing the offer is the
      // safer failure: it can be dismissed again, and never seeing it is
      // the thing this whole feature exists to fix.
      return false;
    }
  };

  function keeperGlyph(): HTMLElement {
    const b = button("p-glyph", "", () => {
      opts.pause();
      // Read now, not closed over: this button outlives the bar that made it.
      const key = hasDuck() ?? undefined;
      void myDuckName(key).then((suggestName) => {
        cardSetup({
          root: opts.overlay,
          compact: true,
          offer: true,
          editKey: key,
          suggestName,
          /*
           * Mapped from the status, not from a boolean. 409 is the only
           * one that means somebody else has it; 401 means this tap's
           * session has expired, which is a different sentence and a
           * different thing to do about it.
           */
          onClaim: () => api.claimFirst(key).then(
            (r) => (r.ok ? "ok" as const : "kept" as const),
            (err: unknown) => {
              if (!(err instanceof ApiError)) return "error" as const;
              if (err.status === 409) return "kept" as const;
              if (err.status === 401) return "expired" as const;
              return "error" as const;
            },
          ),
          onDecline: () => {
            try {
              localStorage.setItem(offerKeyFor(), "1");
            } catch {
              // Offered again next time, which is a smaller problem than
              // never offering it at all.
            }
          },
          onDone: () => {
            opts.overlay.replaceChildren();
            opts.resume();
            void sync();
          },
        });
      });
    }, t("keeper.19"));
    b.append(icon("card", 22));
    return b;
  }

  /**
   * What they signed their duck with, for the name field to start from.
   *
   * Asking somebody what to call them twice in two minutes is what makes
   * software feel like paperwork — and it is the same question both times.
   * Taken from the pond we already polled, so it costs no request.
   */
  async function myDuckName(key?: string): Promise<string | undefined> {
    if (!key) return undefined;
    try {
      const { duck } = await api.mine(key);
      const name = typeof duck?.name === "string" ? duck.name.trim() : "";
      return name || undefined;
    } catch {
      /*
       * A prefill is a courtesy. Nothing here is worth blocking the sheet
       * for, and an empty name field is exactly what the screen looked
       * like before this existed.
       *
       * Asked of the server rather than read off the pond, because the
       * pond's duck list is the pond's — see the note on the screen-reader
       * list — and reaching into it for one string would be the first
       * thing to break the next time it is rearranged.
       */
      return undefined;
    }
  }

  /** Say something. Sixty characters, forty-five seconds, once per five minutes. */
  function sayButton(): HTMLElement {
    const b = button("p-glyph", "", () => openSaySheet({
      overlay: opts.overlay,
      key: () => hasDuck()!,
      onSaid: () => {
        opts.refresh();
        void sync();
      },
      onQuiet: () => void sync(),
    }), t("say.01"));

    /*
     * ══ THE WAIT IS SHOWN, NOT DISCOVERED ══
     * The cooldown used to be invisible until you had written a message,
     * tapped send, and been refused — so the only way to find out the pond
     * wanted you quiet was to be turned away after doing the work.
     *
     * The button carries it instead. While the duck is quiet the glyph is
     * replaced by the time remaining and the control is disabled; when it
     * runs out the glyph comes back and it is live again. Nothing is
     * hidden and nothing is wasted.
     *
     * The countdown is a CONVENIENCE, never the enforcement — that is one
     * atomic INSERT on the server. Clearing the browser's storage buys an
     * enabled button and a refusal a second later.
     */
    /*
     * The description the button points at while it is counting. Its own
     * element because `aria-describedby` needs an id to aim at, and it is
     * visually hidden because the digits beside it already say it.
     */
    const quiet = el("span", "p-sr-text");
    quiet.id = `say-quiet-${Math.random().toString(36).slice(2, 8)}`;

    const tick = (): void => {
      const left = quietFor();
      b.disabled = left > 0;
      b.classList.toggle("p-glyph-quiet", left > 0);
      if (left > 0) {
        // m:ss, because "273 seconds" is a number and "4:33" is a wait.
        const mm = Math.floor(left / 60);
        const ss = String(left % 60).padStart(2, "0");
        /*
         * ══ THE NAME STAYS PUT; THE TIME IS A DESCRIPTION ══
         * This rewrote the button's accessible NAME every second, which
         * makes the control appear to become a different control once a
         * second — some screen readers re-announce it continuously, and a
         * name that changes under you is the one thing a name must not do.
         *
         * The name is now constant. The countdown is a description, and
         * the digits themselves are hidden from the reader: they are the
         * same information as the description, and hearing "four colon
         * one two" between announcements helps nobody.
         */
        const count = el("span", "p-glyph-count", `${mm}:${ss}`);
        count.setAttribute("aria-hidden", "true");
        b.replaceChildren(count, quiet);
        quiet.textContent = t("live.say.wait", { time: `${mm}:${ss}` });
        b.setAttribute("aria-label", t("say.01"));
        b.setAttribute("aria-describedby", quiet.id);
      } else {
        b.replaceChildren(icon("chat", 22));
        b.setAttribute("aria-label", t("say.01"));
        b.removeAttribute("aria-describedby");
      }
    };
    tick();

    /*
     * Once a second while it is counting, and the interval stops itself
     * when the button leaves the document — the CTA is rebuilt on every
     * `sync`, and a timer per rebuild would pile up for the life of the
     * page. Same rule as the orbit's, for the same reason.
     */
    const timer = window.setInterval(() => {
      if (!b.isConnected) { window.clearInterval(timer); return; }
      tick();
    }, 1000);
    return b;
  }

  function settingsButton(): HTMLElement {
    const b = button("p-glyph", "", () => {
      opts.pause();
      mineScreen({
        root: opts.overlay,
        // Read again rather than closed over: this button can outlive the
        // bar that made it by a whole screen.
        editKey: hasDuck()!,
        onPond: () => {
          opts.overlay.replaceChildren();
          opts.resume();
          void sync();
        },
      });
    }, t("say.09"));
    b.append(icon("gear", 22));
    return b;
  }

  return { root, sync };
}
