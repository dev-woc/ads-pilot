// Up-front engine-availability hint for /formulate (WAY-164).
//
// `isEngineAvailable` decides whether the page shows the "engine not available" notice and
// disables "Draft campaign". Every input (env, the filesystem probe, cwd) is injected so these
// cases never depend on the machine running the tests, except the final real-filesystem check.

import path from "node:path";
import { describe, expect, it } from "vitest";

import { isEngineAvailable } from "@/lib/formulation/engine-availability";

const CWD = "/srv/app/dashboard";
const DEFAULT_SRC = path.resolve(CWD, "..", "engine", "src");

function recorder(result: boolean) {
  const calls: string[] = [];
  const exists = (p: string) => {
    calls.push(p);
    return result;
  };
  return { calls, exists };
}

describe("isEngineAvailable", () => {
  it("is false on Vercel without ENGINE_PYTHON, even if the source dir exists", () => {
    const { exists } = recorder(true);
    expect(isEngineAvailable({ VERCEL: "1" }, exists, CWD)).toBe(false);
  });

  it("trusts an explicit ENGINE_PYTHON, even on Vercel", () => {
    const { calls, exists } = recorder(false);
    expect(isEngineAvailable({ VERCEL: "1", ENGINE_PYTHON: "/usr/bin/python3" }, exists, CWD)).toBe(
      true,
    );
    expect(calls).toEqual([]);
  });

  it("treats an empty ENGINE_PYTHON as unset", () => {
    const { exists } = recorder(true);
    expect(isEngineAvailable({ VERCEL: "1", ENGINE_PYTHON: "" }, exists, CWD)).toBe(false);
  });

  it("locally checks the default <cwd>/../engine/src path", () => {
    const present = recorder(true);
    expect(isEngineAvailable({}, present.exists, CWD)).toBe(true);
    expect(present.calls).toEqual([DEFAULT_SRC]);

    const missing = recorder(false);
    expect(isEngineAvailable({}, missing.exists, CWD)).toBe(false);
    expect(missing.calls).toEqual([DEFAULT_SRC]);
  });

  it("checks ENGINE_SRC instead of the default when set", () => {
    const { calls, exists } = recorder(true);
    expect(isEngineAvailable({ ENGINE_SRC: "/opt/engine/src" }, exists, CWD)).toBe(true);
    expect(calls).toEqual(["/opt/engine/src"]);
  });

  it("is false when the filesystem probe throws", () => {
    const exists = () => {
      throw new Error("EACCES");
    };
    expect(isEngineAvailable({}, exists, CWD)).toBe(false);
  });

  it("finds the real engine/src next to dashboard/ in this repo", () => {
    expect(isEngineAvailable({}, undefined, path.resolve(__dirname, ".."))).toBe(true);
  });
});
