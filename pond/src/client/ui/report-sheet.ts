/**
 * The report sheet.
 *
 * A reason is required and a note is optional, because a bare report tells
 * whoever reads the queue nothing they can act on — "Rude or abusive" and
 * "Private details" need different responses, and the second needs one
 * quickly. Reporting twice is the same report and says so.
 */

import { ApiError, api, type ReportReason } from "../core/api.js";
import { button, el, field } from "./dom.js";
import { t } from "./strings.js";

/**
 * Turn a duck's card into the report form, in place.
 *
 * ══ EVERY WAY OUT LEADS SOMEWHERE ══
 * The form borrows the card's body, so it has to give it back. Cancel used
 * to remove the body and leave the card's empty frame standing on the
 * water. A sent report left one line and no button at all; a failed one
 * replaced the form, and whatever had been typed into it, with a sentence.
 *
 *   Cancel    the card comes back exactly as it was: the same nodes.
 *   Sent      says so, with a Done that closes the card.
 *   Failed    the form stays, says why, and Send works again.
 */
export function reportSheet(
  card: HTMLElement,
  duckId: string,
  opts: { onClose: () => void },
): void {
  const before = [...card.childNodes];
  card.replaceChildren();
  card.append(el("p", "p-card-name", t("pond.29")));

  let reason: ReportReason | null = null;
  const note = field({ label: t("pond.34"), placeholder: t("pond.35"), max: 200 });

  const reasons = el("div", "p-actions");
  const options: [ReportReason, string][] = [
    ["rude", t("pond.30")], ["private", t("pond.31")],
    ["spam", t("pond.32")], ["other", t("pond.33")],
  ];
  const buttons = options.map(([value, label]) =>
    button("p-chip", label, () => {
      reason = value;
      buttons.forEach((b, i) => b.classList.toggle("on", options[i]![0] === value));
      send.disabled = false;
    }),
  );
  buttons.forEach((b) => reasons.append(b));

  const problem = el("p", "p-note", "");
  problem.hidden = true;

  const send = button("p-btn", t("pond.36"), () => {
    if (!reason) return;
    send.disabled = true;
    problem.hidden = true;
    void api.report(duckId, reason, note.input.value).then(
      () => {
        const done = el("div", "p-actions");
        done.append(button("p-btn", t("pond.22"), opts.onClose));
        card.replaceChildren(el("p", "p-card-name", t("code.05")), done);
      },
      (err: unknown) => {
        problem.textContent =
          err instanceof ApiError && err.status === 0 ? t("live.offline") : t("live.error");
        problem.hidden = false;
        send.disabled = false;
      },
    );
  });
  send.disabled = true;

  const actions = el("div", "p-actions");
  actions.append(
    send,
    button("p-btn p-btn-quiet", t("pond.37"), () => card.replaceChildren(...before)),
  );
  card.append(reasons, note.wrap, problem, actions);
}
