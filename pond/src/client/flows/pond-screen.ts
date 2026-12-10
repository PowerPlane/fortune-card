/**
 * The pond screen: the water, and everything that floats on it.
 *
 * There is no router. The pond is one page and the other screens are states
 * of it, opened in an overlay while the water keeps moving underneath. That
 * is the whole reason the camera can glide from a duck card back to the
 * water rather than navigating.
 */

import { ApiError, api, loadDraft, recallEditKey, type SessionState } from "../core/api.js";
import { markMine, resolveSavedKey, within, type Held } from "../core/my-duck.js";
import { startPoller } from "../core/poller.js";
import type { PondDuck } from "../core/types.js";
import { PondView, SPLASH_TAP } from "../engine/pond-view.js";
import { watchSize } from "../engine/viewport.js";
import { el } from "../ui/dom.js";
import { openDuckCard } from "../ui/duck-card.js";
import { duckList } from "../ui/duck-list.js";
import { sayBubbles } from "../ui/say-bubbles.js";
import { t } from "../ui/strings.js";
import { whistle } from "../ui/whistle.js";
import { zoomControls } from "../ui/zoom-controls.js";
import { ARRIVAL_RETRY_MS, ARRIVAL_TRIES, closeCell, playArrival } from "./arrival.js";
import { pondBar } from "./pond-bar.js";
import { releaseFlow } from "./release-flow.js";

/** What a pond screen hands back to whoever opened it. */
export interface PondHandle {
  /** Start the release flow, if this tap has a fortune waiting. */
  startRelease(): void;
  /**
   * Where sheets and screens open over the water. Handed back so whoever
   * opened the pond can put something on it without knowing its class name.
   */
  overlay: HTMLElement;
}

export interface Bootstrap {
  view?: "pond" | "duck" | "edit";
  duck?: PondDuck;
  editKey?: string;
  missing?: string;
  /*
   * Set by the private-link route, not by the server: the answer, still on
   * its way, to "does this link open a duck". The pond payload is public
   * and cannot say which duck is yours; this can. Handed in as a promise
   * so the water does not wait for it. Absent on every other visit, where
   * the pond asks about the saved key itself.
   */
  link?: Promise<Held>;
  /*
   * Whether a tap with a live fortune should go straight into the flow.
   * False when a claim screen is about to open over the water — the
   * caller has resolved the tap and knows; the pond should not have to
   * guess from what happens to be in localStorage.
   */
  arrive?: boolean;
}

/**
 * Everything the pond screen has to undo before another screen replaces it.
 *
 * `pondScreen` used to run exactly once per page load, so leaking two
 * intervals and a resize listener cost nothing. It is re-entrant now —
 * "Just look around" and finishing a duck both come back to it — and
 * without this every round trip would leave another poller running against
 * a canvas that no longer exists.
 */
let teardown: (() => void) | null = null;

/**
 * The pond screen.
 *
 * Also the visitor state — someone who tapped a card with no coin in it
 * gets exactly this, minus the CTA. SCREENS.md is explicit that a visitor
 * still has something to do: they can put out fires.
 */
export async function pondScreen(root: HTMLElement, bootstrap: Bootstrap): Promise<PondHandle> {
  teardown?.();
  root.replaceChildren();

  const stage = el("div", "p-stage");
  const canvas = el("canvas", "p-canvas");
  stage.append(canvas);

  /*
   * The count in the corner, and the whistle behind it: tapping the count
   * lists who can be called, and calling a keeper gathers their ducks.
   */
  const flock = whistle({
    root,
    ducks: () => ducks,
    onCall: (keeper) => {
      view.gather(keeper === null ? null : (d) => d.keeper === keeper);
      /*
       * ══ THE FLOCK COMES TO YOU ══
       * `gather` rings the called ducks around the CAMERA, not around the
       * middle of the world — so whistling never needs to move the view, and
       * you are always already looking at what answered. The prototype
       * gathers at world centre and then flies the camera there, which is
       * the same intent by a longer route; this way nothing moves under you.
       *
       * Clearing IS the way home though: back to the middle at the pond's
       * own zoom. It is the only undo for a zoom and a pan, so somebody who
       * has wandered into a corner is never stranded there.
       */
      if (keeper === null) view.home();
    },
  });

  // The same pond as a list of buttons, for a screen reader or a keyboard.
  const srList = duckList({
    onOpen: (id) => {
      const placed = view.find(id);
      if (!placed) return;
      view.lookAt(id, true);
      openDuckCard(root, view, placed);
    },
    fallback: flock.count,
  });

  /*
   * And the water itself says nothing. Every duck in it is now in the
   * list above; leaving the canvas exposed as well would announce an
   * unlabelled graphic in the middle of the page that cannot be entered
   * or acted on — the accessibility equivalent of a locked door beside
   * the open one.
   */
  canvas.setAttribute("aria-hidden", "true");
  stage.append(srList.root);

  const hud = el("div", "p-hud");
  /*
   * The card's own mark, opposite the count. It is the only thing on the
   * water that leaves the pond, so it says where it goes before it is
   * tapped — pond.02 is the whole sentence, not a decoration.
   *
   * It reads "David's Pond" rather than the part number it started as.
   * BY-002 is what the card is called on a bill of materials; it is not
   * what the place is called, and the one piece of chrome floating on the
   * water should say whose pond somebody has wandered into.
   *
   * It goes to the portfolio rather than the lab: a stranger who taps the
   * only words on the water is asking who made this, and that is a person
   * before it is a part number.
   */
  const mark = el("a", "p-mark", t("pond.41"));
  mark.href = "https://www.davidyang.work";
  mark.target = "_blank";
  mark.rel = "noopener noreferrer";
  mark.setAttribute("aria-label", t("pond.02"));

  hud.append(flock.count, mark);

  // Where you are. Small, permanent, and the only place the address is
  // written down for somebody who wants to type it in later.
  const wordmark = el("p", "p-wordmark", "ducky.davidyang.work");

  /*
   * Where the making screens render.
   *
   * They sit OVER the water rather than replacing it, so the pond keeps
   * moving behind every sheet. That is what makes decorating feel like
   * making something for a specific place — and it is why nothing below
   * ever calls `replaceChildren` on the root itself.
   */
  const overlay = el("div", "p-overlay");

  /*
   * The bar along the bottom. Built here and filled by `bar.sync()` once
   * the pond has answered. Everything it is handed is a function, so
   * nothing further down has to exist yet when this line runs.
   */
  const bar = pondBar({
    overlay,
    release: (session) => beginRelease(session),
    pause: () => pausePolling(),
    resume: () => resumePolling(),
    refresh: () => void refresh(),
  });

  /*
   * ══ THE POND'S LIST BELONGS TO THE POND ══
   * The screen-reader duck list lives in the stage, and the stage stays in
   * the document when a flow screen opens over it. So on the studio, sign,
   * contact, keep and settings screens, a keyboard user tabbed through
   * every duck in the pond — invisible, underneath, thirteen of them, or a
   * hundred once the cards are out — before reaching the Next button in
   * front of them. Pressing one moved a camera they could not see.
   *
   * Measured on the studio: 13 of the first 18 tab stops.
   *
   * `hidden`, deliberately, and it is the same reasoning that ruled it out
   * for the list itself: it removes an element from the accessibility tree
   * AND the tab order. Wrong when the pond is the screen and the ducks
   * must be reachable; exactly right when the pond is not the screen and
   * they must not be.
   *
   * A MutationObserver rather than a line in each opener, for the reason
   * the orbit's teardown gives: a rule enforced in one place cannot be
   * forgotten by the next person to add a screen.
   */
  const gateSrList = (): void => {
    srList.root.hidden = overlay.children.length > 0;
  };
  new MutationObserver(gateSrList).observe(overlay, { childList: true });
  // And once now, so a page that arrives straight onto a flow screen —
  // a card tapped with a claim in the URL opens card setup — starts in
  // the right state rather than one mutation behind it.
  gateSrList();

  const bubbles = sayBubbles((id) => view.screenOf(id));

  const view = new PondView({
    canvas,
    onTapDuck: (d) => openDuckCard(root, view, d),
    /*
     * The pond has already shown the steam; this tells the server, which
     * credits whoever got there first. A failure changes nothing on
     * screen — the fire is out either way, and the next poll is the truth.
     */
    onDouseDuck: (d) => void api.extinguish(d.id).catch(() => {}),
    onTapWater: (wx, wy) => view.splash(wx, wy, SPLASH_TAP),
    onDraw: () => bubbles.position(),
  });

  const zoom = zoomControls(view.camera);

  root.append(stage, bubbles.root, hud, zoom.root, bar.root, wordmark, overlay);

  // A handle for looking at the real thing in a real browser. The pond is
  // canvas, so nothing about its state is visible in the DOM inspector —
  // and reasoning about geometry instead of measuring it has already cost
  // two wrong fixes.
  //
  // NOT `window.pond`: an element with id="pond" already claims that name
  // through the legacy named-access behaviour, so the assignment silently
  // did nothing and the handle read back as an HTMLDivElement.
  (window as unknown as { __pond?: unknown }).__pond = view;

  const fit = () => view.resize();
  fit();
  /*
   * ══ THE TEARDOWN WAS THROWN AWAY ══
   * `watchSize` returns one, and it was discarded — while the teardown
   * below removed a plain `resize` listener that had never been added.
   * So the ResizeObserver, the visualViewport listeners and the DPR
   * media query all outlived the pond screen, every one of them holding a
   * closure over a canvas that was gone. Two mistakes cancelling out into
   * something that looked tidy. Codex found it.
   */
  const unwatchSize = watchSize(canvas, fit);
  view.start();
  zoom.sync();
  // A pinch changes the zoom without touching a button, so the buttons have
  // to notice. Cheap, and only while something is happening.
  const zoomPoll = window.setInterval(zoom.sync, 500);

  root.append(flock.pill, flock.sheet);

  // ── the pond itself ───────────────────────────────────────────────────
  let ducks: PondDuck[] = [];

  /**
   * Watch your own duck come down.
   *
   * ══ THE ONE ANIMATION THAT MUST NOT BE MISSED ══
   * The duck enters with its fortune's own arrival — SCREENS.md § 06 — and
   * the camera goes to meet it. This is the moment the whole flow is for.
   *
   * It used to be one refresh and `if (duck) arrive(duck)`, which silently
   * did nothing whenever the duck was not in that first response. The
   * server writes it and the poll reads it back over two round trips, so
   * losing that race costs the person the only time they will ever see
   * their own duck arrive — and it fails SILENTLY, which is why it went
   * unnoticed until somebody said "I don't see any arrival animation".
   *
   * So it asks again. A few short retries cover a slow write far better
   * than one attempt, and if the pond still has not heard of it, the
   * camera at least goes to where it will be — rather than the flow
   * ending on nothing at all.
   */
  /**
   * True once this pond screen has been torn down.
   *
   * ══ AN AWAIT IS A PLACE THE SCREEN CAN VANISH ══
   * The retry loop below awaits a fetch and then a timeout, up to several
   * times. Every one of those is a moment the person can leave — and the
   * loop had no way to find out. It would come back from a `refresh()`
   * that resolved after the view had stopped, snap the camera of a dead
   * PondView and start an arrival nobody would ever see, on a canvas
   * detached from the document.
   *
   * Found in review rather than on screen, because the symptom is a few
   * wasted frames and a fetch nobody reads: invisible until it is not.
   */
  let gone = false;

  /** How much of the screen a card in the overlay is covering, in CSS px. */
  function coveredCss(): number {
    const cover = overlay.querySelector<HTMLElement>(".p-screen, .p-view");
    if (!cover) return 0;
    return Math.max(0, window.innerHeight - cover.getBoundingClientRect().top);
  }

  async function arriveWhenItLands(id: string): Promise<void> {
    for (let attempt = 0; attempt < ARRIVAL_TRIES; attempt++) {
      await refresh();
      // Checked after every await, not just at the top: the screen can go
      // during the fetch as easily as during the wait.
      if (gone) return;
      const duck = view.find(id);
      if (duck) {
        /*
         * ══ FRAME IT, THEN DROP IT ══
         * The camera used to GLIDE to the duck while the duck was falling,
         * so two things moved at once and neither could be watched: you
         * cannot follow something coming down while the ground slides
         * underneath it. Reported as exactly that — "it feels weird".
         *
         * The prototype settled this and wrote down why: frame the landing
         * spot before the duck falls, with no camera animation at all, and
         * let it fall into an already-close view. The drop IS the motion;
         * the camera does not need to be.
         *
         * A snap rather than a glide is free here: the keep screen is
         * closing over the water in the same instant, so there is nothing
         * on screen to jump.
         */
        /*
         * ══ FRAME THE CLEAR WATER, NOT THE SCREEN ══
         * `snap({x: duck.wx, y: duck.wy})` centred the duck on the SCREEN,
         * and the keep card covers the bottom half of the screen — so the
         * one moment the whole flow builds to happened on the card's top
         * edge, where it could barely be seen.
         *
         * `focusClear` already knew how to do this: it is what the fortune
         * arrival uses to close in on the water a sheet is about to leave.
         * It also accounts for the tag above a duck and picks the closest
         * zoom rung that still leaves room to look — both of which the
         * hand-rolled version here did not. Reusing it, rather than owning
         * a second copy of the same arithmetic, is the whole lesson of the
         * `?t=` bug two commits ago.
         *
         * Zero milliseconds, deliberately: frame the spot BEFORE the duck
         * falls. You cannot watch something come down while the ground
         * slides underneath it.
         */
        const covered = coveredCss();
        // One duck is yours at a time. If this browser already had one,
        // the tag leaves it now rather than at the next poll, which is
        // paused for as long as the keep card is up.
        if (mineId && mineId !== duck.id) {
          const before = view.find(mineId);
          if (before) before.mine = false;
        }
        mineId = duck.id;
        duck.mine = true;
        /*
         * ══ THIS SCREEN FRAMES IT ITSELF ══
         * `dropIn` schedules a `lookAt` a beat after any duck lands, and
         * `lookAt` defaults to HOME_CELL — so it zoomed straight back out
         * and re-centred on the SCREEN, undoing the framing below and
         * putting the duck back on the card's edge. Measured: the camera
         * reached cell 8 and then glided to 4 over 1.1s while the keep
         * card was still up, which is why the pull-back on Done looked
         * like it did nothing. There was nothing left to pull back from.
         *
         * `selfDirected` is the flag that already exists to say "leave
         * this one alone, the screen has its own schedule" — the fortune
         * arrival sets it for the same reason. The released duck needs it
         * too, and not setting it was the whole bug.
         */
        duck.selfDirected = true;
        view.camera.snap({ x: duck.wx, y: duck.wy });
        view.focusClear(duck.id, closeCell(view, covered), covered, 0);
        view.arrive(duck);
        return;
      }
      await new Promise((r) => setTimeout(r, ARRIVAL_RETRY_MS));
      if (gone) return;
    }
    // It is in the pond somewhere; the next poll will place it.
    console.warn("[pond] released duck has not appeared yet:", id);
  }

  /*
   * Which duck in the water is this browser's, if any.
   *
   * Resolved once, from the saved key, and then applied on every refresh —
   * `setDucks` replaces the list each poll, so a flag written once would
   * last exactly twenty seconds. The pond payload is public and cannot say
   * which duck is yours; only the key can, so it is asked once and
   * remembered here.
   *
   * The question goes out NOW, alongside the first pond request, rather
   * than after it: the bar below waits for the answer, and it should not
   * wait for two round trips in a row.
   */
  let mineId: string | null = null;
  const holding: Promise<Held> = bootstrap.link
    // A link that opened nothing does not mean this browser has no duck:
    // a key saved earlier is still worth asking about.
    ? bootstrap.link.then((held) => (held.id || !held.key ? held : resolveSavedKey()))
    : resolveSavedKey();

  const refresh = async (): Promise<void> => {
    try {
      const res = await api.pond();
      ducks = res.ducks;
      // The tag over your own duck — drawTag already knows how to draw
      // it; nothing had ever told it which duck to draw it over. Every
      // list is stamped, and the stamp is exact: see `markMine`.
      markMine(ducks, mineId);
      view.setDucks(ducks);
      bubbles.sync(ducks);
      flock.sync();
      srList.sync(ducks);
    } catch (err) {
      flock.count.textContent =
        err instanceof ApiError && err.status === 0 ? t("live.offline") : t("live.error");
    }
  };
  await refresh();

  /*
   * Polling pauses while a sheet covers the water — there is nothing on
   * screen for a refresh to update, and a duck arriving mid-decoration
   * would move the water under the sheet for no reason. It also sits out
   * any tick that lands while the tab is hidden; see poller.ts.
   *
   * Declared HERE, before anything that can pause it. It used to be a
   * `let` near the bottom of this function, and the first tap of a real
   * card reached `pausePolling` before that line had run.
   */
  const poller = startPoller(() => void refresh(), 20_000, document);
  const pausePolling = (): void => poller.pause();
  const resumePolling = (): void => poller.resume();

  /*
   * Which duck is yours: mark it, and on a visit by private link put the
   * camera on it. "Knowing which duck you are" is the thing the link is
   * for, and a pond that opens on the same view as everybody else's does
   * not say it.
   *
   * ══ ANSWERED BEFORE THE BAR IS BUILT, IF IT ANSWERS SOON ══
   * The bar offers "say something" and "your duck settings" to whoever
   * holds a key. A key whose duck has been taken out is not a duck, and
   * `resolveSavedKey` forgets it on exactly that answer, so the bar is
   * better built after it: the key it reads is then one the pond has
   * vouched for.
   *
   * But not at any price. On a weak connection the pond can answer and
   * this lookup stall, and the bar (and the fortune of a card just tapped,
   * which starts after it) would wait with it, possibly for ever. So it
   * gets a moment, and then the bar is built on the saved key as it
   * stands. When the answer does come it is applied then, and the bar
   * rebuilt only if the key turned out to be dead.
   */
  {
    const keyBefore = recallEditKey();
    const apply = (held: Held, onTime: boolean): void => {
      // A duck released while this was still out is the newer truth.
      if (gone || mineId !== null) return;
      if (held.id) {
        mineId = held.id;
        markMine(ducks, mineId);
        view.setDucks(ducks);
        srList.sync(ducks);
        // Only on arrival. A camera that jumps seconds later, under
        // somebody already looking around, is worse than no framing.
        if (onTime && bootstrap.link) {
          const found = view.find(held.id);
          if (found) view.camera.snap({ x: found.wx, y: found.wy });
        }
      }
      if (!onTime && recallEditKey() !== keyBefore) void bar.sync();
    };
    const soon = await within(holding, 1500);
    if (soon) apply(soon, true);
    else void holding.then((late) => apply(late, false), () => {});
  }

  /**
   * Start the release flow: arrival, studio, sign, contact, keep.
   *
   * Its own function because there are two ways in now. The bar is one.
   * The other is simply having tapped a card — see `pondScreen`'s tail.
   */
  /*
   * ══ ONE RELEASE AT A TIME ══
   * Two ways in now — the bar and a fresh tap — and the bar's button can
   * be double-activated (an impatient tap, a keyboard repeat). Either
   * would build a second flow over the same overlay and start a second set
   * of arrival timers on one duck. Cleared when the flow hands back, so a
   * person who browses away and returns can start again.
   */
  let releasing = false;

  function beginRelease(session: SessionState): void {
    if (releasing) return;
    releasing = true;
      // The pollers stop; the WATER DOES NOT. A pond that freezes the
      // moment you start decorating stops being a place you are making
      // something for.
      pausePolling();
      /*
       * ══ NOBODY IS BEING WHISTLED FOR DURING AN ARRIVAL ══
       * A filter left up from before treats the arrival's preview duck as
       * uncalled — it has no keeper, because it does not exist yet — and
       * shoves it out of frame while it is still falling. The whistle
       * belongs to browsing the pond, and this is not that.
       */
      flock.call(null);
      releaseFlow({
        root: overlay,
        fortune: session.fortune ?? 1,
        playArrival: (fortune, tint, sheet, onSheet) => playArrival(view, fortune, tint, sheet, onSheet),
        // The keeper of the card that was TAPPED — from the session, which
        // knows the card. It used to be inferred from the ducks on screen,
        // which quietly stopped working the moment the pond held ducks from
        // two different keepers: the inference gave up and returned null, so
        // the option to share with a keeper never appeared at all.
        keeper: session.keeper ?? null,
        onBrowse: () => {
          releasing = false;
          overlay.replaceChildren();
          resumePolling();
          void bar.sync();
        },
        /*
         * The duck is in. It goes into the water NOW, behind the card that
         * says so — the card covers the bottom and the water above it is
         * clear, so the whole arrival is watched while somebody is reading
         * their private link.
         *
         * Polling stays paused: a refresh mid-arrival is the one thing
         * that can replace a duck in mid-air, and there is nothing to poll
         * for while a card is up anyway.
         */
        onReleased: (made) => { void arriveWhenItLands(made.id); },
        onDone: () => {
          /*
           * ══ THE PULL-BACK BELONGS TO "DONE" ══
           * The camera is close in on one duck behind a card. Widening
           * while the card is still up would zoom out from a landing
           * somebody is in the middle of watching; widening never would
           * leave them staring at one duck with no pond around it.
           *
           * So it happens here, on the tap that says they have finished
           * reading. `pullBackTo` rather than `home`, because home also
           * travels to the middle of the world — the duck would slide
           * away at the exact moment they were free to look at it.
           */
          releasing = false;
          overlay.replaceChildren();
          if (mineId) view.pullBackTo(mineId);
          resumePolling();
          void bar.sync();
        },
      });
  }

  const session = await bar.sync();

  // Arrival zoom: land at arm's length from your own duck rather than
  // somewhere out there.
  if (bootstrap.duck) view.lookAt(bootstrap.duck.id, true);

  /*
   * ══ A TAP LANDS ON THE FORTUNE, NOT ON A BUTTON TO SEE IT ══
   * The card has just spent several seconds revealing a fortune in LEDs.
   * Landing on the pond with "Decorate it" in the bar puts a decision in
   * the middle of that moment and asks somebody to opt in to the thing
   * they already did — the reveal happens twice, once in your hand and
   * once behind a button.
   *
   * The prototype had this right and this file has admitted it all along,
   * a few hundred lines up: "the prototype reaches the pond AFTER the
   * arrival, so its CTA is always a resume. Here the pond is the default
   * screen." The pond is where you end up once your duck is in, which is
   * exactly where `onDone` already leaves you.
   *
   * Three conditions, and all three are the point:
   *
   *   a fresh `?d=`  — the signal for "a card was just tapped", as
   *                    opposed to a reload, a bookmark, or somebody who
   *                    walked here. It is dropped from the URL below so
   *                    the second look at the same page is a pond.
   *   not a claim    — an ARMED card is going to Card setup instead.
   *
   *                    This has been wrong twice, in the same direction.
   *                    First it tested for `?t=`, which every tag carries
   *                    armed or not, so it was always true and the
   *                    arrival never played on real hardware at all.
   *                    Then it tested `isClaimUrl`, which is a counter
   *                    above zero — and an armed tag STAYS armed: `&g=`
   *                    is written once and never cleared, so a card that
   *                    has ever been blown on reads as claiming for the
   *                    rest of its life. David set his card up, and from
   *                    then on every tap landed on the pond with a
   *                    Decorate it button instead of on his fortune.
   *
   *                    Then it tested `claimIsFresh`, which is storage —
   *                    "has this browser tried this counter" — and storage
   *                    is a record of what happened, not a statement of
   *                    what this tap IS. It is also written a few lines
   *                    before it is read, which made the answer depend on
   *                    the order two things happened in.
   *
   *                    So the caller decides. It has already resolved the
   *                    tap by the time this runs and knows exactly which
   *                    of the four things it was; `arrive` is that answer,
   *                    said out loud, and the only remaining question here
   *                    is whether there is a fortune to arrive with.
   *   no draft       — somebody three screens deep with a half-decorated
   *                    duck is RESUMING. Throwing them back to the
   *                    fortune they already saw would lose their place,
   *                    so they get the pond and a bar that says "keep
   *                    decorating".
   */
  const tapped = new URL(location.href);
  if (
    tapped.searchParams.has("d") &&
    bootstrap.arrive !== false &&
    session?.active && !session.spent &&
    loadDraft() === null
  ) {
    // Spent. Taking it out means a reload is a pond rather than the same
    // fortune announced a second time.
    tapped.searchParams.delete("d");
    history.replaceState(null, "", tapped.pathname + tapped.search + tapped.hash);
    beginRelease(session);
  }

  teardown = () => {
    // Before anything is stopped, so a loop waking mid-teardown sees it.
    gone = true;
    clearInterval(zoomPoll);
    poller.stop();
    unwatchSize();
    view.stop();
    teardown = null;
  };

  /*
   * ══ A DECLINED TAKEOVER STILL HAS A COIN IN IT ══
   * Somebody taps a card that is already somebody else's, says "leave it
   * as it is", and is left holding an unspent fortune with nothing
   * happening. The arrival was suppressed because a claim screen was
   * about to open; once they decline, this tap turns out to have been an
   * ordinary one after all.
   *
   * Handed back rather than triggered from outside, because starting the
   * flow needs the session this screen already fetched and the guards
   * that stop two flows opening over one duck.
   */
  return {
    startRelease(): void {
      if (session?.active && !session.spent && loadDraft() === null) {
        beginRelease(session);
      }
    },
    overlay,
  };
}
