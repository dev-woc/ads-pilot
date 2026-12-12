// Client-safety of the formulation modules that client components import.
//
// `lib/formulation/types.ts`, `defaults.ts`, `export.ts` and `derive.ts` are pulled into the
// browser bundle by `app/formulate/*.tsx` (they hold the domain types, the daycare-hub defaults,
// the Markdown/JSON export helpers and the review/derive helpers). Anything they import at
// runtime is bundled for the browser, so a `node:` builtin, a `child_process` reference or a
// server-only sibling (`./engine`, which spawns Python, or `./formulate`, which reads the admin
// secret) would either break the build or drag server code toward the client.
//
// This test reads the source text rather than importing the modules: the point is to fail on the
// *import graph*, and importing a module that illegally pulls in `node:fs` could itself throw
// (or, worse, succeed under vitest's Node environment while still breaking in a browser). A
// source scan is the check that actually matches what the bundler will do.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const LIB = path.resolve(__dirname, "..", "lib", "formulation");

/** The four modules that must stay client-safe, by file name. */
const CLIENT_SAFE = ["types.ts", "defaults.ts", "export.ts", "derive.ts"] as const;

/**
 * Node builtins that would break a browser bundle. `node:`-prefixed specifiers are rejected
 * separately, so this list is only the bare form (`import "fs"`).
 */
const NODE_BUILTINS = new Set([
  "assert",
  "buffer",
  "child_process",
  "cluster",
  "crypto",
  "dgram",
  "dns",
  "events",
  "fs",
  "fs/promises",
  "http",
  "http2",
  "https",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "readline",
  "stream",
  "string_decoder",
  "tls",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "worker_threads",
  "zlib",
]);

/** The server-only siblings a client-safe module must never reach at runtime. */
const SERVER_ONLY = ["./engine", "./formulate", "@/lib/formulation/engine", "@/lib/formulation/formulate"];

/**
 * Every module specifier the source refers to, in any of the syntaxes a bundler follows:
 * static `import ... from "x"`, side-effect `import "x"`, dynamic `import("x")` and `require("x")`.
 */
function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /\bfrom\s+["']([^"']+)["']/g, // import X from "y" / export ... from "y"
    /\bimport\s+["']([^"']+)["']/g, // import "y"
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, // import("y")
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g, // require("y")
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.push(match[1]);
  }
  return specifiers;
}

function read(file: string): string {
  return readFileSync(path.join(LIB, file), "utf8");
}

describe("the client-safe formulation modules", () => {
  it.each(CLIENT_SAFE)("%s imports no node: builtin", (file) => {
    const offenders = importSpecifiers(read(file)).filter((s) => s.startsWith("node:"));
    expect(offenders, `${file} must not import a node: builtin`).toEqual([]);
  });

  it.each(CLIENT_SAFE)("%s imports no bare node builtin", (file) => {
    const offenders = importSpecifiers(read(file)).filter((s) => NODE_BUILTINS.has(s));
    expect(offenders, `${file} must not import a node builtin`).toEqual([]);
  });

  it.each(CLIENT_SAFE)("%s never mentions child_process", (file) => {
    // Checked as raw text, not just as an import: a reference reached through `require`, a
    // template string or a re-export would be just as fatal in the browser.
    expect(read(file)).not.toContain("child_process");
  });

  it.each(CLIENT_SAFE)("%s does not import the server-only ./engine or ./formulate", (file) => {
    const offenders = importSpecifiers(read(file)).filter((s) => SERVER_ONLY.includes(s));
    expect(offenders, `${file} must not import a server-only sibling`).toEqual([]);
  });

  it.each(CLIENT_SAFE)("%s uses no dynamic import or require", (file) => {
    // A dynamic form defeats static analysis and would hide a node builtin from the checks above.
    const source = read(file);
    expect(source, `${file} must not call require()`).not.toMatch(/\brequire\s*\(/);
    expect(source, `${file} must not use a dynamic import()`).not.toMatch(/\bimport\s*\(/);
  });

  it("only reaches ./types and ./export, so the client-side graph stays inside these four files", () => {
    // The strongest statement available: between them these modules import exactly two things -
    // the type-only `./types` (erased at compile time, no runtime imports of its own) and
    // `./export` (which `derive.ts` re-exports from, and which is itself one of the four modules
    // checked above). Nothing leaves this set, so nothing server-only can reach the browser. A
    // new specifier here is a deliberate decision, so this test should fail and be revisited
    // rather than silently widening what ships to the client.
    const specifiers = new Set(CLIENT_SAFE.flatMap((file) => importSpecifiers(read(file))));
    expect([...specifiers].sort()).toEqual(["./export", "./types"]);
  });

  it("keeps types.ts free of any import at all", () => {
    // It is the root of the client-side graph, so it must stay a pure declaration file.
    expect(importSpecifiers(read("types.ts"))).toEqual([]);
  });
});
