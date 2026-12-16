/**
 * Which pond a request is about.
 *
 * There is one pond, and every request is about it. This file pins that
 * down, because the answer is now a value the server passes around rather
 * than an assumption written into each query: a pond of somebody's own
 * would be a second kind of scope, decided in one place.
 */

import { describe, expect, it } from "vitest";
import { listPond } from "../src/worker/ducks.js";
import { PUBLIC_POND, pondScope } from "../src/worker/scope.js";
import { fresh, makeDuck } from "./helpers.js";

const env = async () => ({ DB: await fresh(), SESSION_SECRET: "s".repeat(32), ADMIN_PASSWORD: "x" });

describe("the scope of a request", () => {
  it("is the public pond, whatever the address, the host or the cookies", () => {
    const asks = [
      new Request("https://ducky.davidyang.work/api/pond"),
      new Request("https://somewhere-else.example/api/pond?pond=mine"),
      new Request("https://ducky.davidyang.work/api/pond", { headers: { cookie: "pond_v=abcdefgh1234" } }),
    ];
    for (const req of asks) expect(pondScope(req)).toBe(PUBLIC_POND);
  });

  it("names its kind, so code that reads a pond has to say which kinds it handles", () => {
    expect(PUBLIC_POND).toEqual({ kind: "public" });
  });
});

describe("listing the public pond", () => {
  it("is every duck that is not hidden", async () => {
    const e = await env();
    await makeDuck(e.DB, "duckone001");
    await makeDuck(e.DB, "ducktwo002");
    await e.DB.prepare("UPDATE ducks SET hidden = 1 WHERE id = ?1").bind("ducktwo002").run();
    const ducks = await listPond(e, PUBLIC_POND);
    expect(ducks.map((d) => d.id)).toEqual(["duckone001"]);
  });
});
