/**
 * Keeping a card: claiming it, setting it up, and handing it on.
 */

import {
  claimCard, claimFromSession, endTenure, epochForEditKey, keeperState,
  linkClaimerDuck, saveKeeper,
} from "../keeper.js";
import { loadSession, readSessionCookie } from "../session.js";
import { badRequest, json, notFound, safeToken } from "../util.js";
import { readJson, type Routes } from "./context.js";

/**
 * The keeper's cookie, if this browser holds one.
 *
 * The epoch id IS the credential for Card setup, the same way an edit key
 * is for a duck. It lives in a cookie rather than the URL so it does not
 * end up in history or a Referer, and it lasts an hour.
 */
function keeperCookie(req: Request): string | undefined {
  return (req.headers.get("cookie") ?? "").match(
    /(?:^|;\s*)pond_keeper=([A-Za-z0-9]{8,32})/,
  )?.[1];
}

function keeperCookieFor(epochId: string): string {
  return [
    `pond_keeper=${epochId}`,
    "Path=/", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=3600",
  ].join("; ");
}

export const keeperRoutes: Routes = async (ctx) => {
  const { req, env, url, path, headers } = ctx;

  // ── claiming a card ─────────────────────────────────────────────────────
  //
  // Reached by tapping a card that was armed with four blows. The claim is
  // in the URL the card wrote, so this is a POST the client makes on
  // arrival rather than something anyone types.
  if (path === "/api/claim" && req.method === "POST") {
    const body = await readJson(req);
    const card = safeToken(typeof body?.card === "string" ? body.card : null, 12);
    const counter = typeof body?.counter === "number" ? body.counter : NaN;
    const token = typeof body?.token === "string" ? body.token : "";
    if (!card || !Number.isInteger(counter)) return badRequest("bad claim", headers);

    const claim = await claimCard(
      env, card, counter, token,
      typeof body?.editKey === "string" ? body.editKey : null,
      body?.confirm === true,
    );
    if ("error" in claim) {
      // Every refusal looks the same from outside. Distinguishing "bad
      // token" from "already used" would tell somebody walking the counter
      // space exactly how close they were.
      return json({ ok: false }, { status: 403, headers });
    }

    /*
     * Not a refusal — a question. Somebody keeps this card and the person
     * holding it has not proved they are that somebody, so nothing has
     * been decided and the counter is unspent. 200, because the request
     * was fine; the answer is simply "ask them first".
     *
     * The keeper's name is disclosed, and that is deliberate: it is
     * already public on every duck from this card, and a takeover screen
     * that will not say whose card it is cannot be reasoned about by the
     * person about to take it.
     */
    if ("takeover" in claim) {
      return json({ ok: false, takeover: true, keeper: claim.keeper }, { headers });
    }

    /*
     * If this browser already has a duck from this card, that duck becomes
     * the keeper's — which is what gives them a durable way back once the
     * cookie below expires. Checked, not trusted: `linkClaimerDuck` only
     * accepts a duck THIS CARD minted.
     */
    await linkClaimerDuck(
      env, claim.epochId, card,
      typeof body?.editKey === "string" ? body.editKey : null,
    );

    // The epoch id IS the credential for Card setup, the same way an edit
    // key is for a duck. It goes in a cookie rather than the URL so it does
    // not end up in history or a Referer.
    headers.append("set-cookie", keeperCookieFor(claim.epochId));
    return json({ ok: true, orphans: claim.orphans }, { headers });
  }

  /*
   * The other way to become a keeper: having just made a duck from a card
   * nobody keeps. No gesture, no instructions — see `claimFromSession` for
   * what is actually being proved and why `sessions.spent_duck` is the
   * thing that proves it.
   *
   * A POST with no body, because the request carries no information: the
   * session cookie IS the argument, and anything the client could send
   * would only be something to check rather than something to trust.
   */
  if (path === "/api/claim/first" && req.method === "POST") {
    const body = await readJson(req);
    const id = await readSessionCookie(env, req);
    const s = id ? await loadSession(env, id) : null;
    if (!s) return json({ ok: false }, { status: 401, headers });

    const claim = await claimFromSession(
      env, s, typeof body?.editKey === "string" ? body.editKey : null,
    );
    if ("error" in claim) {
      // "already kept" is the one refusal worth distinguishing: it is not
      // a failure, it is somebody else having got there, and the client
      // should take the offer down rather than retry it.
      const kept = claim.error === "already kept";
      return json({ ok: false, kept }, { status: kept ? 409 : 403, headers });
    }

    // Same credential as a four-blow claim, same shape, same reasons: a
    // cookie rather than a URL, so it stays out of history and Referer.
    headers.append("set-cookie", keeperCookieFor(claim.epochId));
    return json({ ok: true, orphans: claim.orphans }, { headers });
  }

  /*
   * Hand the card on. Same two credentials as `/api/keeper`, because it is
   * the same authority — and a separate route rather than a flag on the
   * save, so that "I am no longer keeping this" can never be something a
   * save does by accident.
   */
  if (path === "/api/keeper/end" && req.method === "POST") {
    const body = await readJson(req);
    const cookie = keeperCookie(req);
    /*
     * `null` only when the field is absent. An empty string is a key that
     * resolves to nothing, and treating it as "no key given" let a live
     * cookie for another card answer — which is the same wrong-card
     * hazard the precedence below exists to close.
     */
    const key = typeof body?.editKey === "string" ? body.editKey : null;
    /*
     * ══ THE EXPLICIT CREDENTIAL WINS ══
     * The cookie used to be preferred, which is wrong whenever both are
     * present and they disagree. A keeper of card A still holding a live
     * `pond_keeper` cookie who opens the settings of a duck from card B
     * would post B's edit key and END A'S TENURE — a destructive action
     * on a card they were not looking at. Codex found the same
     * precedence on the read route.
     *
     * A key names one duck and therefore one card; a cookie is whatever
     * was claimed most recently in this browser. When the request says
     * which one it means, that is the answer.
     */
    /*
     * Explicit beats ambient, and an explicit credential that resolves to
     * nothing is a REFUSAL rather than a reason to fall back.
     *
     * `?? cookie` was not enough. The settings screen sends a key for
     * every duck, and most ducks are nobody's keeper duck — so with a
     * live `pond_keeper` for card A in the browser, opening a duck of
     * card B resolved to nothing, fell through to the cookie, and handed
     * on CARD A from card B's screen. That is the wrong-card destructive
     * action the previous fix was for, surviving through the other door.
     */
    const epochId = key !== null ? await epochForEditKey(env, key) : cookie;
    if (!epochId) return notFound(headers);

    const ended = await endTenure(env, epochId);
    if (!ended) return notFound(headers);
    // The cookie is spent the moment the tenure is. Leaving it set would
    // leave a dead credential in the browser that 404s confusingly.
    headers.append("set-cookie", [
      "pond_keeper=", "Path=/", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=0",
    ].join("; "));
    return json({ ok: true }, { headers });
  }

  if (path === "/api/keeper") {
    const cookie = keeperCookie(req);

    /*
     * Two credentials, and the cookie is only the fresher one. It lasts an
     * hour — right for the moment after a claim, hopeless as the only way
     * back — so a keeper may also present their own duck's private link,
     * which `epochForEditKey` resolves only while their tenure is current
     * and only for a duck the card itself minted.
     *
     * The body is read once and reused: a Request body is a stream and
     * consuming it twice yields nothing the second time.
     */
    const body = req.method === "POST" ? await readJson(req) : null;
    /*
     * ══ editKey MEANS TWO THINGS ON THIS ROUTE ══
     * On the GET it is purely a credential, so present-and-empty is an
     * unresolved one and must not fall back on whatever this browser
     * claimed last.
     *
     * On the POST it is ALSO a payload field: an empty string is how the
     * setup screen says "unlink my duck". Treating that as a failed
     * credential broke unlinking, which is authorised by the cookie and
     * always was.
     *
     * So the POST authorises on a NON-EMPTY key only. Nobody holds an
     * empty key, so this cannot be used to borrow another card's cookie:
     * the full setup screen is reached by claiming, which sets the cookie
     * for that same card.
     */
    const key = req.method === "POST"
      ? (typeof body?.editKey === "string" && body.editKey ? body.editKey : null)
      : url.searchParams.get("editKey");
    // Strict, for the reason spelled out on `/api/keeper/end` above: a
    // key that resolves to nothing means this duck keeps no card, and
    // answering with whatever the cookie remembers puts another card's
    // settings on this duck's screen.
    const epochId = key !== null ? await epochForEditKey(env, key) : cookie;
    if (!epochId) return notFound(headers);

    if (req.method === "GET") {
      const state = await keeperState(env, epochId);
      return state ? json(state, { headers }) : notFound(headers);
    }

    if (req.method === "POST") {
      const saved = await saveKeeper(env, epochId, body ?? {});
      return "error" in saved
        ? json(saved, { status: 403, headers })
        : json(saved, { headers });
    }
  }

  return null;
};
