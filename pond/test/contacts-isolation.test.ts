/**
 * The privacy claim, enforced.
 *
 * People leave phone numbers and email addresses on this site on the
 * understanding that only David sees them. That promise is worth exactly as
 * much as the code that enforces it, so it is enforced two ways:
 *
 *  1. Structurally — the public read module does not name the `contacts`
 *     table, so leaking one requires writing new code rather than
 *     forgetting a filter.
 *  2. Behaviourally — the pond response is inspected for anything that
 *     looks like contact data.
 *
 * If a future change makes this fail, the right fix is almost never to
 * loosen the test.
 */

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const workerDir = join(__dirname, "..", "src", "worker");
const readRaw = (f: string) => readFileSync(join(workerDir, f), "utf8");

/**
 * The router, wherever it lives.
 *
 * It used to be one file. It is now `index.ts` (headers, the visitor
 * cookie, the walk over the route groups) plus one file per group under
 * `routes/`. The folder is read rather than listed, so a route group added
 * later is held to the same rules without anybody remembering this test.
 */
const ROUTER: readonly string[] = [
  "index.ts",
  ...readdirSync(join(workerDir, "routes"))
    .filter((f) => f.endsWith(".ts"))
    .sort()
    .map((f) => `routes/${f}`),
];

/**
 * Every module in the worker, folders included.
 *
 * The two SQL rules below used to run over a list of file names, and a
 * list goes out of date the day a file is added: `scope.ts` runs on every
 * request and was on neither. So the folder is walked, and the exceptions
 * are the things that get named.
 */
function walk(dir: string, prefix = ""): string[] {
  return readdirSync(join(workerDir, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? walk(join(dir, e.name), `${prefix}${e.name}/`)
      : e.name.endsWith(".ts") ? [`${prefix}${e.name}`] : [],
  );
}
const WORKER: readonly string[] = walk("").sort();

/**
 * The pondkeeper's module, behind its own password. It is the one place a
 * contact is read, which is what the admin page is for, and it has its own
 * rule in `types.ts` and below: none of it may reach `PublicDuck`.
 */
const ADMIN = "admin.ts";

/**
 * A module's source, with SQL comments closed up.
 *
 * ══ `FROM/**\/contacts` IS A READ ══
 * The guards below look for `FROM\s+contacts`, and SQL lets a comment sit
 * wherever whitespace may: `SELECT * FROM/**\/contacts` is a perfectly
 * ordinary read that the pattern does not match. Nobody would write that
 * by accident, which is exactly the problem — a privacy guard that only
 * catches the accidental version is a guard against typos.
 *
 * So comments are removed before matching, in both the JS and the SQL
 * sense, and the checks then see the statement the database would.
 */
const read = (f: string): string =>
  readRaw(f)
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ");

describe("contacts are structurally isolated", () => {
  it("the public duck module never names the contacts table", () => {
    const src = read("ducks.ts");
    // Comments explain the rule, so strip them before checking for real use.
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\bcontacts\b/i);
  });

  it("the public read touches only the tables a visitor may see", () => {
    // Every query in the module, not just listPond: the shared column list
    // lives outside any one function, and a leak added to a helper would
    // otherwise slip past a test that only looked at the pond.
    const tables = [...read("ducks.ts").matchAll(/\bFROM\s+(\w+)/gi)]
      .map((m) => (m[1] ?? "").toLowerCase())
      .filter(Boolean);
    expect(new Set(tables)).toEqual(
      new Set([
        "ducks",
        "bumps", // how many bumps, and from whom — public by design
        "fires", // is it burning, was it rescued
        "says", // is it speaking
        "card_epochs", // the keeper's NAME. Never the card id.
      ]),
    );
  });

  it("only one module may write to contacts, and it is neither the read nor the router", () => {
    expect(WORKER, "the walk found the router").toEqual(expect.arrayContaining([...ROUTER]));
    const writers = WORKER.filter((f) => /INSERT\s+INTO\s+contacts/i.test(read(f)));
    expect(writers).toEqual(["release.ts"]);
  });

  it("nothing reads a contact back out", () => {
    // Writing one is a feature. Reading one is the pondkeeper's, behind a
    // password, in `admin.ts`. Everywhere else in the worker the correct
    // number of reads against this table is zero.
    expect(WORKER).toContain(ADMIN);
    expect(WORKER).toContain("scope.ts");
    for (const f of WORKER.filter((w) => w !== ADMIN)) {
      /*
       * `FROM contacts` stands in for "a read", and it is a good proxy in
       * every statement but one: withdrawal DELETEs FROM contacts and
       * reads nothing at all. So that exact statement is removed before
       * the check — by its whole form, so a SELECT cannot shelter behind
       * it — and the rule then applies unchanged to everything else.
       *
       * This is narrower than the test it replaces, not looser: before,
       * any appearance of those two words failed, including ones that
       * read nothing; now a read is what fails.
       */
      const reads = read(f).replace(/DELETE\s+FROM\s+contacts\b/gi, "");
      expect(reads, `${f} reads a contact back out`).not.toMatch(/\bFROM\s+contacts\b/i);
      // A JOIN reads the table just as well, and is how the admin does it.
      expect(reads, `${f} joins a contact in`).not.toMatch(/\bJOIN\s+contacts\b/i);
    }
  });

  it("the keeper is shown by name, and the card serial is never selected", () => {
    const src = read("ducks.ts");
    // `card_id` is the serial printed on the tag and half of what a card
    // claim is keyed on. The public read resolves the epoch instead.
    expect(src).not.toMatch(/\bd\.card_id\b/i);
    expect(src).toMatch(/keeper_name/);
  });

  /*
   * ══ WITHDRAWAL IS A DELETE AND NOTHING ELSE ══
   * `contact.ts` exists so a person can take back a phone number without
   * destroying the duck it came with. The temptation, the moment that
   * screen exists, is to also show them what they left — which would put
   * a SELECT against this table into the worker for the first time, and
   * hand a contact value to whoever holds a private link.
   *
   * So the shape of that module is pinned here, not just its behaviour.
   */
  it("withdrawing a contact only ever deletes", () => {
    const code = read("contact.ts")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(code).toMatch(/DELETE\s+FROM\s+contacts/i);
    // Not one SELECT of a contact's own columns, and nothing that could
    // grow into one. The delete itself is taken out first: it names the
    // table without reading it, and it is the entire point of the file.
    const rest = code.replace(/DELETE\s+FROM\s+contacts\b/gi, "");
    expect(rest).not.toMatch(/\bFROM\s+contacts\b/i);
    expect(rest).not.toMatch(/SELECT[\s\S]{0,200}?\bcontacts\b/i);
    // `value` is the column holding the phone number. It has no business
    // being named by the only module allowed near this table.
    expect(code).not.toMatch(/\bvalue\b/i);
    expect(code).not.toMatch(/\bINSERT\b/i);
    expect(code).not.toMatch(/\bUPDATE\b/i);
  });

  it("the router offers no way to ASK whether a contact exists", () => {
    /*
     * The answer is only ever a consequence of withdrawing. A GET here
     * would turn a leaked private link into a probe for "did this person
     * leave their number", which is a smaller leak than the value itself
     * and still one nobody agreed to.
     */
    // The contact route sits with the other `/api/duck/` routes.
    const src = read("routes/ducks.ts");
    const start = src.indexOf('/contact"');
    expect(start, "the contact route is in routes/ducks.ts").toBeGreaterThan(-1);
    const block = src.slice(start);
    const end = block.indexOf("── the owner's own duck");
    expect(end, "the contact route ends where the owner's duck begins").toBeGreaterThan(-1);
    const upToNextRoute = block.slice(0, end);
    expect(upToNextRoute).toMatch(/req\.method\s*!==\s*"DELETE"/);
    expect(upToNextRoute).not.toMatch(/"GET"/);
    // And nothing else routes this path, so there is no second door: not
    // in another file, and not above or below this block in the same one.
    const others = ROUTER.filter((f) => f !== "routes/ducks.ts" && read(f).includes('/contact"'));
    expect(others).toEqual([]);
    const outside = (src.slice(0, start) + block.slice(end)).replace(/\/\/.*$/gm, "");
    expect(outside, "routes/ducks.ts names the contact path outside its one block")
      // `../contact.js` is the module being imported, not a path being served.
      .not.toMatch(/\/contact(?!\.js)\b/);
  });

  it("a SQL comment cannot smuggle a read past the guard", () => {
    /*
     * The guard is only worth having if it survives someone TRYING. This
     * is the exact evasion a reviewer found: legal SQL, a real read, and
     * invisible to a plain `FROM\s+contacts`.
     */
    const sneaky = `const q = "SELECT value FROM/**/contacts WHERE duck_id = ?1";`;
    const cleaned = sneaky.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
    expect(cleaned).toMatch(/\bFROM\s+contacts\b/i);

    // And the dash form, which hides the rest of its line.
    const dashed = "SELECT value FROM --x\ncontacts WHERE duck_id = ?1";
    const cleanedDash = dashed.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
    expect(cleanedDash).toMatch(/\bFROM\s+contacts\b/i);
  });

  it("deleting a duck cascades to its contact", () => {
    const schema = readFileSync(
      join(__dirname, "..", "schema", "0001_init.sql"),
      "utf8",
    );
    const contacts = schema.slice(schema.indexOf("CREATE TABLE contacts"));
    // Without the cascade, "take my duck out" would orphan the contact row
    // — the exact thing the screen promises not to do.
    expect(contacts).toMatch(/REFERENCES\s+ducks\(id\)\s+ON\s+DELETE\s+CASCADE/i);
  });
});

describe("the public duck shape carries no private fields", () => {
  it("PublicDuck has no contact-ish key", () => {
    const types = readFileSync(join(workerDir, "types.ts"), "utf8");
    const whole = types.slice(types.indexOf("export interface PublicDuck"));
    /*
     * FIELDS, not prose. The first version scanned the interface source
     * whole, and a doc comment that used the word "phone" while explaining
     * clock skew failed it — a privacy test crying wolf over an English
     * sentence, which is how a real one comes to be ignored.
     *
     * The rule it means to enforce is about what is SENT, so comments are
     * stripped before the check.
     */
    const iface = whole
      .slice(0, whole.indexOf("\n}") + 2)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    for (const banned of ["contact", "email", "phone", "handle", "editKey", "edit_key", "cardId", "card_id"]) {
      expect(iface.toLowerCase(), `PublicDuck names "${banned}"`).not.toContain(banned.toLowerCase());
    }
    // And the strip did not eat the interface itself.
    expect(iface).toMatch(/\bslug\b/);
    expect(iface).toMatch(/\bfortune\b/);
  });
});
