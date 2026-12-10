/**
 * Zoom controls — pond.06 to pond.09 in the deck.
 *
 * Pinch and wheel are the direct way; these are the discoverable one, and
 * the only one available to somebody who cannot pinch. Each steps one rung
 * of the ladder and glides, so the zoom that arrives is always integral.
 */

import { CAM_ZOOM, easeOutCubic, type PondCamera } from "../engine/camera.js";
import { el } from "./dom.js";
import { t } from "./strings.js";

export interface ZoomControls {
  root: HTMLElement;
  /**
   * Make the buttons tell the truth about what they can do. A pinch changes
   * the zoom without touching them, so whoever owns the camera calls this.
   */
  sync(): void;
}

export function zoomControls(camera: Pick<PondCamera, "step" | "glide">): ZoomControls {
  const root = el("div", "p-zoom");
  const zoomBtn = (label: string, aria: string, dir: 1 | -1) => {
    const b = el("button", "p-icon-btn", label);
    b.type = "button";
    b.setAttribute("aria-label", aria);
    b.addEventListener("click", () => {
      const next = camera.step(dir);
      // null at the ends of the ladder. Disable rather than no-op silently,
      // so the control tells the truth about what it can do.
      // A press is answered at once and settles — see easeOutCubic. The
      // considered glides (looking at a duck, the arrival) keep CAM_UI and
      // its ease-in-out.
      if (next !== null) {
        camera.glide({ cell: next }, CAM_ZOOM, performance.now(), easeOutCubic);
      }
      sync();
    });
    return b;
  };
  const zoomIn = zoomBtn(t("pond.07"), t("pond.06"), 1);
  const zoomOut = zoomBtn(t("pond.09"), t("pond.08"), -1);
  const sync = () => {
    zoomIn.disabled = camera.step(1) === null;
    zoomOut.disabled = camera.step(-1) === null;
  };
  root.append(zoomIn, zoomOut);
  return { root, sync };
}
