// Export helpers: the Markdown golden test against the real engine output, JSON round-tripping,
// derived-money recomputation, reviewIssues and exportFilename.
//
// The two fixtures were recorded from the real CLI:
//   python -m ads_pilot_engine.formulate --input engine/tests/brief/fixtures/daycare_hub.json \
//     --no-llm --format json     --output dashboard/tests/fixtures/formulation/daycare-hub.formulation.json
//     ... --format markdown      --output dashboard/tests/fixtures/formulation/daycare-hub.formulation.md
// so they are the engine's own bytes, not a hand-written expectation.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  EXPORT_FOOTER,
  exportFilename,
  hasBlockingIssues,
  recomputeDerived,
  reviewIssues,
  toJson,
  toMarkdown,
} from "../lib/formulation/export";
import type { CampaignFormulation } from "../lib/formulation/types";

const FIXTURE_DIR = path.resolve(__dirname, "fixtures", "formulation");
const jsonFixture = readFileSync(path.join(FIXTURE_DIR, "daycare-hub.formulation.json"), "utf8");
const mdFixture = readFileSync(path.join(FIXTURE_DIR, "daycare-hub.formulation.md"), "utf8");
const FORMULATION = JSON.parse(jsonFixture) as CampaignFormulation;

function clone(): CampaignFormulation {
  return JSON.parse(jsonFixture) as CampaignFormulation;
}

describe("toMarkdown golden parity with the Python engine", () => {
  it("reproduces the engine's markdown export byte for byte", () => {
    // The CLI writes `text + "\n"` to --output, and render.format_markdown already ends in
    // "\n", so the file ends with exactly two newlines. toMarkdown mirrors format_markdown
    // itself (one trailing "\n"); the extra newline is the CLI's `write_text(text + "\n")`.
    // Strip exactly that one newline to compare the renderer's own bytes.
    const expected = mdFixture.endsWith("\n\n") ? mdFixture.slice(0, -1) : mdFixture;
    expect(toMarkdown(FORMULATION)).toBe(expected);
  });

  it("ends with exactly one newline", () => {
    const out = toMarkdown(FORMULATION);
    expect(out.endsWith(EXPORT_FOOTER + "\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
  });

  it("contains the engine's key structures", () => {
    const out = toMarkdown(FORMULATION);
    expect(out).toContain("# Campaign brief");
    expect(out).toContain("**Weekly cap**: $250.00");
    expect(out).toContain("Cap $250.00 | allocated $250.00 | daily (derived) $35.71");
    expect(out).toContain("| ad set | weekly | daily (derived) | reasoning |");
    expect(out).toContain("# Ad creative");
    expect(out).toContain("**Headlines** (recommended max length: 40 characters):");
    expect(out).toContain("**Variants per field**: up to 5");
    expect(out).toContain("1. `image` — Bright classroom, real children");
    expect(out).toContain("   - Duration: 15 seconds");
    expect(out).toContain(EXPORT_FOOTER);
    // The brief's own warnings section AND the merged one.
    expect(out.match(/^## Warnings$/gm)).toHaveLength(2);
  });

  it("omits (bid $X) when bid_amount is null", () => {
    expect(FORMULATION.brief.bidding.bid_amount).toBeNull();
    expect(toMarkdown(FORMULATION)).toContain("`LOWEST_COST_WITHOUT_CAP`\n");
    expect(toMarkdown(FORMULATION)).not.toContain("(bid $");
  });

  it("includes (bid $X) when bid_amount is set", () => {
    const f = clone();
    f.brief.bidding.value = "COST_CAP";
    f.brief.bidding.bid_amount = "12.50";
    expect(toMarkdown(f)).toContain("`COST_CAP` (bid $12.50)");
  });

  it("falls back to (none)/(all) for empty audience lists", () => {
    const out = toMarkdown(FORMULATION);
    expect(out).toContain("- Interests: (none)");
    expect(out).toContain("- Placements: (none)");
    expect(out).toContain("- Genders: (all)");
    expect(out).toContain("- Interests: parents with young children, daycare, preschool");
  });

  it("renders truncated variants with the pre-truncation length and others plainly", () => {
    const out = toMarkdown(FORMULATION);
    expect(out).toContain("(truncated from 86 chars)");
    expect(out).toMatch(/^1\. Enrollment open$/m);
  });

  it("passes edited copy through to the export", () => {
    const f = clone();
    f.creative.ad_sets[0].headlines[0] = {
      ...f.creative.ad_sets[0].headlines[0],
      text: "Edited headline",
      truncated: false,
      original_length: 14,
    };
    const out = toMarkdown(f);
    expect(out).toContain("1. Edited headline");
    // The edited variant no longer reports a pre-truncation length. Only ad set 0 was edited,
    // so the other ad sets keep their own "(truncated from 86 chars)" markers: scope the
    // assertion to the creative half and to ad set 0's block within it.
    const creativeSection = out.slice(out.indexOf("# Ad creative"));
    const firstAdSetBlock = creativeSection.split("\n## interest-parents\n")[0];
    expect(firstAdSetBlock).toContain("1. Edited headline");
    expect(firstAdSetBlock).not.toContain("(truncated from 86 chars)");
    expect(out).toContain("(truncated from 86 chars)");
  });
});

describe("exportFilename", () => {
  it("uses the UTC date", () => {
    expect(exportFilename("json", new Date("2026-12-12T23:59:59Z"))).toBe(
      "campaign-formulation-2026-12-12.json",
    );
    expect(exportFilename("md", new Date("2026-01-02T00:00:00Z"))).toBe(
      "campaign-formulation-2026-01-02.md",
    );
  });

  it("defaults to now and produces the right extension", () => {
    const now = new Date().toISOString().slice(0, 10);
    expect(exportFilename("json")).toBe(`campaign-formulation-${now}.json`);
    expect(exportFilename("md")).toBe(`campaign-formulation-${now}.md`);
  });
});

describe("toJson", () => {
  it("round-trips the formulation", () => {
    expect(JSON.parse(toJson(FORMULATION))).toEqual(FORMULATION);
  });

  it("is pretty-printed with 2-space indent and one trailing newline", () => {
    const out = toJson(FORMULATION);
    expect(out).toContain('\n  "brief": {');
    expect(out.endsWith("}\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
  });
});

describe("recomputeDerived", () => {
  it("leaves the recorded fixture unchanged", () => {
    // The engine already computed these, so recomputing must be a no-op - this is what proves
    // the integer-cent half-up math agrees with Python's Decimal.quantize(ROUND_HALF_UP).
    expect(recomputeDerived(FORMULATION)).toEqual(FORMULATION);
  });

  it("rounds weekly/7 half-up to cents", () => {
    const cases: Array<[string, string]> = [
      ["250", "35.71"], // 35.714... -> 35.71
      ["100", "14.29"], // 14.2857... -> 14.29
      ["0.05", "0.01"], // 0.007142... -> 0.01 (half-up, not floor)
      ["1", "0.14"], // 0.1428... -> 0.14
      ["7", "1.00"],
      ["0.07", "0.01"],
      ["0.03", "0.00"], // 0.0042857 -> 0.00
      ["3", "0.43"], // 0.42857 -> 0.43
    ];
    for (const [weekly, daily] of cases) {
      const f = clone();
      f.brief.budget_split.ad_sets = f.brief.budget_split.ad_sets.slice(0, 1);
      f.creative.ad_sets = f.creative.ad_sets.slice(0, 1);
      f.brief.budget_split.ad_sets[0].weekly_budget = weekly;
      const out = recomputeDerived(f);
      expect(out.brief.budget_split.ad_sets[0].daily_budget, `weekly ${weekly}`).toBe(daily);
    }
  });

  it("recomputes the totals from the edited weeklies", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "100.00";
    f.brief.budget_split.ad_sets[1].weekly_budget = "50.00";
    f.brief.budget_split.ad_sets[2].weekly_budget = "50.00";
    const out = recomputeDerived(f);
    expect(out.brief.budget_split.weekly_total).toBe("200.00");
    expect(out.brief.budget_split.daily_total).toBe("28.57"); // 200/7 = 28.571...
    expect(out.brief.budget_split.ad_sets[0].daily_budget).toBe("14.29");
  });

  it("mirrors the objective value into the creative", () => {
    const f = clone();
    f.brief.objective.value = "OUTCOME_TRAFFIC";
    expect(recomputeDerived(f).creative.brief_objective).toBe("OUTCOME_TRAFFIC");
  });

  it("does not mutate its input", () => {
    const f = clone();
    const before = JSON.stringify(f);
    recomputeDerived(f);
    expect(JSON.stringify(f)).toBe(before);
  });

  it("leaves invalid money alone rather than zeroing it", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "abc";
    const out = recomputeDerived(f);
    expect(out.brief.budget_split.ad_sets[0].weekly_budget).toBe("abc");
    // And the invalid set is excluded from the total, which reviewIssues reports.
    expect(out.brief.budget_split.weekly_total).toBe("125.00");
  });

  it("clears a stale daily_budget when weekly_budget becomes invalid, leaving the others alone", () => {
    for (const weekly of ["", "abc", "0"]) {
      const f = clone();
      const otherDailies = f.brief.budget_split.ad_sets.slice(1).map((a) => a.daily_budget);
      // The fixture's daily is a real figure, so a pass-through would leave it stale.
      expect(f.brief.budget_split.ad_sets[0].daily_budget).not.toBe("");
      f.brief.budget_split.ad_sets[0].weekly_budget = weekly;
      const out = recomputeDerived(f);
      expect(out.brief.budget_split.ad_sets[0].daily_budget, `weekly ${JSON.stringify(weekly)}`).toBe("");
      // weekly_budget itself is kept exactly as typed, never coerced.
      expect(out.brief.budget_split.ad_sets[0].weekly_budget).toBe(weekly);
      expect(out.brief.budget_split.ad_sets.slice(1).map((a) => a.daily_budget)).toEqual(otherDailies);
      // Still excluded from the totals.
      expect(out.brief.budget_split.weekly_total).toBe("125.00");
    }
  });
});

describe("reviewIssues", () => {
  it("reports nothing for the engine's own draft", () => {
    expect(reviewIssues(FORMULATION)).toEqual([]);
  });

  it("is empty after recomputeDerived (the derived fields stay consistent)", () => {
    expect(reviewIssues(recomputeDerived(FORMULATION))).toEqual([]);
  });

  it("flags budgets totalling over the weekly cap", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "500.00";
    const issues = reviewIssues(f);
    const err = issues.find((i) => i.path === "brief.budget_split");
    expect(err?.severity).toBe("error");
    expect(err?.message).toContain("over the $250.00 weekly cap");
  });

  it("flags an invalid money string in weekly_budget and bid_amount", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[1].weekly_budget = "12.345";
    f.brief.bidding.value = "COST_CAP";
    f.brief.bidding.bid_amount = "abc";
    const issues = reviewIssues(f);
    expect(issues.some((i) => i.path === "brief.budget_split.ad_sets[1].weekly_budget")).toBe(true);
    const bid = issues.find((i) => i.path === "brief.bidding.bid_amount");
    expect(bid?.severity).toBe("error");
    expect(bid?.message).toContain("abc");
  });

  it("says a blank weekly_budget is required, naming the ad set", () => {
    const f = clone();
    const name = f.brief.budget_split.ad_sets[0].name;
    f.brief.budget_split.ad_sets[0].weekly_budget = "";
    const err = reviewIssues(f).find((i) => i.path === "brief.budget_split.ad_sets[0].weekly_budget");
    expect(err?.severity).toBe("error");
    expect(err?.message).toBe(`Weekly budget for ${name} is required.`);
  });

  it("explains an invalid weekly_budget with the ad set name", () => {
    const f = clone();
    const name = f.brief.budget_split.ad_sets[1].name;
    f.brief.budget_split.ad_sets[1].weekly_budget = "abc";
    const err = reviewIssues(f).find((i) => i.path === "brief.budget_split.ad_sets[1].weekly_budget");
    expect(err?.severity).toBe("error");
    expect(err?.message).toContain(name);
    expect(err?.message).toContain("more than 0");
  });

  it('never shows "" in a money message', () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "";
    f.brief.budget_split.ad_sets[1].weekly_budget = "   ";
    f.brief.budget_split.ad_sets[2].weekly_budget = "12.345";
    f.brief.bidding.value = "COST_CAP";
    f.brief.bidding.bid_amount = "abc";
    const money = reviewIssues(f).filter(
      (i) => i.path.endsWith(".weekly_budget") || i.path === "brief.bidding.bid_amount",
    );
    expect(money).toHaveLength(4);
    for (const issue of money) expect(issue.message).not.toContain('""');
  });

  it("flags a NaN age_min at its own path and skips the range checks", () => {
    const f = clone();
    const name = f.brief.budget_split.ad_sets[0].name;
    f.brief.budget_split.ad_sets[0].audience.age_min = Number.NaN;
    const issues = reviewIssues(f).filter((i) => i.path.startsWith("brief.budget_split.ad_sets[0].audience"));
    expect(issues).toEqual([
      {
        severity: "error",
        path: "brief.budget_split.ad_sets[0].audience.age_min",
        message: `Minimum age for ${name} must be a whole number.`,
      },
    ]);
  });

  it("flags a fractional age_max at its own path", () => {
    const f = clone();
    const name = f.brief.budget_split.ad_sets[1].name;
    f.brief.budget_split.ad_sets[1].audience.age_max = 40.5;
    const err = reviewIssues(f).find((i) => i.path === "brief.budget_split.ad_sets[1].audience.age_max");
    expect(err?.severity).toBe("error");
    expect(err?.message).toBe(`Maximum age for ${name} must be a whole number.`);
  });

  it("requires a bid amount for COST_CAP and LOWEST_COST_WITH_BID_CAP", () => {
    for (const value of ["COST_CAP", "LOWEST_COST_WITH_BID_CAP"] as const) {
      const f = clone();
      f.brief.bidding.value = value;
      f.brief.bidding.bid_amount = null;
      const issues = reviewIssues(f);
      expect(issues.find((i) => i.path === "brief.bidding.bid_amount")?.severity).toBe("error");
    }
  });

  it("flags age ranges outside Meta's 13-65 window", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].audience.age_min = 12;
    f.brief.budget_split.ad_sets[1].audience.age_max = 66;
    f.brief.budget_split.ad_sets[2].audience.age_min = 70;
    f.brief.budget_split.ad_sets[2].audience.age_max = 40;
    const issues = reviewIssues(f);
    expect(issues.some((i) => i.path === "brief.budget_split.ad_sets[0].audience.age_min")).toBe(true);
    expect(issues.some((i) => i.path === "brief.budget_split.ad_sets[1].audience.age_max")).toBe(true);
    const inverted = issues.filter((i) => i.path === "brief.budget_split.ad_sets[2].audience.age_min");
    expect(inverted.some((i) => i.message.includes("is above the maximum age"))).toBe(true);
  });

  it("flags blank copy with a bracketed path", () => {
    const f = clone();
    f.creative.ad_sets[0].headlines[0].text = "   ";
    const issues = reviewIssues(f);
    const blank = issues.find((i) => i.path === "creative.ad_sets[0].headlines[0]");
    expect(blank?.severity).toBe("error");
    expect(blank?.message).toContain("blank");
  });

  it("warns rather than errors on copy over the recommended length", () => {
    const f = clone();
    const limit = f.creative.limits.headline;
    f.creative.ad_sets[0].headlines[0].text = "x".repeat(limit + 5);
    f.creative.ad_sets[0].headlines[0].truncated = false;
    const issues = reviewIssues(f);
    const warn = issues.find((i) => i.path === "creative.ad_sets[0].headlines[0]");
    expect(warn?.severity).toBe("warning");
    // Exact wording from the brief.
    expect(warn?.message).toBe(
      `headline is ${limit + 5} chars, over the ${limit}-char recommended length (not a hard cap)`,
    );
    // A warning must not block export.
    expect(issues.some((i) => i.severity === "error")).toBe(false);
  });

  it("counts length in code points, matching Python's len()", () => {
    const f = clone();
    // 41 astral characters (each a surrogate pair in UTF-16) is over the 40-char limit, but
    // .length would say 82 and the naive check would still pass. Python counts 41.
    f.creative.ad_sets[0].headlines[0].text = "\u{1F600}".repeat(41);
    const issues = reviewIssues(f);
    const warn = issues.find((i) => i.path === "creative.ad_sets[0].headlines[0]");
    expect(warn?.severity).toBe("warning");
    expect(warn?.message).toContain("is 41 chars");
  });

  it("flags an empty variant list and one over max_variants_per_field", () => {
    const f = clone();
    f.creative.ad_sets[0].headlines = [];
    const many = f.creative.ad_sets[1].headlines[0];
    f.creative.ad_sets[1].headlines = Array.from(
      { length: f.creative.limits.max_variants_per_field + 1 },
      () => ({ ...many }),
    );
    const issues = reviewIssues(f);
    expect(issues.find((i) => i.path === "creative.ad_sets[0].headlines")?.severity).toBe("error");
    const over = issues.find((i) => i.path === "creative.ad_sets[1].headlines");
    expect(over?.severity).toBe("error");
    expect(over?.message).toContain(`At most ${f.creative.limits.max_variants_per_field}`);
  });

  it("flags blank concept fields", () => {
    const f = clone();
    f.creative.ad_sets[0].concepts[0].title = "";
    f.creative.ad_sets[0].concepts[0].visual_direction = "  ";
    f.creative.ad_sets[0].concepts[0].composition = "";
    f.creative.ad_sets[0].concepts[0].rationale = "";
    const issues = reviewIssues(f);
    for (const field of ["title", "visual_direction", "composition", "rationale"]) {
      expect(
        issues.find((i) => i.path === `creative.ad_sets[0].concepts[0].${field}`)?.severity,
        field,
      ).toBe("error");
    }
  });

  it("flags creative ad set names that do not match the brief", () => {
    const f = clone();
    f.creative.ad_sets[1].ad_set_name = "renamed";
    const issues = reviewIssues(f);
    const err = issues.find((i) => i.path === "creative.ad_sets");
    expect(err?.severity).toBe("error");
    expect(err?.message).toContain("do not match the brief");

    const f2 = clone();
    f2.creative.ad_sets = f2.creative.ad_sets.slice(0, 2);
    expect(reviewIssues(f2).some((i) => i.path === "creative.ad_sets")).toBe(true);
  });
});

describe("zero and non-positive money", () => {
  const BUDGET_PATH = "brief.budget_split.ad_sets[0].weekly_budget";

  it("flags a weekly_budget of \"0\" as an error and blocks export", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "0";
    const issues = reviewIssues(f);
    const err = issues.find((i) => i.path === BUDGET_PATH);
    expect(err?.severity).toBe("error");
    expect(err?.message).toContain("more than 0");
    // This is what keeps the four export buttons disabled.
    expect(hasBlockingIssues(issues)).toBe(true);
  });

  it("flags a weekly_budget of \"0.00\" as an error and blocks export", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "0.00";
    const issues = reviewIssues(f);
    expect(issues.find((i) => i.path === BUDGET_PATH)?.severity).toBe("error");
    expect(hasBlockingIssues(issues)).toBe(true);
  });

  it("still flags \"0.00\" after recomputeDerived", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "0.00";
    const derived = recomputeDerived(f);
    // The zero set is passed through untouched rather than coerced, so the error survives.
    expect(derived.brief.budget_split.ad_sets[0].weekly_budget).toBe("0.00");
    const issues = reviewIssues(derived);
    expect(issues.find((i) => i.path === BUDGET_PATH)?.severity).toBe("error");
    expect(hasBlockingIssues(issues)).toBe(true);
  });

  it("does not throw on a \"0\" ad set and excludes it from the weekly total", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "0";
    const derived = recomputeDerived(f);
    // 250.00 fixture total minus the zeroed 125.00 set.
    expect(derived.brief.budget_split.weekly_total).toBe("125.00");
    expect(derived.brief.budget_split.ad_sets[0].weekly_budget).toBe("0");
  });

  it("flags a bid_amount of \"0\" at brief.bidding.bid_amount", () => {
    const f = clone();
    f.brief.bidding.value = "COST_CAP";
    f.brief.bidding.bid_amount = "0";
    const issues = reviewIssues(f);
    const err = issues.find((i) => i.path === "brief.bidding.bid_amount");
    expect(err?.severity).toBe("error");
    expect(err?.message).toContain("more than 0");
    expect(hasBlockingIssues(issues)).toBe(true);
  });

  it("accepts the smallest positive amount, \"0.01\"", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "0.01";
    const issues = reviewIssues(f);
    expect(issues.some((i) => i.path === BUDGET_PATH)).toBe(false);
    // The derived daily is 0.00 (0.01/7 rounds to 0), but that is display-only and not an error.
    expect(recomputeDerived(f).brief.budget_split.ad_sets[0].daily_budget).toBe("0.00");
  });

  it("hasBlockingIssues is false for no issues and for warnings only", () => {
    expect(hasBlockingIssues([])).toBe(false);
    expect(
      hasBlockingIssues([{ severity: "warning", path: "creative.ad_sets[0].headlines[0]", message: "long" }]),
    ).toBe(false);
  });

  it("hasBlockingIssues is true as soon as one issue is an error", () => {
    expect(
      hasBlockingIssues([
        { severity: "warning", path: "a", message: "w" },
        { severity: "error", path: "b", message: "e" },
      ]),
    ).toBe(true);
  });

  it("leaves the untouched fixture exportable", () => {
    expect(hasBlockingIssues(reviewIssues(FORMULATION))).toBe(false);
  });
});
