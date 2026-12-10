/**
 * What everybody sees: the pond, who bumps a duck, and what this visitor
 * can do next.
 */

import { listPond, topBumpers } from "../ducks.js";
import { keeperNameOfCard, keeperOffer } from "../keeper.js";
import { loadSession, readSessionCookie } from "../session.js";
import { maybeIgnite } from "../social.js";
import { json, notFound, nowSec } from "../util.js";
import type { Routes } from "./context.js";

export const pondRoutes: Routes = async (ctx) => {
  const { req, env, url, path, headers, scope } = ctx;

  // ── the pond ────────────────────────────────────────────────────────────
  if (path === "/api/pond" && req.method === "GET") {
    // Ignition happens HERE, on read, not on a timer. Vercel Hobby crons
    // run daily and a finer expression fails at deploy — but a fire nobody
    // is present to see was never worth lighting, so this is the better
    // design rather than a workaround. See docs/pond/HOSTING.md § 2.
    await maybeIgnite(env);
    const ducks = await listPond(env, scope);
    return json({ ducks, now: nowSec() }, { headers });
  }

  if (path === "/api/bumpers" && req.method === "GET") {
    // Read-only and public, like the pond itself — it returns pictures of
    // ducks that are already on screen, and no names.
    const duck = url.searchParams.get("duck") ?? "";
    if (!/^[A-Za-z0-9]{6,32}$/.test(duck)) return notFound(headers);
    return json({ bumpers: await topBumpers(env, duck) }, { headers });
  }

  if (path === "/api/session" && req.method === "GET") {
    const id = await readSessionCookie(env, req);
    const s = id ? await loadSession(env, id) : null;
    return json(
      s
        ? {
            active: true,
            fortune: s.fortune,
            spent: Boolean(s.spentDuck),
            // Decides whether the contact screen may offer to share with
            // the keeper. It must name them, so it needs the name.
            keeper: await keeperNameOfCard(env, s.cardId),
            /*
             * Whether to offer this person the card. Answered here rather
             * than inferred by the client from `keeper === null`, because
             * those are different questions: a keeper who left their name
             * blank has still claimed the card, and offering it to the
             * next visitor would be offering something already taken.
             */
            keeperOffer: await keeperOffer(env, s, url.searchParams.get("editKey")),
          }
        : { active: false },
      { headers },
    );
  }

  return null;
};
