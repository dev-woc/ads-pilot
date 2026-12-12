import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DAYCARE_HUB_DEFAULTS } from "@/lib/formulation/defaults";
import type { FieldErrors, FormulationFormValues } from "@/lib/formulation/types";
import { validateFormValues } from "@/lib/formulation/validate";
import {
  ADMIN_SECRET_REQUIRED,
  ENGINE_UNAVAILABLE,
  FIELDS_NEED_ATTENTION,
  VARIANTS_MAX,
  VARIANTS_MIN,
  adminSecretClientError,
  clientFieldErrors,
  preSubmitCheck,
} from "@/lib/formulate-ui/form-checks";

/**
 * `clientFieldErrors` is the form's fast-feedback pass; `validateFormValues` is the server's
 * authority. They are two implementations of one rule set, so most of what follows pins them
 * together: for every case, the set of keys the client flags must be exactly the set the server
 * flags. A divergence means either a value the user cannot submit but is not told about, or a
 * round-trip that comes back with an error the client had already accepted.
 *
 * The vitest config has no jsdom and no testing-library, so only pure logic is tested here.
 */

/** The defaults with an override applied, so each case states only what it is about. */
function values(overrides: Partial<FormulationFormValues> = {}): FormulationFormValues {
  return { ...DAYCARE_HUB_DEFAULTS, ...overrides };
}

function keys(errors: FieldErrors): string[] {
  return Object.keys(errors).sort();
}

describe("clientFieldErrors: the defaults", () => {
  it("produce no errors at all", () => {
    expect(clientFieldErrors(values())).toEqual({});
  });

  it("agree with the server on the defaults", () => {
    expect(validateFormValues(values())).toMatchObject({ ok: true });
  });

  it("still produce no errors for a copy, so nothing is stateful", () => {
    const copy = values();
    expect(clientFieldErrors(copy)).toEqual({});
    expect(clientFieldErrors(copy)).toEqual({});
  });
});

describe("clientFieldErrors: required text fields", () => {
  it("flags a blank productOffer", () => {
    const errors = clientFieldErrors(values({ productOffer: "" }));
    expect(errors.productOffer).toBe("Enter the product or offer.");
    expect(keys(errors)).toEqual(["productOffer"]);
  });

  it("flags a whitespace-only productOffer", () => {
    expect(clientFieldErrors(values({ productOffer: "   " })).productOffer).toBeDefined();
  });

  it("flags a blank targetCustomer", () => {
    const errors = clientFieldErrors(values({ targetCustomer: "" }));
    expect(keys(errors)).toEqual(["targetCustomer"]);
  });

  it("flags a blank geoCenterLabel", () => {
    const errors = clientFieldErrors(values({ geoCenterLabel: "" }));
    expect(keys(errors)).toEqual(["geoCenterLabel"]);
  });
});

describe("clientFieldErrors: weekly budget", () => {
  it("accepts a whole number", () => {
    expect(clientFieldErrors(values({ weeklyBudget: "250" })).weeklyBudget).toBeUndefined();
  });

  it("accepts two decimal places", () => {
    expect(clientFieldErrors(values({ weeklyBudget: "249.50" })).weeklyBudget).toBeUndefined();
  });

  it("rejects three decimal places", () => {
    expect(clientFieldErrors(values({ weeklyBudget: "249.505" })).weeklyBudget).toBeDefined();
  });

  it("rejects a non-numeric value", () => {
    expect(clientFieldErrors(values({ weeklyBudget: "abc" })).weeklyBudget).toBeDefined();
  });

  it("rejects zero as not more than $0", () => {
    const errors = clientFieldErrors(values({ weeklyBudget: "0" }));
    expect(errors.weeklyBudget).toBe("The weekly budget must be more than $0.");
  });

  it("rejects a negative value", () => {
    expect(clientFieldErrors(values({ weeklyBudget: "-5" })).weeklyBudget).toBeDefined();
  });

  it("rejects an empty value", () => {
    expect(clientFieldErrors(values({ weeklyBudget: "" })).weeklyBudget).toBeDefined();
  });
});

describe("clientFieldErrors: minWeeklyLeads", () => {
  it("accepts a blank value, meaning no floor", () => {
    expect(clientFieldErrors(values({ minWeeklyLeads: "" })).minWeeklyLeads).toBeUndefined();
  });

  it("accepts 1", () => {
    expect(clientFieldErrors(values({ minWeeklyLeads: "1" })).minWeeklyLeads).toBeUndefined();
  });

  it("rejects 0", () => {
    expect(clientFieldErrors(values({ minWeeklyLeads: "0" })).minWeeklyLeads).toBeDefined();
  });

  it("rejects a fraction", () => {
    expect(clientFieldErrors(values({ minWeeklyLeads: "2.5" })).minWeeklyLeads).toBeDefined();
  });

  it("rejects a non-numeric value", () => {
    expect(clientFieldErrors(values({ minWeeklyLeads: "five" })).minWeeklyLeads).toBeDefined();
  });
});

describe("clientFieldErrors: geo radius", () => {
  it("accepts exactly 0.63 miles, the inclusive floor", () => {
    const v = values({ geoRadius: "0.63", geoDistanceUnit: "mile" });
    expect(clientFieldErrors(v).geoRadius).toBeUndefined();
  });

  it("rejects 0.62 miles, one hundredth below the floor", () => {
    // The reason this is compared in integer hundredths: `0.62 * 100` is 61.99999999999999, and
    // a float comparison would let this through.
    const errors = clientFieldErrors(values({ geoRadius: "0.62", geoDistanceUnit: "mile" }));
    expect(errors.geoRadius).toBe("Meta's targeting allows between 0.63 and 50 miles.");
  });

  it("accepts exactly 50 miles, the inclusive ceiling", () => {
    expect(
      clientFieldErrors(values({ geoRadius: "50", geoDistanceUnit: "mile" })).geoRadius,
    ).toBeUndefined();
  });

  it("rejects 50.01 miles", () => {
    expect(
      clientFieldErrors(values({ geoRadius: "50.01", geoDistanceUnit: "mile" })).geoRadius,
    ).toBeDefined();
  });

  it("accepts exactly 1 kilometer, the floor in the other unit", () => {
    expect(
      clientFieldErrors(values({ geoRadius: "1", geoDistanceUnit: "kilometer" })).geoRadius,
    ).toBeUndefined();
  });

  it("rejects 0.99 kilometers, which is over the mile floor but under the km floor", () => {
    const errors = clientFieldErrors(
      values({ geoRadius: "0.99", geoDistanceUnit: "kilometer" }),
    );
    expect(errors.geoRadius).toBe("Meta's targeting allows between 1 and 80 kilometers.");
  });

  it("accepts exactly 80 kilometers, the ceiling", () => {
    expect(
      clientFieldErrors(values({ geoRadius: "80", geoDistanceUnit: "kilometer" })).geoRadius,
    ).toBeUndefined();
  });

  it("rejects 80.01 kilometers", () => {
    expect(
      clientFieldErrors(values({ geoRadius: "80.01", geoDistanceUnit: "kilometer" })).geoRadius,
    ).toBeDefined();
  });

  it("rejects a blank radius", () => {
    expect(clientFieldErrors(values({ geoRadius: "" })).geoRadius).toBeDefined();
  });
});

describe("clientFieldErrors: latitude and longitude", () => {
  it("accepts both coordinates", () => {
    const errors = clientFieldErrors(values({ geoLat: "39.7817", geoLon: "-89.6501" }));
    expect(errors.geoLat).toBeUndefined();
    expect(errors.geoLon).toBeUndefined();
  });

  it("accepts neither coordinate, leaving the pair blank", () => {
    const errors = clientFieldErrors(values({ geoLat: "", geoLon: "" }));
    expect(errors.geoLat).toBeUndefined();
    expect(errors.geoLon).toBeUndefined();
  });

  it("rejects a lone latitude and flags BOTH fields", () => {
    const errors = clientFieldErrors(values({ geoLat: "39.7817", geoLon: "" }));
    expect(errors.geoLat).toBe("Set both latitude and longitude, or leave both blank.");
    expect(errors.geoLon).toBe("Set both latitude and longitude, or leave both blank.");
  });

  it("rejects a lone longitude and flags BOTH fields", () => {
    const errors = clientFieldErrors(values({ geoLat: "", geoLon: "-89.6501" }));
    expect(errors.geoLat).toBe("Set both latitude and longitude, or leave both blank.");
    expect(errors.geoLon).toBe("Set both latitude and longitude, or leave both blank.");
  });

  it("treats a whitespace-only coordinate as blank", () => {
    const errors = clientFieldErrors(values({ geoLat: "  ", geoLon: "" }));
    expect(errors.geoLat).toBeUndefined();
  });

  it("rejects a latitude above 90", () => {
    const errors = clientFieldErrors(values({ geoLat: "90.1", geoLon: "0" }));
    expect(errors.geoLat).toBe("Latitude must be between -90 and 90.");
    expect(errors.geoLon).toBeUndefined();
  });

  it("accepts the latitude bounds themselves", () => {
    expect(clientFieldErrors(values({ geoLat: "-90", geoLon: "0" })).geoLat).toBeUndefined();
    expect(clientFieldErrors(values({ geoLat: "90", geoLon: "0" })).geoLat).toBeUndefined();
  });

  it("rejects a longitude below -180", () => {
    const errors = clientFieldErrors(values({ geoLat: "0", geoLon: "-180.5" }));
    expect(errors.geoLon).toBe("Longitude must be between -180 and 180.");
    expect(errors.geoLat).toBeUndefined();
  });

  it("rejects a non-decimal latitude", () => {
    const errors = clientFieldErrors(values({ geoLat: "north", geoLon: "0" }));
    expect(errors.geoLat).toBe("Enter a decimal latitude like 39.7817.");
  });
});

describe("clientFieldErrors: variants", () => {
  it("accepts the bounds, 1 through 5", () => {
    for (let n = VARIANTS_MIN; n <= VARIANTS_MAX; n += 1) {
      expect(clientFieldErrors(values({ variants: String(n) })).variants).toBeUndefined();
    }
  });

  it("rejects 0", () => {
    expect(clientFieldErrors(values({ variants: "0" })).variants).toBeDefined();
  });

  it("rejects 6, one above the ceiling", () => {
    expect(clientFieldErrors(values({ variants: "6" })).variants).toBe(
      "Use a whole number from 1 to 5.",
    );
  });

  it("rejects a blank value", () => {
    expect(clientFieldErrors(values({ variants: "" })).variants).toBeDefined();
  });

  it("rejects a fraction", () => {
    expect(clientFieldErrors(values({ variants: "2.5" })).variants).toBeDefined();
  });

  it("keeps the variant bounds at 1 and 5, matching creative/limits.py", () => {
    expect(VARIANTS_MIN).toBe(1);
    expect(VARIANTS_MAX).toBe(5);
  });
});

describe("clientFieldErrors agrees with the server on which fields are wrong", () => {
  // Each case is a value set the client should reject, paired with what the server says about it.
  // Comparing the key SETS (not the messages) is the useful assertion: the client must not pass
  // something the server will bounce, nor bounce something the server would accept.
  const cases: Array<[string, FormulationFormValues]> = [
    ["blank product offer", values({ productOffer: "" })],
    ["blank target customer", values({ targetCustomer: "" })],
    ["blank geo center", values({ geoCenterLabel: "" })],
    ["zero budget", values({ weeklyBudget: "0" })],
    ["malformed budget", values({ weeklyBudget: "2.5.0" })],
    ["zero min leads", values({ minWeeklyLeads: "0" })],
    ["radius below the mile floor", values({ geoRadius: "0.62" })],
    ["radius above the km ceiling", values({ geoRadius: "80.01", geoDistanceUnit: "kilometer" })],
    ["lone latitude", values({ geoLat: "39.7817", geoLon: "" })],
    ["latitude out of range", values({ geoLat: "91", geoLon: "0" })],
    ["longitude out of range", values({ geoLat: "0", geoLon: "181" })],
    ["variants at zero", values({ variants: "0" })],
    ["variants above the cap", values({ variants: "9" })],
    ["everything at once", values({
      productOffer: "",
      targetCustomer: "",
      weeklyBudget: "x",
      minWeeklyLeads: "-1",
      geoCenterLabel: "",
      geoRadius: "0",
      variants: "0",
    })],
  ];

  it.each(cases)("agrees on: %s", (_label, v) => {
    const client = keys(clientFieldErrors(v));
    const server = validateFormValues(v);
    expect(server.ok).toBe(false);
    const serverKeys = server.ok ? [] : keys(server.fieldErrors);
    expect(client).toEqual(serverKeys);
  });

  it("accepts every value the server accepts, over the happy paths", () => {
    const accepted: FormulationFormValues[] = [
      values(),
      values({ weeklyBudget: "249.50" }),
      values({ minWeeklyLeads: "" }),
      values({ geoRadius: "0.63", geoDistanceUnit: "mile" }),
      values({ geoRadius: "1", geoDistanceUnit: "kilometer" }),
      values({ geoRadius: "50", geoDistanceUnit: "mile" }),
      values({ geoRadius: "80", geoDistanceUnit: "kilometer" }),
      values({ geoLat: "", geoLon: "" }),
      values({ variants: "1" }),
      values({ variants: "5" }),
      values({ useLlm: true }),
    ];
    for (const v of accepted) {
      expect(clientFieldErrors(v)).toEqual({});
      expect(validateFormValues(v).ok).toBe(true);
    }
  });
});

describe("adminSecretClientError", () => {
  it("pins the exact message", () => {
    expect(ADMIN_SECRET_REQUIRED).toBe("Enter the admin secret.");
  });

  it.each(["", "   ", "\t"])("rejects a blank secret (%j)", (secret) => {
    expect(adminSecretClientError(secret)).toBe("Enter the admin secret.");
  });

  it("accepts any non-blank secret", () => {
    expect(adminSecretClientError("x")).toBe("");
  });
});

/**
 * `preSubmitCheck` is the gate in front of `formulateCampaign`: the workspace only makes the
 * network call when it returns `ok: true`.
 */
describe("preSubmitCheck", () => {
  it("passes the defaults with a secret when the engine is available", () => {
    expect(preSubmitCheck(values(), "s3cret", true)).toEqual({ ok: true });
  });

  it("blocks an empty secret, with the secret error and no field errors", () => {
    expect(preSubmitCheck(values(), "", true)).toEqual({
      ok: false,
      fieldErrors: {},
      adminSecretError: ADMIN_SECRET_REQUIRED,
      error: "",
    });
  });

  it("blocks a whitespace-only secret", () => {
    const result = preSubmitCheck(values(), "  \t ", true);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.adminSecretError).toBe(ADMIN_SECRET_REQUIRED);
  });

  it("reports field and secret errors together", () => {
    const result = preSubmitCheck(values({ productOffer: "" }), "", true);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(keys(result.fieldErrors)).toEqual(["productOffer"]);
    expect(result.adminSecretError).toBe(ADMIN_SECRET_REQUIRED);
    expect(result.error).toBe(FIELDS_NEED_ATTENTION);
  });

  it("clears the secret error once the secret is filled, even if fields still fail", () => {
    const result = preSubmitCheck(values({ productOffer: "" }), "x", true);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.adminSecretError).toBe("");
  });

  it("blocks everything when the engine is unavailable", () => {
    const result = preSubmitCheck(values(), "s3cret", false);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe(ENGINE_UNAVAILABLE);
  });

  it("pins the engine-unavailable copy", () => {
    expect(ENGINE_UNAVAILABLE).toBe(
      "Drafting runs only where the Python engine is installed, e.g. a local checkout. See the dashboard README.",
    );
  });

  it("returns only the engine banner when the engine is unavailable, even with bad input", () => {
    // Without the engine nothing can be drafted, so field/secret noise would only distract.
    expect(preSubmitCheck(values({ productOffer: "" }), "", false)).toEqual({
      ok: false,
      fieldErrors: {},
      adminSecretError: "",
      error: ENGINE_UNAVAILABLE,
    });
  });
});

/**
 * WAY-164 (C): an empty admin secret must never reach the `formulateCampaign` server action.
 *
 * There is no jsdom or testing-library in this project (and no new dependencies are allowed), so
 * the workspace cannot be rendered here. Instead this pins the structure of its submit handler:
 * the gate is `preSubmitCheck`, it runs before the one `formulateCampaign` call, and a failed
 * check returns before that call. Together with the `preSubmitCheck` tests above (which show an
 * empty secret fails the gate), that proves no network call is made for an empty secret.
 */
describe("FormulateWorkspace submit gate (source structure)", () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const workspace = readFileSync(
    path.join(dir, "../app/formulate/formulate-workspace.tsx"),
    "utf8",
  );
  const form = readFileSync(path.join(dir, "../app/formulate/formulation-form.tsx"), "utf8");

  function handleSubmitBody(): string {
    const start = workspace.indexOf("async function handleSubmit(");
    const end = workspace.indexOf("function handleReset(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return workspace.slice(start, end);
  }

  it("calls formulateCampaign exactly once in the whole workspace, inside handleSubmit", () => {
    expect(workspace.match(/formulateCampaign\(/g)).toHaveLength(1);
    expect(handleSubmitBody()).toContain("formulateCampaign(");
  });

  it("returns before formulateCampaign when the engine is unavailable or preSubmitCheck fails", () => {
    const body = handleSubmitBody();
    const call = body.indexOf("formulateCampaign(");
    const engineGuard = body.search(/if \(!engineAvailable\) return;/);
    const gate = body.indexOf("preSubmitCheck(values, adminSecret, engineAvailable)");
    const failBranch = body.search(/if \(!check\.ok\) \{[^}]*\breturn;\s*\}/);
    expect(engineGuard).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(-1);
    expect(failBranch).toBeGreaterThan(gate);
    expect(engineGuard).toBeLessThan(call);
    expect(failBranch).toBeLessThan(call);
  });

  it("the gate it uses fails for an empty secret on otherwise-valid defaults", () => {
    const result = preSubmitCheck(values(), "", true);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.adminSecretError).toBe("Enter the admin secret.");
    expect(result.error).toBe("");
  });

  it("disables the Draft campaign button from the engineAvailable prop, on every form render", () => {
    // Derived from the prop rather than stored state, so returning from the review step via
    // "Back to form" cannot re-enable it.
    expect(workspace).toContain("submitDisabled={!engineAvailable}");
    expect(form).toMatch(/disabled=\{pending \|\| submitDisabled\}/);
    expect(form).toContain('"Draft campaign"');
  });

  it("shows the engine notice as a status region and clears every error on reset", () => {
    expect(workspace).toMatch(/<div className="notice" role="status">\s*\{ENGINE_UNAVAILABLE\}/);
    const start = workspace.indexOf("function handleReset(");
    const end = workspace.indexOf("function handleRegenerate(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const reset = workspace.slice(start, end);
    expect(reset).toContain("setFieldErrors({})");
    expect(reset).toContain('setAdminSecretError("")');
    expect(reset).toContain('setError("")');
  });

  it("labels the LLM option as possibly spending paid credit", () => {
    expect(form).toContain("Use LLM if configured (may spend paid Anthropic credit)");
    expect(form).toContain("checked={values.useLlm}");
  });
});
