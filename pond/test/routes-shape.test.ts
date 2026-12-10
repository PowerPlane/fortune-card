/**
 * Where the server's routes live.
 *
 * `handle` was one function 600 lines long with every route in it, in an
 * order that mattered and was not written down. The routes are grouped by
 * what they are about now, and `handle` walks the groups. This checks the
 * shape, because the behaviour is already covered route by route in
 * routes.test.ts and a second copy of that would prove nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const worker = join(__dirname, "..", "src", "worker");
const index = readFileSync(join(worker, "index.ts"), "utf8");
const GROUPS = ["pond", "ducks", "social", "keeper", "admin"];

describe("the server's routes are grouped by what they are about", () => {
  it("has one file per group, each exporting its routes", () => {
    for (const group of GROUPS) {
      const file = join(worker, "routes", `${group}.ts`);
      expect(existsSync(file), `routes/${group}.ts should exist`).toBe(true);
      expect(readFileSync(file, "utf8")).toMatch(
        new RegExp(`export const ${group}Routes: Routes = `),
      );
    }
  });

  it("tries the groups in one stated order", () => {
    const start = index.indexOf("const ROUTES");
    expect(start, "index.ts should list its route groups").toBeGreaterThan(-1);
    const list = index.slice(start, index.indexOf("];", start));
    expect([...list.matchAll(/(\w+)Routes,/g)].map((m) => m[1])).toEqual(GROUPS);
  });

  it("walks them in that order, and the first answer wins", () => {
    // The list above is only a declaration. This is the loop that reads it:
    // front to back, stopping at the first group that answers.
    expect(index).toMatch(
      /for \(const routes of ROUTES\) \{\s*const answer = await routes\(ctx\);\s*if \(answer\) return answer;\s*\}/,
    );
    expect(index).not.toMatch(/ROUTES\s*\.\s*(?:reverse|toReversed|sort|toSorted)\b/);
    expect(index.match(/\bROUTES\b/g)?.length, "ROUTES is declared once and walked once").toBe(2);
  });

  it("keeps the router itself free of routes", () => {
    expect(index).not.toMatch(/path === "\/api\//);
    expect(index).not.toMatch(/path\.startsWith\("\/api\//);
  });
});
