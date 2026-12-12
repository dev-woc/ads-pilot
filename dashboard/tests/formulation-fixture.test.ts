// The contract check STEP 0 asks for: the types in lib/formulation/types.ts must describe the
// JSON the Python engine actually emits. The fixture is recorded from the real CLI
// (`python -m ads_pilot_engine.formulate --input engine/tests/brief/fixtures/daycare_hub.json
// --no-llm`), so this test fails loudly if the engine's serialisation ever drifts from the types.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import type { CampaignFormulation } from "../lib/formulation/types";

const FIXTURE_DIR = path.resolve(__dirname, "fixtures", "formulation");
const FORMULATION = JSON.parse(
  readFileSync(path.join(FIXTURE_DIR, "daycare-hub.formulation.json"), "utf8"),
) as CampaignFormulation;

describe("the engine fixture matches the contract types", () => {
  it("has the three top-level keys", () => {
    expect(Object.keys(FORMULATION).sort()).toEqual(["brief", "creative", "warnings"]);
  });

  it("emits the brief's field names", () => {
    expect(Object.keys(FORMULATION.brief).sort()).toEqual([
      "bidding",
      "budget_split",
      "generated_by",
      "input",
      "objective",
      "warnings",
    ]);
    expect(Object.keys(FORMULATION.brief.input).sort()).toEqual([
      "geo",
      "goal",
      "min_weekly_leads",
      "platform",
      "product_offer",
      "target_customer",
      "weekly_budget",
    ]);
    expect(Object.keys(FORMULATION.brief.budget_split).sort()).toEqual([
      "ad_sets",
      "daily_total",
      "reasoning",
      "weekly_cap",
      "weekly_total",
    ]);
  });

  it("serialises every money value as a decimal string, never a number", () => {
    const split = FORMULATION.brief.budget_split;
    expect(typeof split.weekly_cap).toBe("string");
    expect(typeof split.weekly_total).toBe("string");
    expect(typeof split.daily_total).toBe("string");
    expect(typeof FORMULATION.brief.input.weekly_budget).toBe("string");
    expect(typeof FORMULATION.brief.input.geo.radius).toBe("string");

    for (const adSet of split.ad_sets) {
      // daily_budget is a pydantic computed field, and it is serialised too.
      expect(typeof adSet.weekly_budget, adSet.name).toBe("string");
      expect(typeof adSet.daily_budget, adSet.name).toBe("string");
      expect(adSet.daily_budget).toMatch(/^\d+\.\d{2}$/);
    }

    // The values are 2dp, as Decimal.quantize(0.01) produces.
    expect(split.weekly_cap).toBe("250.00");
    expect(split.weekly_total).toBe("250.00");
    expect(split.daily_total).toBe("35.71");
  });

  it("uses null for the optional fields the engine does not set", () => {
    // bid_amount is None for LOWEST_COST_WITHOUT_CAP.
    expect(FORMULATION.brief.bidding.bid_amount).toBeNull();
    expect(FORMULATION.brief.bidding.value).toBe("LOWEST_COST_WITHOUT_CAP");
    // An image concept has no duration.
    const image = FORMULATION.creative.ad_sets[0].concepts.find((c) => c.format === "image");
    expect(image?.duration_seconds).toBeNull();
  });

  it("uses numbers for the genuinely numeric fields", () => {
    expect(typeof FORMULATION.brief.input.min_weekly_leads).toBe("number");
    expect(typeof FORMULATION.brief.budget_split.ad_sets[0].audience.age_min).toBe("number");
    expect(typeof FORMULATION.creative.limits.headline).toBe("number");
    expect(typeof FORMULATION.creative.ad_sets[0].headlines[0].original_length).toBe("number");
    expect(typeof FORMULATION.creative.ad_sets[0].headlines[0].truncated).toBe("boolean");
  });

  it("carries the lat/lon strings and the enum-shaped fields", () => {
    expect(FORMULATION.brief.input.geo.lat).toBe("39.7817");
    expect(FORMULATION.brief.input.geo.lon).toBe("-89.6501");
    expect(FORMULATION.brief.input.geo.distance_unit).toBe("mile");
    expect(FORMULATION.brief.input.platform).toBe("meta");
    expect(FORMULATION.brief.input.goal).toBe("minimize_cpa_leads");
    expect(FORMULATION.brief.generated_by).toBe("rules");
    expect(FORMULATION.creative.generated_by).toBe("templates");
    expect(FORMULATION.creative.brief_objective).toBe(FORMULATION.brief.objective.value);
  });

  it("keys the creative by the brief's ad set names, in order", () => {
    expect(FORMULATION.creative.ad_sets.map((a) => a.ad_set_name)).toEqual(
      FORMULATION.brief.budget_split.ad_sets.map((a) => a.name),
    );
  });

  it("ships a warning list of strings", () => {
    expect(Array.isArray(FORMULATION.warnings)).toBe(true);
    expect(FORMULATION.warnings.length).toBeGreaterThan(0);
    for (const warning of FORMULATION.warnings) expect(typeof warning).toBe("string");
  });

  it("records a fixture whose budgets are internally consistent", () => {
    const split = FORMULATION.brief.budget_split;
    const cents = split.ad_sets.reduce(
      (sum, a) => sum + Math.round(Number(a.weekly_budget) * 100),
      0,
    );
    expect(cents).toBe(Math.round(Number(split.weekly_cap) * 100));
    expect(cents).toBe(Math.round(Number(split.weekly_total) * 100));
  });
});
