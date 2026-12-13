// validateFormValues: every rule the engine enforces, plus the defaults passing cleanly.

import { describe, expect, it } from "vitest";

import { DAYCARE_HUB_DEFAULTS } from "../lib/formulation/defaults";
import { validateFormValues } from "../lib/formulation/validate";
import type { FormulationFormValues } from "../lib/formulation/types";

function values(overrides: Partial<FormulationFormValues> = {}): FormulationFormValues {
  return { ...DAYCARE_HUB_DEFAULTS, ...overrides };
}

/** Assert a failure and return the field errors for further assertions. */
function errorsFor(overrides: Partial<FormulationFormValues>) {
  const result = validateFormValues(values(overrides));
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected validation to fail");
  return result.fieldErrors;
}

describe("validateFormValues: the daycare-hub defaults", () => {
  it("accepts them and builds the engine input", () => {
    const result = validateFormValues(DAYCARE_HUB_DEFAULTS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.variants).toBe(3);
    // LLM drafting is opt-in: it may spend paid Anthropic credit (WAY-164).
    expect(result.useLlm).toBe(false);
    expect(result.input).toEqual({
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
    });
  });

  it("emits money, lat and lon as strings, never floats", () => {
    const result = validateFormValues(DAYCARE_HUB_DEFAULTS);
    if (!result.ok) throw new Error("expected ok");
    expect(typeof result.input.weekly_budget).toBe("string");
    expect(typeof result.input.geo.radius).toBe("string");
    expect(typeof result.input.geo.lat).toBe("string");
    expect(typeof result.input.geo.lon).toBe("string");
    // min_weekly_leads is the one numeric field.
    expect(typeof result.input.min_weekly_leads).toBe("number");
  });

  it("trims the emitted strings", () => {
    const result = validateFormValues(
      values({
        productOffer: "  Daycare  ",
        targetCustomer: "  Parents  ",
        weeklyBudget: " 250 ",
        geoCenterLabel: "  Springfield  ",
        geoRadius: " 10 ",
        geoLat: " 39.7817 ",
        geoLon: " -89.6501 ",
      }),
    );
    if (!result.ok) throw new Error("expected ok");
    expect(result.input.product_offer).toBe("Daycare");
    expect(result.input.target_customer).toBe("Parents");
    expect(result.input.weekly_budget).toBe("250");
    expect(result.input.geo.center_label).toBe("Springfield");
    expect(result.input.geo.radius).toBe("10");
    expect(result.input.geo.lat).toBe("39.7817");
    expect(result.input.geo.lon).toBe("-89.6501");
  });
});

describe("validateFormValues: blank text fields", () => {
  it("rejects blank productOffer, targetCustomer and geoCenterLabel", () => {
    expect(errorsFor({ productOffer: "" })).toHaveProperty("productOffer");
    expect(errorsFor({ productOffer: "   " })).toHaveProperty("productOffer");
    expect(errorsFor({ targetCustomer: "" })).toHaveProperty("targetCustomer");
    expect(errorsFor({ targetCustomer: "\t\n" })).toHaveProperty("targetCustomer");
    expect(errorsFor({ geoCenterLabel: "" })).toHaveProperty("geoCenterLabel");
    expect(errorsFor({ geoCenterLabel: "  " })).toHaveProperty("geoCenterLabel");
  });
});

describe("validateFormValues: weeklyBudget", () => {
  it("accepts whole and 1-2 decimal amounts", () => {
    for (const weeklyBudget of ["250", "250.00", "249.5", "0.01", "1000000"]) {
      const result = validateFormValues(values({ weeklyBudget }));
      expect(result.ok, weeklyBudget).toBe(true);
    }
  });

  it("rejects zero, negatives, non-numerics and over-precision", () => {
    for (const weeklyBudget of ["0", "0.00", "-1", "-250", "abc", "1.005", "250.", ".5", "1e3", "250,00", ""]) {
      expect(errorsFor({ weeklyBudget }), weeklyBudget).toHaveProperty("weeklyBudget");
    }
  });

  it("distinguishes a malformed amount from a non-positive one", () => {
    expect(errorsFor({ weeklyBudget: "abc" }).weeklyBudget).toContain("2 decimal places");
    expect(errorsFor({ weeklyBudget: "0" }).weeklyBudget).toContain("more than $0");
  });
});

describe("validateFormValues: minWeeklyLeads", () => {
  it("accepts blank (becoming null) and integers of 1 or more", () => {
    const blank = validateFormValues(values({ minWeeklyLeads: "" }));
    if (!blank.ok) throw new Error("expected ok");
    expect(blank.input.min_weekly_leads).toBeNull();

    const five = validateFormValues(values({ minWeeklyLeads: "5" }));
    if (!five.ok) throw new Error("expected ok");
    expect(five.input.min_weekly_leads).toBe(5);

    expect(validateFormValues(values({ minWeeklyLeads: "1" })).ok).toBe(true);
    expect(validateFormValues(values({ minWeeklyLeads: "   " })).ok).toBe(true);
  });

  it("rejects zero, negatives, fractions and non-numerics", () => {
    for (const minWeeklyLeads of ["0", "-1", "1.5", "abc", "1e2", "5.0"]) {
      expect(errorsFor({ minWeeklyLeads }), minWeeklyLeads).toHaveProperty("minWeeklyLeads");
    }
  });
});

describe("validateFormValues: geoRadius", () => {
  it("accepts the mile range 0.63-50", () => {
    for (const geoRadius of ["0.63", "10", "50", "25.5"]) {
      const result = validateFormValues(values({ geoRadius, geoDistanceUnit: "mile" }));
      expect(result.ok, geoRadius).toBe(true);
    }
  });

  it("rejects outside the mile range", () => {
    for (const geoRadius of ["0.62", "0", "50.01", "60", "-10"]) {
      expect(errorsFor({ geoRadius, geoDistanceUnit: "mile" }), geoRadius).toHaveProperty("geoRadius");
    }
  });

  it("accepts the kilometer range 1-80 and rejects outside it", () => {
    for (const geoRadius of ["1", "10", "80"]) {
      expect(validateFormValues(values({ geoRadius, geoDistanceUnit: "kilometer" })).ok, geoRadius).toBe(true);
    }
    for (const geoRadius of ["0.99", "80.01", "100"]) {
      expect(errorsFor({ geoRadius, geoDistanceUnit: "kilometer" }), geoRadius).toHaveProperty("geoRadius");
    }
  });

  it("applies the range of the unit that is selected", () => {
    // 0.63 is valid in miles but below the 1 km floor.
    expect(validateFormValues(values({ geoRadius: "0.63", geoDistanceUnit: "mile" })).ok).toBe(true);
    expect(errorsFor({ geoRadius: "0.63", geoDistanceUnit: "kilometer" })).toHaveProperty("geoRadius");
    // 60 is valid in km but above the 50 mile ceiling.
    expect(validateFormValues(values({ geoRadius: "60", geoDistanceUnit: "kilometer" })).ok).toBe(true);
    expect(errorsFor({ geoRadius: "60", geoDistanceUnit: "mile" })).toHaveProperty("geoRadius");
  });

  it("rejects a malformed radius", () => {
    for (const geoRadius of ["abc", "", "1.005", "10."]) {
      expect(errorsFor({ geoRadius }), geoRadius).toHaveProperty("geoRadius");
    }
  });
});

describe("validateFormValues: geoLat and geoLon", () => {
  it("accepts both blank as null", () => {
    const result = validateFormValues(values({ geoLat: "", geoLon: "" }));
    if (!result.ok) throw new Error("expected ok");
    expect(result.input.geo.lat).toBeNull();
    expect(result.input.geo.lon).toBeNull();
  });

  it("accepts both set, including negatives", () => {
    const result = validateFormValues(values({ geoLat: "-33.8688", geoLon: "151.2093" }));
    if (!result.ok) throw new Error("expected ok");
    expect(result.input.geo.lat).toBe("-33.8688");
    expect(result.input.geo.lon).toBe("151.2093");
  });

  it("rejects one set without the other", () => {
    // Both fields are flagged whichever one is filled in: the pair is what has to be fixed.
    for (const partial of [
      { geoLat: "39.7817", geoLon: "" },
      { geoLat: "39.7817", geoLon: "   " },
      { geoLat: "", geoLon: "-89.6501" },
      { geoLat: "  ", geoLon: "-89.6501" },
    ]) {
      const errors = errorsFor(partial);
      expect(errors, JSON.stringify(partial)).toHaveProperty("geoLat");
      expect(errors, JSON.stringify(partial)).toHaveProperty("geoLon");
    }
  });

  it("rejects out-of-range coordinates", () => {
    expect(errorsFor({ geoLat: "90.01", geoLon: "0" })).toHaveProperty("geoLat");
    expect(errorsFor({ geoLat: "-90.01", geoLon: "0" })).toHaveProperty("geoLat");
    expect(errorsFor({ geoLat: "0", geoLon: "180.01" })).toHaveProperty("geoLon");
    expect(errorsFor({ geoLat: "0", geoLon: "-180.01" })).toHaveProperty("geoLon");
  });

  it("accepts the exact boundaries", () => {
    expect(validateFormValues(values({ geoLat: "90", geoLon: "180" })).ok).toBe(true);
    expect(validateFormValues(values({ geoLat: "-90", geoLon: "-180" })).ok).toBe(true);
  });

  it("rejects non-numeric coordinates", () => {
    expect(errorsFor({ geoLat: "north", geoLon: "0" })).toHaveProperty("geoLat");
    expect(errorsFor({ geoLat: "0", geoLon: "west" })).toHaveProperty("geoLon");
  });
});

describe("validateFormValues: variants", () => {
  it("accepts 1 to 5", () => {
    for (const variants of ["1", "2", "3", "4", "5"]) {
      const result = validateFormValues(values({ variants }));
      expect(result.ok, variants).toBe(true);
      if (result.ok) expect(result.variants).toBe(Number(variants));
    }
  });

  it("rejects 0, 6, fractions and non-numerics", () => {
    // 5 is the engine's max_variants_per_field, so 6 is over the cap.
    for (const variants of ["0", "6", "-1", "2.5", "abc", "", "10"]) {
      expect(errorsFor({ variants }), variants).toHaveProperty("variants");
    }
  });
});

describe("validateFormValues: goal, platform and useLlm", () => {
  it("passes useLlm through", () => {
    const on = validateFormValues(values({ useLlm: true }));
    const off = validateFormValues(values({ useLlm: false }));
    if (!on.ok || !off.ok) throw new Error("expected ok");
    expect(on.useLlm).toBe(true);
    expect(off.useLlm).toBe(false);
  });

  it("always emits the meta platform and the only supported goal", () => {
    const result = validateFormValues(values({ goal: "minimize_cpa_leads" }));
    if (!result.ok) throw new Error("expected ok");
    expect(result.input.platform).toBe("meta");
    expect(result.input.goal).toBe("minimize_cpa_leads");
  });

  it("rejects any other goal value", () => {
    const bad = { ...DAYCARE_HUB_DEFAULTS, goal: "maximize_roas" } as unknown as FormulationFormValues;
    const result = validateFormValues(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors.goal).toBeTruthy();
  });
});

describe("validateFormValues: multiple errors", () => {
  it("reports every bad field at once", () => {
    const errors = errorsFor({
      productOffer: "",
      targetCustomer: "",
      weeklyBudget: "abc",
      minWeeklyLeads: "0",
      geoCenterLabel: "",
      geoRadius: "999",
      variants: "9",
    });
    expect(Object.keys(errors).sort()).toEqual(
      [
        "geoCenterLabel",
        "geoRadius",
        "minWeeklyLeads",
        "productOffer",
        "targetCustomer",
        "variants",
        "weeklyBudget",
      ].sort(),
    );
  });
});
