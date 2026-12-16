/**
 * The client entry point.
 *
 * Bundled to `public/main.js` by `npm run build:client`, and the output is
 * COMMITTED — `public/` is served verbatim by the CDN and nothing builds at
 * deploy time. See tools/build-client.mjs for why that invariant matters.
 *
 * The server renders the shell and hands over a bootstrap block naming
 * which view to open. There is no router: the pond is one page, and the
 * screens are states of it. That is the whole reason the camera can glide
 * from a duck card back to the water rather than navigating.
 */

import { adoptLinkKey } from "./core/my-duck.js";
import {
  cardSetup, claimIsFresh, claimIsSpent, rememberClaimAttempt, resolveClaim,
  type ClaimResult,
} from "./flows/keeper.js";
import { pondScreen, type Bootstrap } from "./flows/pond-screen.js";
import { button, el, sheet as makeSheet } from "./ui/dom.js";
import { notice } from "./ui/notice.js";
import { setLang, t, type Lang } from "./ui/strings.js";

function boot(): Bootstrap {
  const block = document.getElementById("pond-bootstrap");
  if (!block?.textContent) return {};
  try {
    return JSON.parse(block.textContent) as Bootstrap;
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  const b = boot();
  const pondRoot = document.getElementById("pond")!;
  setLang((document.documentElement.lang as Lang) || "en");

  /*
   * `/e/<key>` is the private link — the only credential a duck has, and
   * the whole reason coming back is worth doing.
   *
   * ══ THE LINK ANSWERS "WHOSE DUCK IS THIS BROWSER HOLDING" ══
   * The key used to be an argument to one screen, remembered only by the
   * release flow. So a private link opened anywhere else (texted to
   * yourself, opened on a laptop, after clearing Safari) told the pond
   * nothing: no say button, no settings, no bumping. Reported exactly that
   * way: "I can't bump other ducks or chat or jump to settings once I'm at
   * the pond."
   *
   * ══ CHECKED, THEN REMEMBERED ══
   * The fix for that saved the key on sight, before anybody had asked
   * whether it opened a duck. A mistyped or long-dead link then replaced a
   * key that worked, and the bar offered say and settings for a duck that
   * was not there. `adoptLinkKey` asks first: see my-duck.ts for the three
   * answers and what each does to the saved key. The pond is built while
   * that question is still out, and waits for it only before the bar.
   *
   * And the destination is the pond, not the settings form. The link is
   * the way back to the PLACE; settings is something you do once you are
   * there, and it is one tap away on the gear. Landing inside a form was
   * answering "take me back to my duck" with a page of fields.
   */
  if (b.view === "edit" && b.editKey) {
    const link = adoptLinkKey(b.editKey);
    const { overlay } = await pondScreen(pondRoot, { view: "pond", link });
    const held = await link;
    if (held.dead) {
      // Out of the address bar, so a reload is a pond and not this again.
      history.replaceState(null, "", "/");
      notice(overlay, t("live.nolink"), t("live.nolink.body"));
    } else if (held.unchecked) {
      // No answer about this link. Say so rather than open a pond that
      // looks as though it worked; the address stays, so a reload asks
      // again.
      notice(overlay, t("live.mine.offline"), t("live.mine.offline.body"));
    }
    return;
  }

  /*
   * ══ RESOLVE THE TAP BEFORE RENDERING IT ══
   * This ran AFTER `pondScreen`, and the order was the bug David kept
   * seeing: the arrival gate asks `claimIsFresh`, and freshness is only
   * recorded once a claim has been attempted. So the first tap of an
   * already-spent armed card looked fresh, the arrival was suppressed,
   * the claim then failed, and he landed on the pond with a Decorate it
   * button instead of his fortune. Every browser lost its first tap that
   * way, which is exactly the tap that matters.
   *
   * So the network half happens first, and the URL is left intact for
   * `pondScreen` to read. By the time the arrival gate asks, the answer
   * is true.
   */
  const url = new URL(location.href);
  let outcome: ClaimResult = { kind: "none" };
  if (claimIsFresh(url)) {
    outcome = await resolveClaim(url);
    /*
     * ══ REMEMBERED AFTER THE ANSWER, NOT BEFORE THE QUESTION ══
     * This wrote the counter first, which buried claims that had never
     * happened: lose the network on the way out, or close the tab
     * mid-flight, and the browser recorded a counter the server had never
     * seen. The card was then unclaimable from that browser until its
     * storage was cleared — for a claim nobody had made.
     *
     * `resolveClaim` returns "refused" for a network failure as well as
     * for a real refusal, so only the answers that prove the server
     * actually decided something are recorded.
     *
     * ══ AND A QUESTION IS NOT AN ANSWER ══
     * `takeover` is excluded, and it is the one that was wrong. The
     * server is explicit that asking spends nothing — "the counter is NOT
     * spent, no epoch is touched" — precisely so somebody who decides not
     * to take a card over has lost nothing and their card is still armed.
     * Recording it here contradicted that from the other side: the server
     * kept the gesture live, and this browser wrote it off. The card was
     * then genuinely claimable by everyone EXCEPT the person holding it,
     * and the symptom is silence — no question, no refusal, no setup,
     * just the pond, which is indistinguishable from four blows that
     * never registered.
     *
     * One belief, two copies, only one updated. Again.
     *
     * So the counter is recorded where an answer actually exists: on
     * decline, and on both outcomes of confirm. A question that is never
     * answered — the tab is closed, the phone locks — stays fresh, which
     * is correct: nothing happened, so nothing was spent.
     */
    if (claimIsSpent(outcome.kind)) rememberClaimAttempt(url);
  }

  /*
   * ══ A COIN BEATS A QUESTION ══
   * The tap has been resolved, so the pond is told what it was rather
   * than left to work it out.
   *
   * And a fortune is never interrupted. David inserted a coin, tapped,
   * and was asked whether he wanted to take over a card — instead of
   * being given the fortune he had just paid for. The armed tag is why:
   * `&g=` is never cleared, so a card that was set up months ago still
   * looks like it is claiming on every single tap.
   *
   * An armed tap deals no fortune — the firmware makes sure of it — so a
   * tap that DID deal one is somebody playing, not somebody setting a
   * card up. Their coin wins, and the question is simply not asked.
   */
  const dealt = Number(url.searchParams.get("d") ?? 0) >= 1;
  const asking = outcome.kind === "takeover" && !dealt;
  const pond = await pondScreen(pondRoot, {
    ...b,
    arrive: !(outcome.kind === "claimed" || asking),
  });

  if (url.searchParams.has("t")) {
    // The credential comes out of the URL on every tap that carries one,
    // claim or not: a shared or bookmarked link should never carry a
    // signature around.
    history.replaceState(null, "", url.pathname);
  }

  const root = pond.overlay;

  /*
   * `/d/<name>` for a duck that is not there. The server has always said
   * so (a 404, and `missing` in the bootstrap) and this file never read
   * it: the link opened an ordinary pond, as though it had worked and the
   * duck were somewhere in it.
   */
  if (b.missing && !root.hasChildNodes()) {
    history.replaceState(null, "", "/");
    notice(root, t("live.noduck"), t("live.noduck.body"));
    return;
  }

  if (outcome.kind === "claimed") {
    cardSetup({ root, onDone: () => root.replaceChildren() });
    return;
  }

  /*
   * ══ SOMEBODY ELSE KEEPS THIS CARD ══
   * Four blows cannot say who is holding the card, so the server does not
   * guess: it names the keeper and waits. Taking a card over is a real
   * thing to want — it is what the gesture is FOR — and it is also what
   * happens by accident when a keeper blows on their own card, which is
   * how David lost his own settings twice.
   *
   * Nothing has been spent. Leaving it alone costs nothing and the card
   * is still armed.
   */
  if (asking && outcome.kind === "takeover") {
    const who = outcome.keeper;
    const { root: sheetRoot, body } = makeSheet(true);
    body.append(
      el("p", "p-title", who ? t("live.claim.held", { keeper: who }) : t("keeper.31")),
      el("p", "p-body", t("keeper.32")),
    );
    const actions = el("div", "p-actions");
    actions.append(
      button("p-btn", t("keeper.33"), () => {
        void resolveClaim(url, true).then((r) => {
          // Answered, so now it is spent — whichever way it went. A
          // confirm that succeeded burnt the counter on the server; one
          // that was refused proves the server had already retired it.
          // Neither is worth asking again, and this path recorded
          // nothing at all before.
          if (claimIsSpent(r.kind)) rememberClaimAttempt(url);
          root.replaceChildren();
          if (r.kind === "claimed") {
            cardSetup({ root, onDone: () => root.replaceChildren() });
            return;
          }
          // Somebody got there first, or the gesture went stale between
          // the question and the answer. The tap is still a tap.
          pond.startRelease();
        });
      }),
      /*
       * Back to the pond. The question is only ever asked on a tap that
       * dealt no fortune, so there is nothing waiting to be decorated —
       * and somebody who has just declined to take a card over wants to
       * be put down, not moved on.
       */
      button("p-btn p-btn-quiet", t("keeper.34"), () => {
        /*
         * Declining IS an answer, so it is recorded here rather than at
         * the moment the question went up. Same counter, asked once. The
         * card stays armed and the server still holds the gesture — so
         * the card is not lost, it simply stops interrogating somebody
         * who has already said no.
         *
         * Blowing four times again is the way back to it. Note that on a
         * card still inside its five-minute setup window those four
         * blows RETIRE the claim instead (firmware `claim_setup_wait`) —
         * the coin has to come out and go back in first.
         */
        rememberClaimAttempt(url);
        root.replaceChildren();
      }),
    );
    body.append(actions);
    root.append(sheetRoot);
    return;
  }

  /*
   * A refusal only speaks up when there is nothing else to do. If this tap
   * also dealt a coin the person came to make a duck, and an apology about
   * card setup on top of the arrival is an error message standing in front
   * of the thing they actually wanted.
   */
  if (outcome.kind === "refused" && Number(url.searchParams.get("d") ?? 0) < 1) {
      /*
       * ══ A REFUSED CLAIM USED TO SAY NOTHING AT ALL ══
       * The server refuses four different ways — no secret, unknown card,
       * bad token, counter already used — and deliberately returns the
       * same opaque 403 for all of them, so that somebody walking the
       * counter space learns nothing. Right.
       *
       * But the CLIENT then swallowed that too, and the result was a card
       * you had just blown into four times opening an ordinary pond, with
       * no hint that anything had been refused. Indistinguishable from the
       * gesture not having worked — which is exactly how it was reported.
       *
       * So it says so. Still without distinguishing the four, because
       * that distinction is the thing being protected: the sentence names
       * the two causes a person can actually act on and tells them the
       * one thing to try.
       */
      /*
       * ══ NAME THE CARD ══
       * "this card is not one the pond knows" is true and useless. The
       * serial is stamped on the card in somebody's hand, so printing it
       * gives away nothing and turns a vague refusal into something they
       * can act on — or quote to whoever keeps the pond.
       *
       * It diagnosed its own first real failure: a newly flashed card,
       * refused because it had never been recorded, and the only way to
       * find out was a database query.
       */
      const serial = url.searchParams.get("c");
      notice(
        root,
        t("live.claim.no"),
        t("live.claim.no.body"),
        serial && /^[A-Za-z0-9]{6,12}$/.test(serial)
          ? t("live.claim.no.card", { serial })
          : undefined,
      );
  }
}

void main();
