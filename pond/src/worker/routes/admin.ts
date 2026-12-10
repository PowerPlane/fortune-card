/**
 * /pondkeeper: everything behind the password.
 */

import {
  adminDucks, adminState, attachDuck, authorised, contactsCsv, deleteCard,
  deleteCardDucks, deleteDuckAsAdmin, markContact, resetKeeper, resolveReports,
  setCardDisabled, setCardLabel, setHidden, setKeeper, signIn, unlinkDucks,
} from "../admin.js";
import { badRequest, json, notFound, safeToken } from "../util.js";
import { DUCK_ID, readJson, type Routes } from "./context.js";

export const adminRoutes: Routes = async (ctx) => {
  const { req, env, path, headers } = ctx;

  // ── /pondkeeper ─────────────────────────────────────────────────────────
  //
  // Everything under here is behind the password, and an unauthorised
  // request gets the SAME 404 an unknown route gets. An admin panel that
  // announces itself with a 401 is a thing to try passwords against.
  if (path.startsWith("/api/admin")) {
    if (path === "/api/admin/in" && req.method === "POST") {
      const body = await readJson(req);
      const cookie = await signIn(env, body?.password);
      if (!cookie) return notFound(headers);
      headers.append("set-cookie", cookie);
      return json({ ok: true }, { headers });
    }

    if (!(await authorised(req, env))) return notFound(headers);

    if (path === "/api/admin" && req.method === "GET") {
      const state = await adminState(env);
      // adminState builds its own response; copy the security headers on.
      const out = new Response(state.body, state);
      for (const [k, v] of headers) out.headers.append(k, v);
      return out;
    }

    if (path === "/api/admin/csv" && req.method === "GET") {
      const csv = contactsCsv(await adminDucks(env));
      headers.set("content-type", "text/csv; charset=utf-8");
      headers.set("content-disposition", 'attachment; filename="pond-contacts.csv"');
      return new Response(csv, { headers });
    }

    if (req.method === "POST") {
      const body = await readJson(req);

      /*
       * ── the cards, before the ducks ─────────────────────────────────
       * These are keyed by a card SERIAL, not a duck id, so they are
       * matched before the duck-id guard below rejects them for not
       * looking like one.
       */
      if (path.startsWith("/api/admin/card")) {
        const card = safeToken(typeof body?.card === "string" ? body.card : null, 12);
        if (!card) return badRequest("bad card", headers);

        if (path === "/api/admin/card/label") {
          const ok = await setCardLabel(env, card, String(body?.label ?? ""));
          return ok ? json({ ok: true }, { headers }) : notFound(headers);
        }
        if (path === "/api/admin/card/disabled") {
          const ok = await setCardDisabled(env, card, Boolean(body?.disabled));
          return ok ? json({ ok: true }, { headers }) : notFound(headers);
        }
        if (path === "/api/admin/card/keeper") {
          const res = await setKeeper(env, card, { name: body?.name, lang: body?.lang });
          if ("error" in res) {
            // The two refusals a person can act on, so they are told apart
            // rather than both becoming "something went wrong".
            return json({ ok: false, error: res.error }, { status: 409, headers });
          }
          return json({ ok: true }, { headers });
        }
        /*
         * Making a card new again. Three separate routes because they are
         * three separate consequences — see the note in admin.ts. Nothing
         * here deletes a duck; `/ducks/delete` below does, and is the only
         * one that asks twice.
         */
        if (path === "/api/admin/card/reset") {
          return json({ ok: await resetKeeper(env, card) }, { headers });
        }
        if (path === "/api/admin/card/unlink") {
          return json({ ok: true, unlinked: await unlinkDucks(env, card) }, { headers });
        }
        if (path === "/api/admin/card/attach") {
          const duckId = typeof body?.duck === "string" ? body.duck : "";
          if (!DUCK_ID.test(duckId)) return badRequest("bad id", headers);
          const res = await attachDuck(env, duckId, card);
          return "error" in res
            ? json({ ok: false, error: res.error }, { status: 409, headers })
            : json({ ok: true }, { headers });
        }
        if (path === "/api/admin/card/ducks/delete") {
          /*
           * Every duck from this card, through the ordinary delete so the
           * ducks_before_delete trigger fires and the contacts go with
           * them. The confirmation is the admin screen's job — it types
           * the card's label back — because a server that asks twice is a
           * server with a state machine in it.
           */
          return json(
            { ok: true, deleted: await deleteCardDucks(env, card) },
            { headers },
          );
        }
        if (path === "/api/admin/card/delete") {
          const res = await deleteCard(env, card);
          if ("error" in res) {
            return json({ ok: false, error: res.error }, { status: 409, headers });
          }
          return json({ ok: true }, { headers });
        }
        return notFound(headers);
      }

      if (path === "/api/admin/duck/delete") {
        const id = typeof body?.id === "string" ? body.id : "";
        if (!DUCK_ID.test(id)) return badRequest("bad id", headers);
        // Through the ordinary delete, so the trigger fires and the
        // contact goes with the duck. See the note in admin.ts.
        return json({ ok: await deleteDuckAsAdmin(env, id) }, { headers });
      }

      const duckId = typeof body?.id === "string" ? body.id : "";
      if (!DUCK_ID.test(duckId)) return badRequest("bad id", headers);

      if (path === "/api/admin/hide") {
        const ok = await setHidden(env, duckId, Boolean(body?.hidden));
        return ok ? json({ ok: true }, { headers }) : notFound(headers);
      }
      if (path === "/api/admin/replied" || path === "/api/admin/postcard") {
        const field = path.endsWith("replied") ? "replied" : "postcard";
        const ok = await markContact(env, duckId, field, Boolean(body?.done));
        return ok ? json({ ok: true }, { headers }) : notFound(headers);
      }
      if (path === "/api/admin/resolve") {
        return json({ resolved: await resolveReports(env, duckId) }, { headers });
      }
    }

    return notFound(headers);
  }

  return null;
};
