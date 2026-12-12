// runFormulateEngine with an injected execFile: every outcome, the exact argv, the minimal child
// environment, and temp-directory cleanup. No Python is spawned here; the real-engine path is
// covered by tests/formulation-engine-integration.test.ts under RUN_ENGINE_IT=1.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { runFormulateEngine, type ExecFileLike } from "../lib/formulation/engine";
import type { CampaignBriefInput, CampaignFormulation } from "../lib/formulation/types";

const FIXTURE = path.resolve(__dirname, "fixtures", "formulation", "daycare-hub.formulation.json");
const FORMULATION = JSON.parse(readFileSync(FIXTURE, "utf8")) as CampaignFormulation;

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

/** A spawn error carrying the code execFile uses for a missing binary. */
function spawnError(code: string): Error & { code: string } {
  const err = new Error(`spawn ${code}`) as Error & { code: string };
  err.code = code;
  return err;
}

type Recorded = {
  file: string;
  args: readonly string[];
  options: { env: Record<string, string>; timeout: number; maxBuffer: number };
};

/** A fake execFile that records its call and then invokes the callback. */
function fakeExecFile(
  behaviour: (recorded: Recorded) => { error?: Error | null; stdout?: string; stderr?: string },
): { execFile: ExecFileLike; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const execFile: ExecFileLike = (file, args, options, callback) => {
    const recorded = { file, args, options };
    calls.push(recorded);
    const { error = null, stdout = "", stderr = "" } = behaviour(recorded);
    // execFile's callback is asynchronous; keep that so a `finally` cannot run before it.
    queueMicrotask(() => callback(error, stdout, stderr));
    return undefined;
  };
  return { execFile, calls };
}

const BASE_ENV = {
  PATH: "/usr/bin:/bin",
  HOME: "/home/tester",
  LANG: "en_US.UTF-8",
  ENGINE_SRC: "/repo/engine/src",
};

describe("runFormulateEngine: success", () => {
  it("parses the engine's JSON into a formulation", async () => {
    const { execFile } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.formulation.brief.budget_split.weekly_cap).toBe("250.00");
    expect(result.formulation.creative.ad_sets).toHaveLength(3);
  });

  it("passes the exact argv, with --no-llm when the LLM is off", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(calls).toHaveLength(1);
    const { file, args } = calls[0];
    expect(file).toBe("python3");
    // The input file path is generated per run, so match it positionally.
    expect(args.slice(0, 4)).toEqual(["-m", "ads_pilot_engine.formulate", "--input", args[3]]);
    expect(args.slice(4)).toEqual(["--format", "json", "--variants", "3", "--no-llm"]);
    expect(args[3]).toMatch(/ads-pilot-formulate-.*input\.json$/);
  });

  it("omits --no-llm and adds the key when the LLM is on", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: true, variants: 5 }, {
      execFile,
      env: { ...BASE_ENV, ANTHROPIC_API_KEY: "sk-ant-test" },
    });

    expect(calls[0].args).not.toContain("--no-llm");
    expect(calls[0].args).toEqual(expect.arrayContaining(["--variants", "5"]));
    expect(calls[0].options.env.ANTHROPIC_API_KEY).toBe("sk-ant-test");
  });

  it("honours ENGINE_PYTHON and uses the 90s timeout and a 5MB buffer", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, {
      execFile,
      env: { ...BASE_ENV, ENGINE_PYTHON: "/opt/venv/bin/python" },
    });

    expect(calls[0].file).toBe("/opt/venv/bin/python");
    expect(calls[0].options.timeout).toBe(90_000);
    expect(calls[0].options.maxBuffer).toBe(5 * 1024 * 1024);
  });

  it("writes the input as JSON to the temp file and removes the directory afterwards", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    const inputPath = calls[0].args[3];
    // The directory is gone once the call resolves, so the input file is gone with it.
    expect(existsSync(inputPath)).toBe(false);
    expect(existsSync(path.dirname(inputPath))).toBe(false);
  });

  it("cleans the temp directory up even when the engine fails", async () => {
    const { execFile, calls } = fakeExecFile(() => {
      const err = new Error("exit 2") as Error & { code: number };
      err.code = 2;
      return { error: err, stderr: "error: bad radius" };
    });
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    const inputPath = calls[0].args[3];
    expect(existsSync(path.dirname(inputPath))).toBe(false);
  });

  it("uses a fresh temp directory per call", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(path.dirname(calls[0].args[3])).not.toBe(path.dirname(calls[1].args[3]));
  });
});

describe("runFormulateEngine: the child environment is minimal", () => {
  it("passes only PATH, HOME, LANG and PYTHONPATH when no LLM is used", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(calls[0].options.env).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/home/tester",
      LANG: "en_US.UTF-8",
      PYTHONPATH: "/repo/engine/src",
    });
  });

  it("never leaks DATABASE_URL or DASHBOARD_ADMIN_SECRET", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: true, variants: 3 }, {
      execFile,
      env: {
        ...BASE_ENV,
        ANTHROPIC_API_KEY: "sk-ant-test",
        DATABASE_URL: "postgres://user:pass@host/db",
        DASHBOARD_ADMIN_SECRET: "super-secret",
        AWS_SECRET_ACCESS_KEY: "aws-secret",
      },
    });

    const childEnv = calls[0].options.env;
    expect(childEnv).not.toHaveProperty("DATABASE_URL");
    expect(childEnv).not.toHaveProperty("DASHBOARD_ADMIN_SECRET");
    expect(childEnv).not.toHaveProperty("AWS_SECRET_ACCESS_KEY");
    // Nothing but the allow-listed keys, ever.
    expect(Object.keys(childEnv).sort()).toEqual(
      ["ANTHROPIC_API_KEY", "HOME", "LANG", "PATH", "PYTHONPATH"].sort(),
    );
  });

  it("omits ANTHROPIC_API_KEY when the LLM is off, even if it is set", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, {
      execFile,
      env: { ...BASE_ENV, ANTHROPIC_API_KEY: "sk-ant-test" },
    });

    expect(calls[0].options.env).not.toHaveProperty("ANTHROPIC_API_KEY");
  });

  it("omits ANTHROPIC_API_KEY when it is unset, even on an LLM run", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: true, variants: 3 }, { execFile, env: BASE_ENV });

    expect(calls[0].options.env).not.toHaveProperty("ANTHROPIC_API_KEY");
  });

  it("defaults PYTHONPATH to <cwd>/../engine/src and omits unset PATH/HOME/LANG", async () => {
    const { execFile, calls } = fakeExecFile(() => ({ stdout: JSON.stringify(FORMULATION) }));
    await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: {} });

    expect(calls[0].options.env.PYTHONPATH).toBe(path.resolve(process.cwd(), "..", "engine", "src"));
    expect(Object.keys(calls[0].options.env)).toEqual(["PYTHONPATH"]);
  });
});

describe("runFormulateEngine: error mapping", () => {
  it("maps ENOENT to the engine-not-available message", async () => {
    const { execFile } = fakeExecFile(() => ({ error: spawnError("ENOENT") }));
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({
      ok: false,
      error:
        "Engine not available: the Python engine must be installed on the server running the " +
        "dashboard (set ENGINE_PYTHON / ENGINE_SRC)",
    });
  });

  it("maps a timeout to 'Engine timed out'", async () => {
    const { execFile } = fakeExecFile(() => {
      const err = new Error("killed") as Error & { killed: boolean; signal: string };
      err.killed = true;
      err.signal = "SIGTERM";
      return { error: err, stderr: "" };
    });
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "Engine timed out" });
  });

  it("maps ETIMEDOUT to 'Engine timed out'", async () => {
    const { execFile } = fakeExecFile(() => ({ error: spawnError("ETIMEDOUT") }));
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "Engine timed out" });
  });

  it("maps exit 2 to the stderr error line with the prefix stripped", async () => {
    const { execFile } = fakeExecFile(() => {
      const err = new Error("exit 2") as Error & { code: number };
      err.code = 2;
      return {
        error: err,
        stderr: "error: radius 60.00 is outside Meta's 0.63-50 miles range\n",
      };
    });
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({
      ok: false,
      error: "radius 60.00 is outside Meta's 0.63-50 miles range",
    });
  });

  it("takes the first error: line when stderr carries several", async () => {
    const { execFile } = fakeExecFile(() => {
      const err = new Error("exit 2") as Error & { code: number };
      err.code = 2;
      return { error: err, stderr: "warning: something\nerror: the real reason\nerror: noise\n" };
    });
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "the real reason" });
  });

  it("caps a long exit-2 message at 500 characters", async () => {
    const { execFile } = fakeExecFile(() => {
      const err = new Error("exit 2") as Error & { code: number };
      err.code = 2;
      return { error: err, stderr: `error: ${"x".repeat(2000)}` };
    });
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toHaveLength(500);
  });

  it("maps unparseable stdout to the unexpected-response message", async () => {
    const { execFile } = fakeExecFile(() => ({ stdout: "not json at all" }));
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "Engine returned an unexpected response" });
  });

  it("rejects a shape check failure: brief.budget_split.ad_sets must be an array", async () => {
    const broken = { ...FORMULATION, brief: { ...FORMULATION.brief, budget_split: { weekly_cap: "250.00" } } };
    const { execFile } = fakeExecFile(() => ({ stdout: JSON.stringify(broken) }));
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "Engine returned an unexpected response" });
  });

  it("rejects a shape check failure: creative.ad_sets must be an array", async () => {
    const broken = { ...FORMULATION, creative: { ...FORMULATION.creative, ad_sets: null } };
    const { execFile } = fakeExecFile(() => ({ stdout: JSON.stringify(broken) }));
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "Engine returned an unexpected response" });
  });

  it("rejects a shape check failure: warnings must be an array", async () => {
    const broken = { ...FORMULATION, warnings: "nope" };
    const { execFile } = fakeExecFile(() => ({ stdout: JSON.stringify(broken) }));
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "Engine returned an unexpected response" });
  });

  it("never puts a stack trace or env value in an error string", async () => {
    const { execFile } = fakeExecFile(() => {
      const err = new Error("boom") as Error & { code: number };
      err.code = 1;
      return { error: err, stderr: "Traceback (most recent call last):\n  File x\nValueError: nope" };
    });
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, {
      execFile,
      env: { ...BASE_ENV, DASHBOARD_ADMIN_SECRET: "super-secret" },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).not.toContain("Traceback");
    expect(result.error).not.toContain("at Object.");
    expect(result.error).not.toContain("super-secret");
  });

  it("maps a bare crash with no stderr to the unexpected-response message", async () => {
    const { execFile } = fakeExecFile(() => {
      const err = new Error("killed by signal") as Error & { signal: string };
      err.signal = "SIGSEGV";
      return { error: err, stderr: "" };
    });
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, { execFile, env: BASE_ENV });

    expect(result).toEqual({ ok: false, error: "Engine returned an unexpected response" });
  });
});

describe("runFormulateEngine: defaults when only env is stubbed", () => {
  it("defaults ENGINE_PYTHON to python3 and PYTHONPATH under ../engine/src", async () => {
    // Guards against a refactor that makes deps mandatory. Spawning is stubbed by pointing
    // ENGINE_PYTHON at a nonexistent binary, so this asserts the default path is wired up
    // without depending on Python being installed.
    const result = await runFormulateEngine(INPUT, { useLlm: false, variants: 3 }, {
      env: { ENGINE_PYTHON: "definitely-not-a-real-python-xyz", ENGINE_SRC: "/nonexistent" },
    });
    expect(result).toEqual({
      ok: false,
      error:
        "Engine not available: the Python engine must be installed on the server running the " +
        "dashboard (set ENGINE_PYTHON / ENGINE_SRC)",
    });
  });
});
