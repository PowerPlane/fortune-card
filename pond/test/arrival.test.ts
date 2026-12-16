/**
 * The arrival: how close the camera goes, and the order things happen in.
 *
 * @vitest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOME_CELL } from "../src/client/engine/camera.js";
import {
  ARRIVAL_CLOSE_GREAT_MS, ARRIVAL_CLOSE_MS, ARRIVAL_CLOSE_WAIT_MS, ARRIVAL_DROP_Y,
  ARRIVAL_SHEET_GREAT_MS, ARRIVAL_SHEET_MS, closeCell, playArrival,
} from "../src/client/flows/arrival.js";

/** A retina phone: two device pixels to a CSS pixel. */
const stage = (height: number) => ({ stageHeight: () => height, pxPerCss: () => 2 });

describe("how close the arrival goes", () => {
  it("goes all the way in when the water above the sheet has room", () => {
    expect(closeCell(stage(844) as never, 275)).toBe(8);
  });

  it("stops a rung short on a small phone, where the sheet takes half the screen", () => {
    // 568 tall, 275 covered: 293 CSS px of water. A duck and its tag at
    // cell 8 are 120 of them, more than the two fifths it may take.
    expect(closeCell(stage(568) as never, 275)).toBe(6);
  });

  it("never goes wider than the floor, even with no water left", () => {
    expect(closeCell(stage(300) as never, 400)).toBe(6);
  });
});

describe("the fortune's arrival", () => {
  let log: string[];
  let view: Record<string, unknown>;
  const sheet = { getBoundingClientRect: () => ({ height: 275 }) } as HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    log = [];
    view = {
      ...stage(844),
      camera: { snap: (to: unknown) => log.push(`snap ${JSON.stringify(to)}`) },
      frameAt: (fx: number, fy: number) => { log.push(`frameAt ${fx} ${fy}`); return { x: 1, y: 2 }; },
      addLocal: (d: { id: string; selfDirected?: boolean }) => {
        log.push(`add ${d.id} selfDirected=${d.selfDirected}`);
        return d;
      },
      arrive: (d: { id: string }) => log.push(`arrive ${d.id}`),
      focusClear: (id: string, cell: number, covered: number, ms: number) =>
        log.push(`focus ${id} ${cell} ${covered} ${ms}`),
      removeLocal: (id: string) => log.push(`remove ${id}`),
    };
  });
  afterEach(() => vi.useRealTimers());

  it("starts wide and drops a preview duck above the middle, at once", () => {
    playArrival(view as never, 1, 0, sheet, () => {});
    expect(log).toEqual([
      `snap {"cell":${HOME_CELL}}`,
      `frameAt 0.5 ${ARRIVAL_DROP_Y}`,
      "add arrival-preview selfDirected=true",
      "arrive arrival-preview",
    ]);
  });

  it("closes in once the effect has read, then raises the sheet", () => {
    let raised = 0;
    playArrival(view as never, 1, 0, sheet, () => { raised += 1; });
    log.length = 0;
    vi.advanceTimersByTime(ARRIVAL_CLOSE_WAIT_MS - 1);
    expect(log).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(log).toEqual([`focus arrival-preview 8 275 ${ARRIVAL_CLOSE_MS}`]);
    expect(raised).toBe(0);
    vi.advanceTimersByTime(ARRIVAL_SHEET_MS - ARRIVAL_CLOSE_WAIT_MS);
    expect(raised).toBe(1);
  });

  it("gives the great fortune longer on both beats", () => {
    let raised = 0;
    playArrival(view as never, 0, 0, sheet, () => { raised += 1; });
    log.length = 0;
    vi.advanceTimersByTime(ARRIVAL_CLOSE_GREAT_MS - 1);
    expect(log).toEqual([]);
    vi.advanceTimersByTime(ARRIVAL_SHEET_GREAT_MS - ARRIVAL_CLOSE_GREAT_MS);
    expect(log).toHaveLength(1);
    expect(raised).toBe(0);
    vi.advanceTimersByTime(1);
    expect(raised).toBe(1);
  });

  it("can be called off: nothing fires afterwards and the preview leaves", () => {
    let raised = 0;
    const cancel = playArrival(view as never, 1, 0, sheet, () => { raised += 1; });
    log.length = 0;
    cancel();
    vi.advanceTimersByTime(5000);
    expect(log).toEqual(["remove arrival-preview"]);
    expect(raised).toBe(0);
  });
});
