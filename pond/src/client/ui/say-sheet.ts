/**
 * The say sheet.
 *
 * The cooldown is stated by the server, not guessed at here: a client
 * that counts down its own ten minutes disagrees with the server the
 * moment a tab sleeps, and then refuses something that would have been
 * allowed. So the field is always open, and a refusal comes back with
 * the real number of minutes left.
 */

import { ApiError, api, rememberQuiet } from "../core/api.js";
import { button, el, field, floater } from "./dom.js";
import { openDialog, type Dialog } from "./overlay.js";
import { t } from "./strings.js";

/**
 * Sixty characters, matching `SAY_MAX_CHARS` on the server.
 *
 * Stated here rather than imported: the client bundle must not reach into
 * the worker, and the server is the authority anyway — this is a courtesy
 * that must never be STRICTER than what will be accepted.
 */
export const SAY_MAX_CHARS = 60;

export function openSaySheet(opts: {
  /** Where the sheet opens: the pond's overlay. */
  overlay: HTMLElement;
  /** The key of the duck doing the talking. Read when it is sent. */
  key(): string;
  /** It was said: the pond and the bar both have something new to show. */
  onSaid(): void;
  /** Refused because the duck is still quiet. The bar shows the wait. */
  onQuiet(): void;
}): void {
  /*
   * Floats rather than rising. Sixty characters over a pond you are
   * still meant to be watching, and anchored to the top so the keyboard
   * slides up underneath it instead of shoving the whole screen. See
   * `floater`.
   */
  const { root: sheetRoot, body: wrap } = floater();
  // Assigned once the sheet is on the page; see the end of this function.
  let dialog: Dialog | null = null;
  const close = (): void => dialog?.close();
  // Heading then body, like every other sheet. It was an eyebrow, which
  // is a kicker ABOVE a heading — so this sheet had a kicker and no
  // heading at all.
  wrap.append(
    el("h2", "p-title", t("say.02")),
    el("p", "p-body", t("say.03")),
  );

  const note = el("p", "p-note", "");
  note.hidden = true;
  const input = field({
    label: "", placeholder: t("say.04"), max: SAY_MAX_CHARS,
  });
  // The heading already names the field; a label under it would be the
  // same words twice.
  input.wrap.querySelector(".p-field-label")?.remove();

  const send = button("p-btn", t("say.05"), () => {
    const text = input.input.value.trim();
    if (!text) return;
    send.disabled = true;
    void api.say(opts.key(), text).then(
      (res) => {
        // The server said how long this duck stays quiet; the button
        // outside is about to start counting it down.
        if (typeof res.cooldown === "number") rememberQuiet(res.cooldown);
        close();
        opts.onSaid();
      },
      (err: unknown) => {
        send.disabled = false;
        note.hidden = false;
        /*
         * A refusal is not a failure. The cooldown is the DESIGN — it is
         * what keeps the pond ambient rather than a chat room — so it
         * says when, not just no. `retryAfter` comes off the error
         * because `request` throws on any non-2xx and carries it there.
         */
        const cooling = err instanceof ApiError && err.status === 429;
        // Refused because it is still quiet: take the server's figure,
        // which is authoritative, and let the button show it.
        if (cooling && err.retryAfter > 0) {
          rememberQuiet(err.retryAfter);
          opts.onQuiet();
        }
        note.textContent = cooling
          ? t("say.07", {
              minutes: String(Math.max(1, Math.ceil(err.retryAfter / 60))),
            })
          : t("say.08");
      },
    );
  });

  const actions = el("div", "p-actions");
  actions.append(send, button("p-btn p-btn-quiet", t("say.06"), close));
  wrap.append(input.wrap, note, actions);
  opts.overlay.replaceChildren(sheetRoot);
  // A dialog, so Escape puts it away and focus goes back to the glyph
  // that opened it. The field still takes focus straight after: this
  // sheet is one field, and opening it is asking to type.
  dialog = openDialog(wrap, {
    label: t("say.02"),
    onClose: () => {
      if (sheetRoot.isConnected) opts.overlay.replaceChildren();
    },
  });
  input.input.focus();
}
