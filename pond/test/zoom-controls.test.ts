/**
 * The zoom buttons: the way in for somebody who cannot pinch.
 *
 * @vitest-environment jsdom
 */

import { describe, expect, it } from "vitest";
import { CAM_ZOOM, easeOutCubic } from "../src/client/engine/camera.js";
import { setLang, t } from "../src/client/ui/strings.js";
import { zoomControls } from "../src/client/ui/zoom-controls.js";

function ladder(rungs: number[], at: number) {
  const glides: unknown[][] = [];
  const camera = {
    step: (dir: 1 | -1) => rungs[rungs.indexOf(at) + dir] ?? null,
    glide: (...args: unknown[]) => {
      glides.push(args);
      at = (args[0] as { cell: number }).cell;
    },
  };
  return { camera, glides };
}

describe("the zoom buttons", () => {
  it("are two labelled buttons, in then out", () => {
    setLang("en");
    const { camera } = ladder([2, 4, 8], 4);
    const zoom = zoomControls(camera as never);
    const [zin, zout] = [...zoom.root.querySelectorAll("button")];
    expect(zoom.root.className).toBe("p-zoom");
    expect([zin!.getAttribute("aria-label"), zout!.getAttribute("aria-label")])
      .toEqual([t("pond.06"), t("pond.08")]);
  });

  it("glide one rung per press, quickly and settling", () => {
    const { camera, glides } = ladder([2, 4, 8], 4);
    const zoom = zoomControls(camera as never);
    zoom.root.querySelectorAll("button")[0]!.click();
    expect(glides).toHaveLength(1);
    expect(glides[0]![0]).toEqual({ cell: 8 });
    expect(glides[0]![1]).toBe(CAM_ZOOM);
    expect(glides[0]![3]).toBe(easeOutCubic);
  });

  it("go dead at the end of the ladder rather than doing nothing silently", () => {
    const { camera, glides } = ladder([2, 4, 8], 4);
    const zoom = zoomControls(camera as never);
    const [zin, zout] = [...zoom.root.querySelectorAll("button")];
    zoom.sync();
    expect([zin!.disabled, zout!.disabled]).toEqual([false, false]);
    zin!.click();
    expect([zin!.disabled, zout!.disabled]).toEqual([true, false]);
    zin!.click();
    expect(glides).toHaveLength(1);
  });
});
