/**
 * The client's layers, and the one rule between them.
 *
 * ══ WHAT THIS GUARDS ══
 * `src/client/` is sorted into folders, lowest first:
 *
 *   core/    what a duck is and how to ask the server about it. No DOM.
 *   engine/  the canvas: water, camera, ducks, effects.
 *   ui/      DOM pieces any screen can use: dialogs, sheets, icons, copy.
 *   flows/   whole screens and journeys: the pond, the studio, a release.
 *   (root)   the two entry points the bundler starts from.
 *
 * A file may import from its own layer and from any layer BELOW it, never
 * from one above. That is the whole rule, and it is what makes the next
 * feature an addition: land around the pond is new engine code that no
 * screen has to know about, and a second flow is a new file in flows/ that
 * the engine never hears of.
 *
 * It is a test rather than a convention because a convention lasts until
 * the first import that is convenient at the time.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CLIENT = resolve(dirname(fileURLToPath(import.meta.url)), "../src/client");

/** Lowest first. A file at the root of src/client is the app shell. */
const LAYERS = ["core", "engine", "ui", "flows"] as const;
const APP = LAYERS.length;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return full.endsWith(".ts") ? [full] : [];
  });
}

/** The rank of the layer a file belongs to; -1 if it is outside the client. */
function rank(file: string): number {
  const rel = relative(CLIENT, file);
  if (rel.startsWith("..")) return -1;
  const parts = rel.split(sep);
  if (parts.length === 1) return APP;
  return LAYERS.indexOf(parts[0] as (typeof LAYERS)[number]);
}

/**
 * The relative paths a source file imports.
 *
 * Either kind of quote, because the rule is about what is imported and not
 * about how it is typed. Comments come out first, so an import that was
 * commented away is not counted as one that is still there.
 */
function importsIn(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
  return [...code.matchAll(/(?:from|import)\s*\(?\s*(["'])(\.{1,2}\/[^"']+)\1/g)].map(
    (m) => m[2]!,
  );
}

function imports(file: string): string[] {
  return importsIn(readFileSync(file, "utf8")).map((path) =>
    resolve(dirname(file), path.replace(/\.js$/, ".ts")),
  );
}

const files = walk(CLIENT);

describe("core has no DOM in it", () => {
  /*
   * "No DOM" is what lets core be reasoned about and tested without a
   * page. Storage and fetch are fine: they are the browser, not the
   * document. What core may not do is reach for the page itself, and a
   * default argument of `document` is reaching, however quietly.
   */
  it("never names the document or the window", () => {
    for (const file of files.filter((f) => rank(f) === LAYERS.indexOf("core"))) {
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/\/\/.*$/gm, " ");
      expect(code, `${relative(CLIENT, file)} reaches for the page`).not.toMatch(
        /\b(?:document|window)\b/,
      );
    }
  });
});

describe("the import reader behind the layer rule", () => {
  it("sees an import in either kind of quote, static or dynamic", () => {
    expect(importsIn(`import { t } from "../ui/strings.js";`)).toEqual(["../ui/strings.js"]);
    expect(importsIn(`import { t } from '../ui/strings.js';`)).toEqual(["../ui/strings.js"]);
    expect(importsIn(`const m = await import('./studio.js');`)).toEqual(["./studio.js"]);
    expect(importsIn(`export { a } from "./a.js";`)).toEqual(["./a.js"]);
  });

  it("does not count an import that has been commented out", () => {
    expect(importsIn(`// import { t } from "../ui/strings.js";`)).toEqual([]);
    expect(importsIn(`/* import { t } from "../ui/strings.js"; */`)).toEqual([]);
  });

  it("ignores packages and anything that is not a relative path", () => {
    expect(importsIn(`import { x } from "vitest";`)).toEqual([]);
  });
});

describe("the client is sorted into layers", () => {
  it("has every layer, and each holds something", () => {
    for (const layer of LAYERS) {
      const held = files.filter((f) => rank(f) === LAYERS.indexOf(layer));
      expect(held.length, `src/client/${layer}/ is empty or missing`).toBeGreaterThan(0);
    }
  });

  it("keeps only the two entry points at the root", () => {
    const root = files.filter((f) => rank(f) === APP).map((f) => relative(CLIENT, f)).sort();
    expect(root).toEqual(["admin.ts", "main.ts"]);
  });

  it("puts every file in a known layer, one folder deep", () => {
    for (const f of files) {
      const rel = relative(CLIENT, f);
      expect(rank(f), `${rel} is in a folder that is not a layer`).toBeGreaterThanOrEqual(0);
      expect(rel.split(sep).length, `${rel} is nested inside a layer`).toBeLessThanOrEqual(2);
    }
  });

  it("never imports from a layer above", () => {
    const wrong: string[] = [];
    for (const f of files) {
      for (const target of imports(f)) {
        const to = rank(target);
        if (to === -1) continue; // src/card and friends are shared, not layered
        if (to > rank(f)) wrong.push(`${relative(CLIENT, f)} imports ${relative(CLIENT, target)}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
