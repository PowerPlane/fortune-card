import { ApiError, api, recallEditKey } from "../core/api.js";
import { bumpsToShow } from "../core/bumps.js";
import { GRID } from "../core/codec.js";
import type { Placed } from "../engine/placed.js";
import type { PondView } from "../engine/pond-view.js";
import { drawDuck } from "../engine/render.js";
import { FORTUNES } from "../engine/sprites.js";
import { button, ditherEdge, el } from "./dom.js";
import { openDialog, type Dialog } from "./overlay.js";
import { reportSheet } from "./report-sheet.js";
import { fortuneTitle, t } from "./strings.js";

/**
 * How long the card stays up after a bump lands, so the new number can be
 * read before the pond takes the screen back.
 *
 * Long enough to notice a digit change and a tick; short enough that it
 * never feels like waiting. The crossing starts when this ends.
 */
const BUMP_READ_MS = 520;

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/**
 * "12 JUL" — the day it went in, not how long ago.
 *
 * The prototype dates the duck rather than ageing it, and it is the better
 * answer: "in the pond for six days" is a number that changes every time
 * you look, and nobody is counting. A date is a fact about the duck.
 *
 * Built from the parts rather than toLocaleDateString, which would put a
 * comma and a year in some locales and none in others.
 */
function shortDate(created: number): string {
  const d = new Date(created * 1000);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/**
 * A duck's card.
 *
 * Deliberately not a route: the camera glides to the duck and the card
 * opens over the water, so closing it puts you back where you were.
 */
export function openDuckCard(root: HTMLElement, view: PondView, duck: Placed): void {
  view.splash(duck.wx, duck.wy);
  /*
   * ══ TAKE THE SCRIM WITH THE CARD ══
   * This removed the panel and left its scrim. For a long time that was
   * invisible, because every route in went through `dismiss()` first,
   * which removes the pair. Then two routes appeared that do not — the
   * screen-reader list, which can open a card while a card is open — and
   * each one stacked another half-opaque sheet over the water that nothing
   * would ever take away. Three of those and the pond is unreadable, with
   * no way back but a reload.
   *
   * A function that leaves something behind is a function you have to
   * remember to call in the right order, so it cleans up after itself
   * instead.
   */
  document.querySelector(".p-card")?.remove();
  document.querySelector(".p-scrim")?.remove();

  /*
   * A scrim behind the card. The pond keeps moving — it is not paused —
   * but it stops competing with the thing you just asked to read, and a
   * tap on the water is a way out that needs no aim.
   */
  const scrim = el("div", "p-scrim");
  const panel = el("div", "p-card");
  /*
   * The panel is transparent and only its BODY is opaque, so the dithered
   * edge has water behind it to dissolve into. Everything below appends to
   * `card`, which is that body.
   */
  const card = el("div", "p-card-body");
  /*
   * A real dialog: Escape closes it, Tab stays inside it, and closing it
   * puts focus back on the duck in the list that opened it. SCREENS.md has
   * said so all along. Opened at the end of this function, once the panel
   * is on the page; every way of closing goes through `dismiss`.
   */
  let dialog: Dialog | null = null;
  const from = document.activeElement;
  const fromList = from instanceof HTMLElement && from.classList.contains("p-sr-btn");
  const dismiss = (): void => {
    if (dialog) dialog.close();
    else {
      panel.remove();
      scrim.remove();
    }
  };
  scrim.addEventListener("click", dismiss);

  /*
   * ══ THE HEAD IS THE DUCK, THEN WHO IT IS ══
   * Two columns, exactly as the prototype: the animal at 72px in a tinted
   * box on the left, and on the right its fortune as a pill, its name in
   * the serif, and its provenance in mono. The card opened with a bare
   * name and no picture, so a panel about one specific duck showed nothing
   * you had just tapped.
   */
  const THUMB_CSS = 72;
  const thumb = el("canvas", "p-card-duck");
  thumb.width = THUMB_CSS * 2;
  thumb.height = THUMB_CSS * 2;
  const tctx = thumb.getContext("2d");
  if (tctx) {
    tctx.imageSmoothingEnabled = false;
    // 24-cell sprite into 144 device px: 6 px a cell, which stays integral.
    drawDuck(tctx, duck, 0, 0, (THUMB_CSS * 2) / 24);
  }

  const fortune = FORTUNES[duck.fortune] ?? FORTUNES[1]!;
  const pill = el("p", "p-card-fortune");
  pill.append(
    el("b", "", fortune.jp),
    el("i", "", "·"),
    el("span", "", fortune.en),
  );

  const provenance = [
    duck.keeper ? t("live.via", { keeper: duck.keeper }) : "",
    shortDate(duck.created),
  ].filter(Boolean);

  const headText = el("div", "p-card-headtext");
  headText.append(pill, el("h2", "p-card-name", duck.name || fortune.jp));
  if (provenance.length) headText.append(el("p", "p-card-via", provenance.join(" · ")));

  const head = el("div", "p-card-head");
  head.append(thumb, headText);
  card.append(head);

  if (duck.message) card.append(el("p", "p-card-msg", duck.message));

  const stats = el("p", "p-card-stats");
  const showStats = (bumps: number) => {
    stats.textContent =
      bumps === 0 ? t("live.bumps.none")
      : bumps === 1 ? t("live.bumps.one")
      : t("live.bumps", { n: String(bumps) });
  };
  showStats(duck.bumps);
  card.append(stats);

  /*
   * ══ MOST BUMPS FROM ══
   * A number is a score; a row of ducks is a relationship. This is the one
   * place the pond shows that the same person came back, so it is worth a
   * request of its own rather than being folded into the pond payload.
   *
   * Appended only if there are any, and only after it arrives — an empty
   * heading over nothing is worse than no heading.
   */
  const bumpers = el("div", "p-bumpers");
  bumpers.hidden = true;
  card.append(bumpers);
  void api.bumpers(duck.id).then(
    (res) => {
      if (!res.bumpers.length || !panel.isConnected) return;
      /*
       * ══ TWO VIEWS OF ONE FACT, FROM TWO SOURCES ══
       * The sentence above comes from `duck.bumps`, polled with the pond
       * every twenty seconds. This row comes from its own request, made
       * when the card opens. Between a bump and the next poll they
       * disagree, and the card said "nobody has bumped it yet" directly
       * above a row of four people who had.
       *
       * The row is the fresher and more specific answer — it names them —
       * so it corrects the sentence rather than sitting under it
       * contradicting it. Seen against the bench, where the two come from
       * different fixtures; the same window exists in production, just
       * narrower.
       */
      bumpers.append(el("p", "p-field-label", t("pond.28")));
      const row = el("div", "p-bumprow");
      for (const b of res.bumpers) {
        /*
         * ══ A FACE HERE IS A ROUTE TO A DUCK ══
         * These were `div`s with a `title`. A title is a tooltip on a
         * desktop, nothing at all on a phone, and invisible to a screen
         * reader — so the row said "here are the people who bumped this
         * duck" and then refused to take you to any of them, silently, by
         * not being a control.
         *
         * The prototype settled this and wrote down why: three routes
         * reach a duck card — tapping the water, the list, and here — and
         * all three should leave you looking at the same thing.
         *
         * Disabled rather than dead when that duck is not in the pond in
         * front of you: it may have been taken out, or whistled away by a
         * filter. A control that looks live and does nothing teaches
         * people that taps do not work.
         */
        /*
         * ══ EVERY FACE IS LIVE, AND THEY ALL LOOK IT ══
         * These used to dim when their duck was not in the pond in front
         * of you, so a row of five could come out bright-dim-bright, which
         * reads as a rendering fault rather than as information — reported
         * as exactly that.
         *
         * And the information was wrong anyway. A bumper is missing from
         * the view far more often because the pond payload is CAPPED than
         * because the duck has gone; dimming it says "this one has left"
         * when the truth is "not in the slice I am holding".
         *
         * So they are all drawn the same and they all work. A duck that is
         * on screen gets the camera and its card; one that is not gets its
         * own public page, which is where a duck you cannot see lives.
         */
        const said = b.count === 1
          ? t("live.bumps.one")
          : t("live.bumps", { n: String(b.count) });
        const box = button(
          "p-bumper", "",
          () => {
            // Re-resolved on the press, not captured at draw time: a poll
            // between the two replaces every duck object in the view.
            const now = view.findBySlug(b.slug);
            if (now) {
              dismiss();
              view.lookAt(now.id, true);
              openDuckCard(root, view, now);
              return;
            }
            location.href = `/d/${encodeURIComponent(b.slug)}`;
          },
          t("live.sr.bumper", { name: b.name || b.slug, bumps: said }),
        );
        box.title = b.name || b.slug;
        const cv = el("canvas", "");
        // 32 CSS pixels inside a 44px control, at a whole 2x per sprite
        // pixel with a little headroom — a fractional cell resamples the
        // art, which is the one thing this pond never does.
        cv.width = GRID * 2;
        cv.height = GRID * 2;
        const c = cv.getContext("2d");
        if (c) {
          c.imageSmoothingEnabled = false;
          drawDuck(c, b, 0, 0, 2);
        }
        box.append(cv, el("i", "p-bumper-n", String(b.count)));
        row.append(box);
      }
      bumpers.append(row);
      /*
       * ══ NOT WHILE THE CARD IS STILL ARRIVING ══
       * `p-rise` moves the card by 102% OF ITS OWN HEIGHT, and this row
       * adds about seventy pixels to that height. Revealed mid-flight, the
       * card re-measures and jumps FURTHER off-screen before carrying on
       * up — measured at 390x844 as 259 → 282 → 353px inside the first
       * 25ms, with the transform tracking each one.
       *
       * On the bench the fetch returns instantly so the jump happens
       * during the first frames; on a real network it lands later and the
       * card grows after it has already settled. Both are the same defect:
       * a value derived from something live, captured, and never
       * reconciled when the live thing moved — the same shape as the water
       * buffer, and the eighth instance of it in this project.
       *
       * So the row waits for the animation to finish. There is nothing to
       * wait for when reduced motion is on or the card is already home,
       * and `animationend` would never fire in those cases, so the check
       * is on whether one is actually running.
       */
      const settle = (): void => {
        // The PANEL, not the row: while the report form has borrowed the
        // card's body the row is detached but not gone, and Cancel puts it
        // back. Bailing on the row left it hidden for good.
        if (!panel.isConnected) return;
        /*
         * The corrected sentence goes with the row, not before it. It can
         * wrap from one line to two — the other 23px of the measured
         * 259 → 282 → 353 — and correcting the text while the card is
         * still rising moves the card for the same reason the row does.
         */
        showStats(bumpsToShow(duck.bumps, res.bumpers));
        bumpers.hidden = false;
      };
      const running = panel.getAnimations?.().filter((a) => a.playState === "running") ?? [];
      if (running.length) {
        void Promise.all(running.map((a) => a.finished.catch(() => {}))).then(settle);
      } else {
        settle();
      }
    },
    // A card that opens without this row is still a card.
    () => {},
  );

  const actions = el("div", "p-actions");

  /**
   * Bump.
   *
   * A bump is a thing one duck does to another, so it needs a duck of your
   * own — "Make a duck to bump" is the shape of the feature, not a nag. The
   * server refuses an unauthenticated sender, which is what stops anyone
   * spending a stranger's ten unreturned bumps for them.
   */
  /*
   * ══ YOU CANNOT BUMP YOURSELF ══
   * The guard here was `mine !== duck.id`, comparing an EDIT KEY to a DUCK
   * ID. Two different namespaces, so it was always true and never once
   * fired: your own duck's card offered a Bump button like anybody
   * else's.
   *
   * Pressing it made the round trip, and the server correctly refused with
   * `reason: "self"` — as a 409, which is also the status the ten-bump cap
   * uses. The client maps every 409 to the cap message, so bumping your
   * own duck answered "bump them back first". Advice that cannot be taken,
   * about a person who is you.
   *
   * `duck.mine` is the fact rather than a guess at it: the pond sets it
   * from the edit key when it resolves which duck is yours, and it is the
   * same flag that puts the YOU tag on the water.
   */
  const mine = recallEditKey();
  if (duck.mine) {
    /*
     * The bump slot says whose duck this is instead of offering an action
     * that cannot happen. A spent button rather than a sentence, matching
     * "Make a duck to bump" below — the same shape for the same idea,
     * which is a control standing where a control belongs, explaining why
     * it is not one.
     *
     * Everything else on the card stays. Seeing who bumped YOU is the most
     * interesting thing your own duck's card has to show.
     */
    const yours = button("p-card-btn", t("code.07"), () => {});
    yours.disabled = true;
    actions.append(yours);
  } else if (mine) {
    const bump = button("p-btn", t("pond.38").split(" ·")[0]!, () => {
      bump.disabled = true;
      void api.bump(mine, duck.id).then(
        (res) => {
          /*
           * ══ THE NUMBER FIRST, THEN THE CROSSING ══
           * Your duck swims over and knocks theirs — that is the whole
           * reason this is called a bump: a counter going up is a like,
           * and two ducks touching is a bump.
           *
           * But the card used to close on the same tick the count changed,
           * so the number went up and vanished in the same frame. Reported
           * as the counter not working at all, which is exactly what it
           * looked like.
           *
           * So: show the new count and the tick, hold long enough to read
           * them, and only then get out of the way — and start the
           * crossing AFTER the card has gone, so the whole journey is
           * watched rather than half of it happening behind a panel.
           */
          showStats(res.bumps);
          bump.textContent = "✓";
          window.setTimeout(() => {
            if (!panel.isConnected) return;
            dismiss();
            // A bumper that is not in the pond right now cannot swim: the
            // splash says the bump landed anyway.
            if (!view.bumpDuck(res.from, duck.id)) view.splash(duck.wx, duck.wy);
          }, BUMP_READ_MS);
        },
        (err: unknown) => {
          // 409 is the ten-unreturned cap, which is a real answer rather
          // than a failure: bump them back to free a slot.
          /*
           * 409 covers two different answers — the ten-unreturned cap and
           * a self-bump — so the reason decides the words, and the server
           * now sends it as `error` where ApiError picks it up.
           *
           * The card no longer offers Bump on your own duck, but this is
           * still reachable: `duck.mine` arrives from an async lookup, so a
           * card opened in the first moments after load does not know yet.
           */
          const why = err instanceof ApiError && err.status === 409 ? err.message : "";
          bump.textContent =
            why === "self" ? t("code.07")
              : why ? t("live.capped")
                : t("live.error");
        },
      );
    });
    actions.append(bump);
  } else if (!mine) {
    // Not a nag: a bump is a thing one duck does to another, so it needs a
    // duck. Shown as a spent button rather than a sentence, which is what
    // the prototype does and what makes the shape of it obvious.
    const needsDuck = button("p-card-btn", t("code.03"), () => {});
    needsDuck.disabled = true;
    actions.append(needsDuck);
  }

  /*
   * Reporting is for somebody else's duck. On your own it offered to raise
   * a complaint about yourself, which is noise at best — and the way to
   * remove your own duck is your private link, which actually does it.
   */
  if (!duck.mine) {
    actions.append(button("p-card-btn p-card-btn-danger", t("pond.39"), () => {
      reportSheet(card, duck.id, { onClose: dismiss });
      // The button that had focus has just been swapped out; keep the
      // keyboard inside the card rather than back at the top of the page.
      panel.focus({ preventScroll: true });
    }));
  }
  card.append(actions);

  // A corner ✕ as well as the foot button. Closing a card you opened by
  // accident should not need a journey to the bottom of it.
  const close = button("p-card-x", "✕", dismiss, t("pond.23"));
  card.append(close);

  panel.append(ditherEdge(), card);
  root.append(scrim, panel);
  dialog = openDialog(panel, {
    label: t("live.sr.duck", {
      name: duck.name || t("live.sr.anon"),
      fortune: fortuneTitle(duck.fortune),
    }),
    onClose: () => {
      panel.remove();
      scrim.remove();
      // The list is rebuilt by every poll, so the button that opened this
      // card may be a different node by now. Same duck, same place.
      if (fromList && !from.isConnected) {
        document
          .querySelector<HTMLElement>(`.p-sr-btn[data-duck="${CSS.escape(duck.id)}"]`)
          ?.focus({ preventScroll: true });
      }
    },
  });

  /*
   * Move the camera only once the card is in the DOM and has a height —
   * the duck is centred in the water the card LEAVES, and that space
   * cannot be known before the card exists.
   */
  view.lookAtAbove(duck.id, window.innerHeight - panel.getBoundingClientRect().top);
}
