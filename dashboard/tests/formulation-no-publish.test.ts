// The /formulate screen must never publish, and must never be able to.
//
// The PRD's formulation scope is a drafting tool: the operator reviews the draft and enters it
// into Ads Manager by hand. So the guarantee is structural, not a matter of a button being
// absent from today's UI: nothing in the backend half may reach an ads API, and the only program
// it may run is the offline `ads_pilot_engine.formulate` CLI (whose own docstring states it calls
// no live ads API and moves no budget).
//
// This test reads source text. `fetch(` is what an ads call would actually go through, and the
// Meta adapter's own constants (`graph.facebook.com`, `MetaLiveAdapter`, `META_ACCESS_TOKEN`)
// are what an accidental import would drag in; scanning for the literal strings catches a
// reference in any form - a call, a re-export, a dynamic import, or a string built at runtime.
//
// The adapter module lives in the engine at `ads_pilot_engine.adapters` (`meta_live.py` holds
// `GRAPH_HOST = "https://graph.facebook.com"` and `class MetaLiveAdapter`); there is no adapter
// module in `dashboard/lib` at all, and this test keeps it that way.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { runFormulateEngine, type ExecFileLike } from "../lib/formulation/engine";
import type { CampaignBriefInput } from "../lib/formulation/types";

const DASHBOARD = path.resolve(__dirname, "..");
const FORMULATION_DIR = path.join(DASHBOARD, "lib", "formulation");
const ACTIONS = path.join(DASHBOARD, "app", "formulate", "actions.ts");

/**
 * Every source file the /formulate backend half consists of: all of `lib/formulation/`, plus the
 * server action. This is the set the no-publish guarantee has to hold over.
 */
function backendFiles(): string[] {
  const files = readdirSync(FORMULATION_DIR)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => path.join(FORMULATION_DIR, name));
  files.push(ACTIONS);
  return files;
}

/** A relative path, for a readable failure message. */
function rel(file: string): string {
  return path.relative(DASHBOARD, file);
}

/**
 * Remove comments, leaving the executable source.
 *
 * Used only by the structural checks that look for a *construct* (`shell: true`, `exec(`) rather
 * than a token: `engine.ts` documents the guarantee in prose ("no `shell: true`, no string
 * interpolation"), and a comment saying what the code does NOT do must not fail the test that
 * proves it does not. The token scans below deliberately run on the raw text, comments included.
 *
 * String-aware, so a `//` inside a string literal is not mistaken for a comment.
 */
function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (quote) {
      out += char;
      if (char === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (char === quote) quote = null;
      i += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
      i += 1;
      continue;
    }
    if (char === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}

/**
 * Substrings that would mean the backend can reach an ads API. Each is a literal an actual ads
 * call or the Meta adapter needs, so none can appear even in a comment without being a real
 * signal that something was wired up.
 *
 * `facebook.com` alone is deliberately NOT banned: `lib/formulation/validate.ts` cites Meta's
 * public *documentation* URL (`developers.facebook.com/docs/...`) as the source of its radius
 * rules. That is a citation, not an endpoint - only the Graph API host is an ads call.
 */
const ADS_API_TOKENS = [
  "fetch(", // the only way a browser/Node call would leave the process
  "graph.facebook.com", // the Graph API host (`meta_live.py::GRAPH_HOST`)
  "ads_pilot_engine.adapters", // the Meta adapter package
  "meta_live", // the live adapter module
  "MetaLiveAdapter",
  "MockMetaAdapter",
  "build_adapter", // the adapter factory
  "META_ACCESS_TOKEN", // the credential a live adapter call would need
  "META_AD_ACCOUNT_ID",
  "XMLHttpRequest",
  "axios",
  "sendBeacon",
  "new WebSocket",
];

describe("the /formulate backend cannot call an ads API", () => {
  it("covers every file in lib/formulation plus the server action", () => {
    const names = backendFiles().map(rel).sort();
    // A guard on the test itself: if the backend half grows a file, it must be scanned too.
    expect(names).toEqual([
      "app/formulate/actions.ts",
      "lib/formulation/defaults.ts",
      "lib/formulation/derive.ts",
      "lib/formulation/engine-availability.ts",
      "lib/formulation/engine.ts",
      "lib/formulation/export.ts",
      "lib/formulation/formulate.ts",
      "lib/formulation/types.ts",
      "lib/formulation/validate.ts",
    ]);
  });

  it.each(ADS_API_TOKENS)("never contains %s", (token) => {
    for (const file of backendFiles()) {
      expect(readFileSync(file, "utf8"), `${rel(file)} must not contain "${token}"`).not.toContain(
        token,
      );
    }
  });

  it("contains no `fetch(` with any spacing", () => {
    // `fetch (` would slip past a plain substring check for "fetch(".
    for (const file of backendFiles()) {
      expect(readFileSync(file, "utf8"), rel(file)).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it("imports nothing from an ads/adapters module, under any path", () => {
    // Belt and braces over the token scan: no import specifier may name an adapter, and none may
    // point outside the formulation package (where an ads module would have to live).
    const allowed = new Set([
      "./types",
      "./engine",
      "./formulate",
      "./validate",
      "./export",
      "./defaults",
      "./derive",
      "@/lib/formulation/formulate",
      "@/lib/formulation/types",
      "@/lib/admin-auth",
      "node:child_process",
      "node:fs", // engine-availability.ts: a read-only existsSync probe
      "node:fs/promises",
      "node:os",
      "node:path",
    ]);
    for (const file of backendFiles()) {
      for (const match of readFileSync(file, "utf8").matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
        expect(allowed.has(match[1]), `${rel(file)} imports ${match[1]}`).toBe(true);
      }
    }
  });

  it("never writes to the database", () => {
    // "Publishes nothing" also means "records nothing": the action's own header promises it
    // writes nothing, so it must not reach the db module the rest of the dashboard uses.
    for (const file of backendFiles()) {
      const source = readFileSync(file, "utf8");
      expect(source, rel(file)).not.toContain("@/lib/db");
      expect(source, rel(file)).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i);
    }
  });

  it("has no adapter module anywhere in dashboard/lib", () => {
    // The Meta adapter belongs to the engine; the dashboard must not grow its own.
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/adapter|meta/i.test(name)) found.push(rel(full));
      }
    };
    walk(path.join(DASHBOARD, "lib"));
    expect(found).toEqual([]);
  });
});

describe("the only program the backend runs is the offline formulate CLI", () => {
  const INPUT: CampaignBriefInput = {
    product_offer: "Daycare enrollment for infants and preschoolers (ages 0-5)",
    target_customer: "Parents of children aged 0-5 living or working near the daycare",
    weekly_budget: "250",
    goal: "minimize_cpa_leads",
    min_weekly_leads: 5,
    geo: {
      center_label: "Daycare Hub, Springfield",
      lat: "39.7817",
      lon: "-89.6501",
      radius: "10",
      distance_unit: "mile",
    },
    platform: "meta",
  };

  /** Captures the argv of the one spawn, so the invoked module can be read off it. */
  function captureArgs(): { execFile: ExecFileLike; args: () => readonly string[] } {
    let captured: readonly string[] = [];
    const execFile: ExecFileLike = (_file, args, _options, callback) => {
      captured = args;
      queueMicrotask(() => callback(null, "{}", ""));
      return undefined;
    };
    return { execFile, args: () => captured };
  }

  it("invokes `-m ads_pilot_engine.formulate`, and no other module", async () => {
    const { execFile, args } = captureArgs();
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, {
      execFile,
      env: { ENGINE_SRC: "/repo/engine/src" },
    });

    const argv = [...args()];
    // Every `-m <module>` pair in the argv, of which there must be exactly one.
    const modules = argv.flatMap((arg, i) => (arg === "-m" ? [argv[i + 1]] : []));
    expect(modules).toEqual(["ads_pilot_engine.formulate"]);
    // And nothing that could publish even if the module were swapped: no `-c`, no `--publish`,
    // no `--live`, no URL and no `--output` write.
    expect(argv).not.toContain("-c");
    expect(argv.join(" ")).not.toMatch(/--(publish|live|apply|deploy|upload|sync)\b/);
    expect(argv.join(" ")).not.toMatch(/https?:\/\//);
  });

  it("names no engine module other than formulate in engine.ts", () => {
    // The source-level counterpart: `-m` is built from a literal there, so a second module name
    // (e.g. an optimizer or adapter entry point) would show up in the file.
    const source = readFileSync(path.join(FORMULATION_DIR, "engine.ts"), "utf8");
    const referenced = new Set(
      [...source.matchAll(/ads_pilot_engine\.([a-z_]+)/g)].map((m) => m[1]),
    );
    expect([...referenced]).toEqual(["formulate"]);
  });

  it("spawns with a shell-free execFile, so no argument can become a command", async () => {
    // `execFile` is called with an argv array, never a command string, and the options carry no
    // `shell: true`. Together with the allow-listed child env this is what keeps a form value
    // from being interpreted as a command.
    const source = stripComments(readFileSync(path.join(FORMULATION_DIR, "engine.ts"), "utf8"));
    expect(source).not.toMatch(/shell\s*:\s*true/);
    expect(source).not.toMatch(/\bexec\s*\(/); // exec() (a shell) vs execFile()

    const seen: Array<{ env: Record<string, string>; timeout: number; maxBuffer: number }> = [];
    const execFile: ExecFileLike = (_file, _args, options, callback) => {
      seen.push(options as { env: Record<string, string>; timeout: number; maxBuffer: number });
      queueMicrotask(() => callback(null, "{}", ""));
      return undefined;
    };
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, {
      execFile,
      env: { PATH: "/usr/bin", ENGINE_SRC: "/repo/engine/src" },
    });
    expect(Object.keys(seen[0])).toEqual(["env", "timeout", "maxBuffer"]);
  });
});
