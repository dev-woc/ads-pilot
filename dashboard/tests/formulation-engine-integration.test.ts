// Real-engine integration test: spawns the actual Python formulation CLI through the real
// `execFile` path in lib/formulation/engine.ts. This is the only place Python runs.
//
// Skipped unless RUN_ENGINE_IT=1, because CI (and Vercel) may not have the Python engine
// installed; the unit tests cover every outcome with a fake execFile.
//
// Run it with:
//   cd dashboard && RUN_ENGINE_IT=1 npx vitest run tests/formulation-engine-integration.test.ts
//
// `ENGINE_SRC` defaults to `<repo>/engine/src` (see engine.ts), which is where the package
// source lives in a checkout, so no `pip install` is needed.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { runFormulateEngine } from "../lib/formulation/engine";
import type { CampaignBriefInput, CampaignFormulation } from "../lib/formulation/types";

const FIXTURE_DIR = path.resolve(__dirname, "fixtures", "formulation");
const INPUT = path.resolve(__dirname, "..", "..", "engine", "tests", "brief", "fixtures", "daycare_hub.json");

const enabled = process.env.RUN_ENGINE_IT === "1";

describe.skipIf(!enabled)("runFormulateEngine against the real Python engine", () => {
  it("generates the same draft as the recorded fixture", async () => {
    const input = JSON.parse(await readFile(INPUT, "utf8")) as CampaignBriefInput;
    // The fixture was recorded with the same flags: --no-llm --variants 3 (the defaults).
    const result = await runFormulateEngine(input, { useLlm: false, variants: 3 });

    expect(result.ok, result.ok ? "" : `engine error: ${result.error}`).toBe(true);
    if (!result.ok) return;

    const expected = JSON.parse(
      await readFile(path.join(FIXTURE_DIR, "daycare-hub.formulation.json"), "utf8"),
    ) as CampaignFormulation;

    // Exact match: the rule/template path is deterministic for a fixed input and flags.
    expect(result.formulation).toEqual(expected);
  }, 120_000);

  it("reports a clean error for input the engine rejects (exit 2)", async () => {
    const input = JSON.parse(await readFile(INPUT, "utf8")) as CampaignBriefInput;
    // 60 miles is outside Meta's 0.63-50 mile basic-targeting range, so pydantic rejects it.
    input.geo.radius = "60";
    const result = await runFormulateEngine(input, { useLlm: false, variants: 3 });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/radius/i);
    expect(result.error).not.toMatch(/Traceback/);
  }, 120_000);

  it("reports 'Engine not available' when the interpreter is missing", async () => {
    const input = JSON.parse(await readFile(INPUT, "utf8")) as CampaignBriefInput;
    const result = await runFormulateEngine(input, { useLlm: false, variants: 3 }, {
      env: { ...process.env, ENGINE_PYTHON: "definitely-not-a-real-python-xyz" },
    });

    expect(result).toEqual({
      ok: false,
      error:
        "Engine not available: the Python engine must be installed on the server running the " +
        "dashboard (set ENGINE_PYTHON / ENGINE_SRC)",
    });
  }, 120_000);
});
