import { describe, expect, it } from "vitest";
import { isAdminSecretValid } from "../lib/admin-auth";
import { toggleKillSwitch } from "../lib/kill-switch";

function fakeSql() {
  const calls: unknown[][] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push([strings.join("?"), ...values]);
    return Promise.resolve([]);
  };
  return { sql, calls };
}

const SECRET = "s3cret-value";

describe("isAdminSecretValid", () => {
  it("rejects everything when the secret is unset or empty", () => {
    for (const env of [{}, { DASHBOARD_ADMIN_SECRET: "" }]) {
      expect(isAdminSecretValid("", env)).toBe(false);
      expect(isAdminSecretValid("x", env)).toBe(false);
      expect(isAdminSecretValid(undefined, env)).toBe(false);
    }
  });
  it("rejects non-strings, wrong and different-length values", () => {
    const env = { DASHBOARD_ADMIN_SECRET: SECRET };
    expect(isAdminSecretValid(null, env)).toBe(false);
    expect(isAdminSecretValid(new File(["x"], "f"), env)).toBe(false);
    expect(isAdminSecretValid("", env)).toBe(false);
    expect(isAdminSecretValid("wrong-secret!", env)).toBe(false);
    expect(isAdminSecretValid("short", env)).toBe(false);
  });
  it("accepts the exact secret", () => {
    expect(isAdminSecretValid(SECRET, { DASHBOARD_ADMIN_SECRET: SECRET })).toBe(true);
  });
});

describe("toggleKillSwitch", () => {
  it("is unauthorized with no SQL when the secret is unset", async () => {
    for (const secret of ["", SECRET, null, undefined]) {
      const { sql, calls } = fakeSql();
      const r = await toggleKillSwitch({ engaged: true, secret }, { sql, env: {} });
      expect(r).toEqual({ ok: false, error: "unauthorized" });
      expect(calls).toHaveLength(0);
    }
  });
  it("is unauthorized with no SQL for bad secrets", async () => {
    const env = { DASHBOARD_ADMIN_SECRET: SECRET };
    for (const secret of [null, undefined, "", "nope", "wrong-secret!", new File(["x"], "f")]) {
      const { sql, calls } = fakeSql();
      const r = await toggleKillSwitch({ engaged: true, secret }, { sql, env });
      expect(r).toEqual({ ok: false, error: "unauthorized" });
      expect(calls).toHaveLength(0);
    }
  });
  it("runs exactly one SQL call for the correct secret, including disengage", async () => {
    const env = { DASHBOARD_ADMIN_SECRET: SECRET };
    for (const engaged of [true, false]) {
      const { sql, calls } = fakeSql();
      const r = await toggleKillSwitch({ engaged, secret: SECRET }, { sql, env });
      expect(r).toEqual({ ok: true });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain(engaged);
      expect(JSON.stringify(calls[0])).not.toContain(SECRET);
    }
  });
  it("rejects a non-boolean engaged", async () => {
    const { sql, calls } = fakeSql();
    const r = await toggleKillSwitch(
      { engaged: "true", secret: SECRET },
      { sql, env: { DASHBOARD_ADMIN_SECRET: SECRET } },
    );
    expect(r).toEqual({ ok: false, error: "invalid" });
    expect(calls).toHaveLength(0);
  });
  it("reports not_configured when sql is null", async () => {
    const r = await toggleKillSwitch(
      { engaged: true, secret: SECRET },
      { sql: null, env: { DASHBOARD_ADMIN_SECRET: SECRET } },
    );
    expect(r).toEqual({ ok: false, error: "not_configured" });
  });
});
