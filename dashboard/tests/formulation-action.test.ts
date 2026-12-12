// formulateWithDeps (the server action's testable core): the auth gate must run before
// validation and before any process is spawned, and the validation/engine wiring must be right.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { DAYCARE_HUB_DEFAULTS } from "../lib/formulation/defaults";
import { formulateWithDeps } from "../lib/formulation/formulate";
import type { ExecFileLike } from "../lib/formulation/engine";
import type { CampaignFormulation, FormulationFormValues } from "../lib/formulation/types";

const FIXTURE = path.resolve(__dirname, "fixtures", "formulation", "daycare-hub.formulation.json");
const FORMULATION = JSON.parse(readFileSync(FIXTURE, "utf8")) as CampaignFormulation;

const SECRET = "s3cret-value";
const WRONG_SECRET = "wrong-secret!";

/** Records whether it was called at all, so "never spawned" can be asserted directly. */
function spyExecFile(): { execFile: ExecFileLike; calls: () => number } {
  let calls = 0;
  const execFile: ExecFileLike = (_file, _args, _options, callback) => {
    calls += 1;
    queueMicrotask(() => callback(null, JSON.stringify(FORMULATION), ""));
    return undefined;
  };
  return { execFile, calls: () => calls };
}

function values(overrides: Partial<FormulationFormValues> = {}): FormulationFormValues {
  return { ...DAYCARE_HUB_DEFAULTS, ...overrides };
}

const ENV = { DASHBOARD_ADMIN_SECRET: SECRET, ENGINE_SRC: "/repo/engine/src" };

describe("formulateWithDeps: the auth gate runs first", () => {
  it("rejects a wrong, empty or missing secret without spawning the engine", async () => {
    const spy = spyExecFile();
    const cases: Array<string | undefined> = [undefined, "", "nope", WRONG_SECRET, "short", SECRET + "x"];
    for (const adminSecret of cases) {
      const result = await formulateWithDeps(
        DAYCARE_HUB_DEFAULTS,
        adminSecret as string,
        { execFile: spy.execFile, env: ENV },
      );
      expect(result, String(adminSecret)).toEqual({ ok: false, error: "Not authorized" });
    }
    expect(spy.calls()).toBe(0);
  });

  it("rejects everything when DASHBOARD_ADMIN_SECRET is unset or empty", async () => {
    const spy = spyExecFile();
    for (const env of [{}, { DASHBOARD_ADMIN_SECRET: "" }, { DASHBOARD_ADMIN_SECRET: undefined }]) {
      const result = await formulateWithDeps(DAYCARE_HUB_DEFAULTS, SECRET, { execFile: spy.execFile, env });
      expect(result).toEqual({ ok: false, error: "Not authorized" });
    }
    expect(spy.calls()).toBe(0);
  });

  it("rejects an unauthorized caller before validating, even with invalid values", async () => {
    // The auth error must win: a bad secret must not reveal which fields are invalid.
    const spy = spyExecFile();
    const result = await formulateWithDeps(
      values({ productOffer: "", weeklyBudget: "abc" }),
      WRONG_SECRET,
      { execFile: spy.execFile, env: ENV },
    );
    expect(result).toEqual({ ok: false, error: "Not authorized" });
    expect(spy.calls()).toBe(0);
  });

  it("rejects a non-string secret", async () => {
    const spy = spyExecFile();
    for (const adminSecret of [null, undefined, 123, {}]) {
      const result = await formulateWithDeps(DAYCARE_HUB_DEFAULTS, adminSecret as unknown as string, {
        execFile: spy.execFile,
        env: ENV,
      });
      expect(result).toEqual({ ok: false, error: "Not authorized" });
    }
    expect(spy.calls()).toBe(0);
  });
});

describe("formulateWithDeps: validation", () => {
  it("returns the field errors for invalid values without spawning the engine", async () => {
    const spy = spyExecFile();
    const result = await formulateWithDeps(
      values({ weeklyBudget: "0", geoRadius: "999", variants: "9" }),
      SECRET,
      { execFile: spy.execFile, env: ENV },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe("Invalid input");
    expect(result.fieldErrors).toHaveProperty("weeklyBudget");
    expect(result.fieldErrors).toHaveProperty("geoRadius");
    expect(result.fieldErrors).toHaveProperty("variants");
    expect(spy.calls()).toBe(0);
  });

  it("never includes the admin secret in the result", async () => {
    const spy = spyExecFile();
    const result = await formulateWithDeps(DAYCARE_HUB_DEFAULTS, SECRET, {
      execFile: spy.execFile,
      env: ENV,
    });
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });
});

describe("formulateWithDeps: success", () => {
  it("spawns once and returns the formulation", async () => {
    const spy = spyExecFile();
    const result = await formulateWithDeps(DAYCARE_HUB_DEFAULTS, SECRET, {
      execFile: spy.execFile,
      env: ENV,
    });

    expect(spy.calls()).toBe(1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.formulation.brief.budget_split.weekly_cap).toBe("250.00");
  });

  it("passes the validated variants and useLlm through to the engine", async () => {
    const calls: Array<readonly string[]> = [];
    const execFile: ExecFileLike = (_file, args, _options, callback) => {
      calls.push(args);
      queueMicrotask(() => callback(null, JSON.stringify(FORMULATION), ""));
      return undefined;
    };

    await formulateWithDeps(values({ variants: "5", useLlm: false }), SECRET, {
      execFile,
      env: ENV,
    });
    expect(calls[0]).toEqual(expect.arrayContaining(["--variants", "5", "--no-llm"]));

    await formulateWithDeps(values({ variants: "1", useLlm: true }), SECRET, { execFile, env: ENV });
    expect(calls[1]).toEqual(expect.arrayContaining(["--variants", "1"]));
    expect(calls[1]).not.toContain("--no-llm");
  });

  it("propagates an engine error unchanged", async () => {
    const execFile: ExecFileLike = (_file, _args, _options, callback) => {
      const err = new Error("exit 2") as Error & { code: number };
      err.code = 2;
      queueMicrotask(() => callback(err, "", "error: something the engine rejected"));
      return undefined;
    };
    const result = await formulateWithDeps(DAYCARE_HUB_DEFAULTS, SECRET, { execFile, env: ENV });

    expect(result).toEqual({ ok: false, error: "something the engine rejected" });
  });
});
