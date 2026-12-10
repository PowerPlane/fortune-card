import { button, el, sheet as makeSheet } from "./dom.js";
import { openDialog, type Dialog } from "./overlay.js";
import { t } from "./strings.js";

/**
 * One thing to tell somebody, over the pond, and one way out of it.
 *
 * For the visits that arrive expecting something that is not there: a
 * private link whose duck was taken out, a public link to no duck, a card
 * setup the pond refused. The pond is already running underneath, which is
 * the point: the only button puts them down in it.
 */
export function notice(overlay: HTMLElement, title: string, body: string, note?: string): void {
  const { root: sheetRoot, body: wrap } = makeSheet(true);
  let dialog: Dialog | null = null;
  wrap.append(el("p", "p-title", title), el("p", "p-body", body));
  if (note) wrap.append(el("p", "p-note", note));
  wrap.append(button("p-btn", t("mine.05"), () => dialog?.close()));
  overlay.replaceChildren(sheetRoot);
  dialog = openDialog(wrap, {
    label: title,
    onClose: () => {
      if (sheetRoot.isConnected) overlay.replaceChildren();
    },
  });
}
