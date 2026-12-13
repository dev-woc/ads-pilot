import { describe, expect, it } from "vitest";

import {
  addCopyVariant,
  isEdited,
  parseCommaList,
  removeCopyVariant,
  setAdSetWeeklyBudget,
  setBidAmount,
  setConceptField,
  setCopyText,
  setPath,
} from "@/lib/formulate-ui/edit";
import { reviewIssues } from "@/lib/formulation/export";
import type { CampaignFormulation, CopyVariant } from "@/lib/formulation/types";

/**
 * A small hand-built formulation. The vitest config has no jsdom and no testing-library, so
 * only pure logic is tested here - nothing in this file renders or touches the DOM.
 *
 * Two ad sets, so an edit can be checked for "changed the one I targeted and left the other
 * alone". Derived money fields (`daily_budget`, `weekly_total`, `daily_total`) are present and
 * consistent with the raw strings, exactly as the server action returns them.
 */

function variant(field: CopyVariant["field"], text: string): CopyVariant {
  return { field, text, truncated: false, original_length: text.length };
}

function makeFixture(): CampaignFormulation {
  const geo = {
    center_label: "Daycare Hub, Springfield",
    lat: "39.7817",
    lon: "-89.6501",
    radius: "10.00",
    distance_unit: "mile" as const,
  };
  const audience = (ageMin: number, ageMax: number) => ({
    age_min: ageMin,
    age_max: ageMax,
    genders: [],
    interests: ["daycare"],
    placements: ["facebook"],
    geo,
    reasoning: "Audience reasoning.",
  });
  return {
    brief: {
      input: {
        product_offer: "Daycare enrollment",
        target_customer: "Parents",
        weekly_budget: "250.00",
        goal: "minimize_cpa_leads",
        min_weekly_leads: 5,
        geo,
        platform: "meta",
      },
      objective: { value: "OUTCOME_LEADS", reasoning: "Lead generation objective." },
      budget_split: {
        weekly_cap: "250.00",
        ad_sets: [
          {
            name: "broad-local",
            audience: audience(18, 65),
            weekly_budget: "150.00",
            reasoning: "Broad reasoning.",
            daily_budget: "21.43",
          },
          {
            name: "interest-parents",
            audience: audience(25, 45),
            weekly_budget: "100.00",
            reasoning: "Interest reasoning.",
            daily_budget: "14.29",
          },
        ],
        reasoning: "Split reasoning.",
        weekly_total: "250.00",
        daily_total: "35.71",
      },
      bidding: {
        value: "LOWEST_COST_WITHOUT_CAP",
        bid_amount: null,
        reasoning: "Bidding reasoning.",
      },
      generated_by: "rules",
      warnings: ["A retargeting ad set is a placeholder."],
    },
    creative: {
      brief_objective: "OUTCOME_LEADS",
      generated_by: "templates",
      limits: { primary_text: 125, headline: 40, description: 30, max_variants_per_field: 5 },
      warnings: ["Review before entry."],
      ad_sets: [
        {
          ad_set_name: "broad-local",
          headlines: [variant("headline", "Enroll today"), variant("headline", "Book a tour")],
          primary_texts: [variant("primary_text", "Warm care for ages 0-5.")],
          descriptions: [variant("description", "Ages 0-5")],
          concepts: [
            {
              format: "image",
              title: "Morning circle",
              visual_direction: "Bright natural light.",
              composition: "Wide shot.",
              on_screen_text: "Book a tour",
              duration_seconds: null,
              rationale: "Shows the routine.",
            },
          ],
        },
        {
          ad_set_name: "interest-parents",
          headlines: [variant("headline", "Preschool openings")],
          primary_texts: [variant("primary_text", "Small classes, big growth.")],
          descriptions: [variant("description", "Enroll now")],
          concepts: [
            {
              format: "video",
              title: "Day in the life",
              visual_direction: "Handheld, warm.",
              composition: "Follow one child.",
              on_screen_text: null,
              duration_seconds: 15,
              rationale: "Builds trust fast.",
            },
          ],
        },
      ],
    },
    warnings: ["A retargeting ad set is a placeholder."],
  };
}

describe("setPath", () => {
  it("returns a new object without mutating the original", () => {
    const fixture = makeFixture();
    const next = setPath(fixture, ["brief", "objective", "reasoning"], "Changed.");

    expect(next.brief.objective.reasoning).toBe("Changed.");
    expect(fixture.brief.objective.reasoning).toBe("Lead generation objective.");
    expect(next).not.toBe(fixture);
    expect(next.brief).not.toBe(fixture.brief);
  });

  it("shares untouched siblings by identity", () => {
    const fixture = makeFixture();
    const next = setPath(fixture, ["brief", "objective", "reasoning"], "Changed.");

    expect(next.brief.budget_split).toBe(fixture.brief.budget_split);
    expect(next.creative).toBe(fixture.creative);
  });

  it("indexes arrays with numbers", () => {
    const fixture = makeFixture();
    const next = setPath(fixture, ["brief", "budget_split", "ad_sets", 1, "reasoning"], "Second.");

    expect(next.brief.budget_split.ad_sets[1].reasoning).toBe("Second.");
    expect(next.brief.budget_split.ad_sets[0].reasoning).toBe("Broad reasoning.");
  });

  it("creates a missing link when the path does not exist yet", () => {
    const next = setPath({}, ["a", "b", 0, "c"], "deep");
    expect(next).toEqual({ a: { b: [{ c: "deep" }] } });
  });
});

describe("setCopyText", () => {
  it("replaces the targeted variant only", () => {
    const fixture = makeFixture();
    const next = setCopyText(fixture, 0, "headlines", 1, "New headline");

    expect(next.creative.ad_sets[0].headlines[1].text).toBe("New headline");
    expect(next.creative.ad_sets[0].headlines[0].text).toBe("Enroll today");
    expect(fixture.creative.ad_sets[0].headlines[1].text).toBe("Book a tour");
  });

  it("leaves other ad sets untouched", () => {
    const fixture = makeFixture();
    const next = setCopyText(fixture, 0, "headlines", 0, "New headline");

    expect(next.creative.ad_sets[1]).toBe(fixture.creative.ad_sets[1]);
  });

  it("clears truncated and records the new length as original_length", () => {
    const fixture = makeFixture();
    fixture.creative.ad_sets[0].headlines[0] = {
      field: "headline",
      text: "Cut short…",
      truncated: true,
      original_length: 90,
    };
    const next = setCopyText(fixture, 0, "headlines", 0, "Fits now");

    expect(next.creative.ad_sets[0].headlines[0]).toEqual({
      field: "headline",
      text: "Fits now",
      truncated: false,
      original_length: 8,
    });
  });

  it("keeps the variant's field tag", () => {
    const fixture = makeFixture();
    const next = setCopyText(fixture, 0, "primary_texts", 0, "Rewritten.");
    expect(next.creative.ad_sets[0].primary_texts[0].field).toBe("primary_text");
  });
});

describe("addCopyVariant", () => {
  it("appends an empty variant carrying the list's field", () => {
    const fixture = makeFixture();
    const next = addCopyVariant(fixture, 0, "descriptions");

    expect(next.creative.ad_sets[0].descriptions).toEqual([
      variant("description", "Ages 0-5"),
      { field: "description", text: "", truncated: false, original_length: 0 },
    ]);
  });

  it("does not mutate the original", () => {
    const fixture = makeFixture();
    addCopyVariant(fixture, 0, "descriptions");
    expect(fixture.creative.ad_sets[0].descriptions).toHaveLength(1);
  });

  it("is a no-op at max_variants_per_field", () => {
    const fixture = makeFixture();
    const full: CopyVariant[] = Array.from({ length: 5 }, (_, i) =>
      variant("headline", `Headline ${i}`),
    );
    fixture.creative.ad_sets[0].headlines = full;
    const next = addCopyVariant(fixture, 0, "headlines");

    expect(next).toBe(fixture);
    expect(next.creative.ad_sets[0].headlines).toHaveLength(5);
  });

  it("adds up to the max from one below", () => {
    const fixture = makeFixture();
    fixture.creative.ad_sets[0].headlines = Array.from({ length: 4 }, (_, i) =>
      variant("headline", `Headline ${i}`),
    );
    const next = addCopyVariant(fixture, 0, "headlines");

    expect(next.creative.ad_sets[0].headlines).toHaveLength(5);
  });
});

describe("removeCopyVariant", () => {
  it("drops the targeted variant only", () => {
    const fixture = makeFixture();
    const next = removeCopyVariant(fixture, 0, "headlines", 0);

    expect(next.creative.ad_sets[0].headlines).toEqual([variant("headline", "Book a tour")]);
    expect(fixture.creative.ad_sets[0].headlines).toHaveLength(2);
  });

  it("is a no-op when only one variant remains", () => {
    const fixture = makeFixture();
    const next = removeCopyVariant(fixture, 0, "descriptions", 0);

    expect(next).toBe(fixture);
    expect(next.creative.ad_sets[0].descriptions).toHaveLength(1);
  });

  it("leaves other lists alone", () => {
    const fixture = makeFixture();
    const next = removeCopyVariant(fixture, 0, "headlines", 0);

    expect(next.creative.ad_sets[0].primary_texts).toBe(fixture.creative.ad_sets[0].primary_texts);
  });
});

describe("setAdSetWeeklyBudget", () => {
  it("stores the raw string as typed", () => {
    const fixture = makeFixture();
    const next = setAdSetWeeklyBudget(fixture, 0, "12.");

    expect(next.brief.budget_split.ad_sets[0].weekly_budget).toBe("12.");
    expect(fixture.brief.budget_split.ad_sets[0].weekly_budget).toBe("150.00");
  });

  it("recomputes the derived daily budget", () => {
    const fixture = makeFixture();
    const next = setAdSetWeeklyBudget(fixture, 0, "70.00");

    expect(next.brief.budget_split.ad_sets[0].daily_budget).toBe("10.00");
  });

  it("recomputes weekly_total and daily_total", () => {
    const fixture = makeFixture();
    const next = setAdSetWeeklyBudget(fixture, 0, "80.00");

    expect(next.brief.budget_split.weekly_total).toBe("180.00");
    expect(next.brief.budget_split.daily_total).toBe("25.71");
  });

  it('clears an unusable ad set\'s daily figure (renders "—") rather than showing a stale one', () => {
    const fixture = makeFixture();
    const next = setAdSetWeeklyBudget(fixture, 0, "abc");

    // `recomputeDerived` deliberately passes an invalid budget through instead of coercing it to
    // 0.00 - silently zeroing a typo would understate the campaign's spend. The stale daily
    // figure is cleared to "" (so the UI shows "—") rather than left at its old value, and
    // `reviewIssues` is what reports the bad value.
    expect(next.brief.budget_split.ad_sets[0].weekly_budget).toBe("abc");
    expect(next.brief.budget_split.ad_sets[0].daily_budget).toBe("");
    expect(reviewIssues(next).map((issue) => issue.severity)).toContain("error");
  });

  it("totals only the ad sets whose budget is usable money", () => {
    const fixture = makeFixture();
    const next = setAdSetWeeklyBudget(fixture, 0, "abc");

    // Ad set 1 still holds "100.00", so the totals reflect that alone - the bad ad set is
    // excluded from the sum, not counted as zero.
    expect(next.brief.budget_split.weekly_total).toBe("100.00");
    expect(next.brief.budget_split.daily_total).toBe("14.29");
  });

  it("quantizes derived cents half-up, matching the engine", () => {
    const fixture = makeFixture();
    const next = setAdSetWeeklyBudget(fixture, 0, "10.00");

    // 10 / 7 = 1.428571... -> 1.43
    expect(next.brief.budget_split.ad_sets[0].daily_budget).toBe("1.43");
  });

  it("does not change other money or the objective", () => {
    const fixture = makeFixture();
    const next = setAdSetWeeklyBudget(fixture, 1, "90.00");

    // Structural, not identity: recomputeDerived rebuilds the ad set list, and it is owned by
    // the backend half of this feature - the assertion here is only that values did not move.
    expect(next.brief.budget_split.ad_sets[0]).toEqual(fixture.brief.budget_split.ad_sets[0]);
    expect(next.brief.objective).toEqual(fixture.brief.objective);
    expect(fixture.brief.budget_split.ad_sets[1].weekly_budget).toBe("100.00");
  });
});

describe("setBidAmount", () => {
  it("sets a trimmed value", () => {
    const fixture = makeFixture();
    const next = setBidAmount(fixture, "  12.50 ");

    expect(next.brief.bidding.bid_amount).toBe("12.50");
  });

  it("maps an empty string to null", () => {
    const fixture = makeFixture();
    fixture.brief.bidding.bid_amount = "12.50";
    const next = setBidAmount(fixture, "");

    expect(next.brief.bidding.bid_amount).toBeNull();
  });

  it("maps a whitespace-only string to null", () => {
    const fixture = makeFixture();
    fixture.brief.bidding.bid_amount = "12.50";
    expect(setBidAmount(fixture, "   ").brief.bidding.bid_amount).toBeNull();
  });
});

describe("setConceptField", () => {
  it("replaces one concept's title only", () => {
    const fixture = makeFixture();
    const next = setConceptField(fixture, 0, 0, "title", "New title");

    expect(next.creative.ad_sets[0].concepts[0].title).toBe("New title");
    expect(next.creative.ad_sets[0].concepts[0].composition).toBe("Wide shot.");
  });

  it("maps an empty on_screen_text to null", () => {
    const fixture = makeFixture();
    const next = setConceptField(fixture, 0, 0, "on_screen_text", "");

    expect(next.creative.ad_sets[0].concepts[0].on_screen_text).toBeNull();
  });

  it("maps a whitespace-only on_screen_text to null", () => {
    const fixture = makeFixture();
    const next = setConceptField(fixture, 0, 0, "on_screen_text", "   ");

    expect(next.creative.ad_sets[0].concepts[0].on_screen_text).toBeNull();
  });

  it("keeps empty text for a field that has no null form", () => {
    const fixture = makeFixture();
    const next = setConceptField(fixture, 1, 0, "on_screen_text", "On screen");

    expect(next.creative.ad_sets[1].concepts[0].on_screen_text).toBe("On screen");
    expect(setConceptField(fixture, 1, 0, "composition", "").creative.ad_sets[1].concepts[0].composition).toBe("");
  });

  it("leaves the other ad set alone", () => {
    const fixture = makeFixture();
    const next = setConceptField(fixture, 0, 0, "title", "New title");

    expect(next.creative.ad_sets[1]).toBe(fixture.creative.ad_sets[1]);
  });
});

describe("parseCommaList", () => {
  it("trims each entry", () => {
    expect(parseCommaList(" a , b ,c ")).toEqual(["a", "b", "c"]);
  });

  it("drops blanks from doubled and trailing commas", () => {
    expect(parseCommaList("a,,b,")).toEqual(["a", "b"]);
  });

  it("returns an empty array for empty or whitespace-only input", () => {
    expect(parseCommaList("")).toEqual([]);
    expect(parseCommaList("   ")).toEqual([]);
    expect(parseCommaList(",")).toEqual([]);
  });

  it("preserves an internal comma-free value with spaces", () => {
    expect(parseCommaList("parents with young children, daycare")).toEqual([
      "parents with young children",
      "daycare",
    ]);
  });

  it("returns a single entry when there is no comma", () => {
    expect(parseCommaList("facebook")).toEqual(["facebook"]);
  });
});

describe("isEdited", () => {
  it("is false for a structurally equal copy", () => {
    const original = makeFixture();
    const draft: CampaignFormulation = JSON.parse(JSON.stringify(original));
    expect(isEdited(original, draft)).toBe(false);
  });

  it("is true after a copy text edit", () => {
    const original = makeFixture();
    const draft = setCopyText(original, 0, "headlines", 0, "Different");
    expect(isEdited(original, draft)).toBe(true);
  });

  it("is true after a budget edit", () => {
    const original = makeFixture();
    expect(isEdited(original, setAdSetWeeklyBudget(original, 0, "10.00"))).toBe(true);
  });

  it("is false when an add is rejected at the max", () => {
    const original = makeFixture();
    original.creative.ad_sets[0].headlines = Array.from({ length: 5 }, (_, i) =>
      variant("headline", `H${i}`),
    );
    const draft = addCopyVariant(original, 0, "headlines");
    expect(isEdited(original, draft)).toBe(false);
  });

  it("is false when a remove is rejected at one variant", () => {
    const original = makeFixture();
    expect(isEdited(original, removeCopyVariant(original, 0, "descriptions", 0))).toBe(false);
  });

  it("is false when either side is null", () => {
    const fixture = makeFixture();
    expect(isEdited(null, fixture)).toBe(false);
    expect(isEdited(fixture, null)).toBe(false);
    expect(isEdited(null, null)).toBe(false);
  });

  it("detects an edit to an ad set other than the first", () => {
    const original = makeFixture();
    const draft = setCopyText(original, 1, "headlines", 0, "Second ad set");
    expect(isEdited(original, draft)).toBe(true);
  });
});
