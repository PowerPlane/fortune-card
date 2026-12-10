/**
 * The local dev server routes by reading vercel.json. These run that reader
 * against the REAL file, so a pattern it cannot follow fails here.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  headersFor, hostFrom, isLocalDatabase, localFile, rewrite, type HeaderRule, type Rewrite,
} from "../tools/lib/vercel-routes.js";

const config = JSON.parse(readFileSync(join(__dirname, "..", "vercel.json"), "utf8")) as {
  rewrites: Rewrite[];
  headers: HeaderRule[];
};

describe("rewrites, read from vercel.json", () => {
  it("sends / to the shell and keeps the tap's query string", () => {
    expect(rewrite("/", "?d=1&c=TESTCARD", config.rewrites)).toBe("/api/shell?d=1&c=TESTCARD");
  });

  it("passes a duck's slug and a private key as query parameters", () => {
    expect(rewrite("/d/humble-lily", "", config.rewrites)).toBe("/api/duck-page?slug=humble-lily");
    expect(rewrite("/e/abc123", "", config.rewrites)).toBe("/api/duck-edit?key=abc123");
  });

  it("hands the router every segment of an API path", () => {
    const to = rewrite("/api/duck/by-slug/humble-lily", "", config.rewrites);
    expect(new URL(to!, "http://x").searchParams.get("__path")).toBe("duck/by-slug/humble-lily");
  });

  it("carries the API's own query string behind __path", () => {
    const to = new URL(rewrite("/api/slug/check", "?s=sam", config.rewrites)!, "http://x");
    expect(to.pathname).toBe("/api/router");
    expect(to.searchParams.get("__path")).toBe("slug/check");
    expect(to.searchParams.get("s")).toBe("sam");
  });

  it("does not let a visitor override a parameter the rewrite sets", () => {
    const to = new URL(rewrite("/d/real", "?slug=forged", config.rewrites)!, "http://x");
    expect(to.searchParams.getAll("slug")).toEqual(["real"]);
  });

  it("leaves an unknown path alone", () => {
    expect(rewrite("/nope", "", config.rewrites)).toBeNull();
  });
});

describe("headers, read from vercel.json", () => {
  it("marks the bundle no-cache and the private page noindex", () => {
    expect(headersFor("/main.js", config.headers)["cache-control"]).toBe("no-cache");
    expect(headersFor("/e/abc", config.headers)["x-robots-tag"]).toBe("noindex, nofollow");
    expect(headersFor("/icon-192.png", config.headers)["cache-control"]).toBe(
      "public, max-age=86400",
    );
    expect(headersFor("/", config.headers)).toEqual({});
  });
});

describe("the local-database guard", () => {
  it("accepts only a file or in-memory database", () => {
    expect(isLocalDatabase("file:.local/dev.db")).toBe(true);
    expect(isLocalDatabase(":memory:")).toBe(true);
    expect(isLocalDatabase("libsql://pond-someone.turso.io")).toBe(false);
    expect(isLocalDatabase("https://example.com")).toBe(false);
  });
});

describe("who can reach the dev server", () => {
  // The admin password is printed on the screen, and with --remote the
  // database is the staging one. Only this machine, unless asked.
  it("is this machine only by default", () => {
    expect(hostFrom([])).toBe("127.0.0.1");
    expect(hostFrom(["--port", "4000"])).toBe("127.0.0.1");
  });

  it("opens to the network only when --host says so", () => {
    expect(hostFrom(["--host", "0.0.0.0"])).toBe("0.0.0.0");
  });
});

describe("where a file: database lives", () => {
  it("is inside the project for a relative path", () => {
    expect(localFile("/repo/pond", "file:.local/dev.db")).toBe("/repo/pond/.local/dev.db");
  });

  it("is exactly where an absolute path says", () => {
    expect(localFile("/repo/pond", "file:/tmp/x.db")).toBe("/tmp/x.db");
  });

  it("ignores a query string", () => {
    expect(localFile("/repo/pond", "file:.local/dev.db?mode=rwc")).toBe("/repo/pond/.local/dev.db");
  });
});
