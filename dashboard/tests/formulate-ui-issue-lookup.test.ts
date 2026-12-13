// The review editor's field-level issue lookups.
//
// `reviewIssues` produces one flat list of `{ severity, path, message }`; the editor renders that
// list once in the Checks section and asks these helpers, per input, whether an error sits at
// that exact field. So the property under test is *exact* path equality: a loose or prefix match
// would put ad set 1's budget error on ad set 10's row, or a bid error on some longer sibling
// path, which is worse than showing nothing.
//
// The last case is the integration one: it runs the real `reviewIssues` over the recorded engine
// fixture with one budget broken, so the path strings the editor hard-codes are pinned against
// the ones the exporter actually emits rather than against this file's own assumptions. The
// broken value is "abc" (not "0") because the "0"/"0.00" error is being added in a parallel
// change, while malformed money is already an error today.

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { reviewIssues } from "../lib/formulation/export";
import type { CampaignFormulation, ReviewIssue } from "../lib/formulation/types";
import { fieldIdForPath, firstErrorAt, issuesAt, issuesUnder } from "../lib/formulate-ui/issue-lookup";

const FIXTURE_DIR = path.resolve(__dirname, "fixtures", "formulation");
const jsonFixture = readFileSync(path.join(FIXTURE_DIR, "daycare-hub.formulation.json"), "utf8");

function clone(): CampaignFormulation {
  return JSON.parse(jsonFixture) as CampaignFormulation;
}

function issue(
  severity: ReviewIssue["severity"],
  path: string,
  message = `${severity} at ${path}`,
): ReviewIssue {
  return { severity, path, message };
}

describe("issuesAt", () => {
  it("returns every issue at the exact path, in order", () => {
    const path = "brief.budget_split.ad_sets[0].weekly_budget";
    const issues = [issue("error", path, "first"), issue("warning", path, "second")];
    expect(issuesAt(issues, path).map((i) => i.message)).toEqual(["first", "second"]);
  });

  it("returns an empty array when nothing matches", () => {
    const issues = [issue("error", "brief.budget_split.ad_sets[0].weekly_budget")];
    expect(issuesAt(issues, "brief.bidding.bid_amount")).toEqual([]);
  });

  it("returns an empty array for an empty issue list", () => {
    expect(issuesAt([], "brief.bidding.bid_amount")).toEqual([]);
  });

  it("does not match ad_sets[1] against ad_sets[10]", () => {
    // The reason matching is exact rather than a prefix: `"…ad_sets[1]…"` is a prefix of
    // `"…ad_sets[10]…"`, so a prefix match would attach ad set 1's error to ad set 10's row.
    const one = "brief.budget_split.ad_sets[1].weekly_budget";
    const ten = "brief.budget_split.ad_sets[10].weekly_budget";
    const issues = [issue("error", ten)];
    expect(issuesAt(issues, one)).toEqual([]);
    expect(issuesAt(issues, ten)).toHaveLength(1);
  });

  it("does not match a longer path that starts with the field's own path", () => {
    // Same hazard one level down: bid_amount is a prefix of bid_amount_note.
    const issues = [issue("error", "brief.bidding.bid_amount_note")];
    expect(issuesAt(issues, "brief.bidding.bid_amount")).toEqual([]);
  });

  it("does not match a parent or sibling path", () => {
    const issues = [
      issue("error", "brief.budget_split"),
      issue("error", "brief.budget_split.ad_sets[0].daily_budget"),
      issue("error", "brief.budget_split.ad_sets[0].weekly_budget"),
    ];
    expect(issuesAt(issues, "brief.budget_split.ad_sets[0].weekly_budget")).toHaveLength(1);
  });
});

describe("firstErrorAt", () => {
  const path = "brief.budget_split.ad_sets[0].weekly_budget";

  it("returns the message of the error at that path", () => {
    const message = "Weekly budget for broad-local must be an amount like 87.50 (more than 0).";
    expect(firstErrorAt([issue("error", path, message)], path)).toBe(message);
  });

  it("returns null when nothing matches", () => {
    expect(firstErrorAt([issue("error", "brief.bidding.bid_amount")], path)).toBeNull();
    expect(firstErrorAt([], path)).toBeNull();
  });

  it("ignores warnings at that path", () => {
    // Warnings never disable export, so a field with only a warning must not be marked invalid.
    expect(firstErrorAt([issue("warning", path)], path)).toBeNull();
    expect(firstErrorAt([issue("warning", path), issue("warning", path)], path)).toBeNull();
  });

  it("skips a warning to reach a later error at the same path", () => {
    const issues = [issue("warning", path, "warn"), issue("error", path, "err")];
    expect(firstErrorAt(issues, path)).toBe("err");
  });

  it("returns the first error when several match", () => {
    const issues = [
      issue("error", path, "first error"),
      issue("error", path, "second error"),
    ];
    expect(firstErrorAt(issues, path)).toBe("first error");
  });

  it("returns the first *error*, not the first issue, when a warning comes first", () => {
    const issues = [
      issue("warning", path, "warning first"),
      issue("error", path, "error second"),
      issue("error", path, "error third"),
    ];
    expect(firstErrorAt(issues, path)).toBe("error second");
  });

  it("does not match ad_sets[1] against ad_sets[10]", () => {
    const issues = [issue("error", "brief.budget_split.ad_sets[10].weekly_budget", "ten")];
    expect(firstErrorAt(issues, "brief.budget_split.ad_sets[1].weekly_budget")).toBeNull();
  });
});

describe("issuesUnder", () => {
  it("matches the exact path and anything beneath it via . or [", () => {
    const issues = [
      issue("error", "creative.ad_sets[1]", "exact"),
      issue("error", "creative.ad_sets[1].headlines", "dot"),
      issue("warning", "creative.ad_sets[1].headlines[0]", "nested"),
    ];
    expect(issuesUnder(issues, "creative.ad_sets[1]").map((i) => i.message)).toEqual([
      "exact",
      "dot",
      "nested",
    ]);
    expect(issuesUnder(issues, "creative.ad_sets[1].headlines").map((i) => i.message)).toEqual([
      "dot",
      "nested",
    ]);
  });

  it("does not match ad_sets[1] against ad_sets[10]", () => {
    const issues = [
      issue("error", "brief.budget_split.ad_sets[10].weekly_budget"),
      issue("error", "brief.budget_split.ad_sets[10]"),
    ];
    expect(issuesUnder(issues, "brief.budget_split.ad_sets[1]")).toEqual([]);
    expect(issuesUnder(issues, "brief.budget_split.ad_sets[10]")).toHaveLength(2);
  });

  it("does not match a sibling that merely shares a string prefix", () => {
    const issues = [issue("error", "brief.bidding.bid_amount_note")];
    expect(issuesUnder(issues, "brief.bidding.bid_amount")).toEqual([]);
  });

  it("matches a list index directly after the prefix", () => {
    const issues = [issue("error", "creative.ad_sets[0].headlines[2]")];
    expect(issuesUnder(issues, "creative.ad_sets[0].headlines")).toHaveLength(1);
    expect(issuesUnder(issues, "creative.ad_sets")).toHaveLength(1);
  });

  it("returns an empty array for an empty list", () => {
    expect(issuesUnder([], "brief")).toEqual([]);
  });
});

describe("fieldIdForPath", () => {
  it.each([
    ["brief.budget_split.ad_sets[0].weekly_budget", "budget-0"],
    ["brief.budget_split.ad_sets[12].weekly_budget", "budget-12"],
    ["brief.budget_split", "budget-0"],
    ["brief.bidding.bid_amount", "bid-amount"],
    ["brief.budget_split.ad_sets[2].audience.age_min", "adset-2-age-min"],
    ["brief.budget_split.ad_sets[2].audience.age_max", "adset-2-age-max"],
    ["creative.ad_sets[1].headlines[0]", "adset-1-headlines-0"],
    ["creative.ad_sets[1].primary_texts[3]", "adset-1-primary_texts-3"],
    ["creative.ad_sets[0].descriptions[10]", "adset-0-descriptions-10"],
    ["creative.ad_sets[1].headlines", "adset-1-headlines-add"],
    ["creative.ad_sets[0].primary_texts", "adset-0-primary_texts-add"],
    ["creative.ad_sets[2].descriptions", "adset-2-descriptions-add"],
    ["creative.ad_sets[0].concepts[1].title", "adset-0-c1-title"],
    ["creative.ad_sets[0].concepts[1].visual_direction", "adset-0-c1-visual"],
    ["creative.ad_sets[0].concepts[1].composition", "adset-0-c1-composition"],
    ["creative.ad_sets[0].concepts[1].rationale", "adset-0-c1-rationale"],
  ])("maps %s to %s", (path, id) => {
    expect(fieldIdForPath(path)).toBe(id);
  });

  it.each([
    "creative.ad_sets",
    "creative.ad_sets[0]",
    "creative.ad_sets[0].concepts[1]",
    "creative.ad_sets[0].concepts[1].on_screen_text",
    "creative.ad_sets[0].other_list[0]",
    "brief.budget_split.ad_sets[0].weekly_budget.extra",
    "xbrief.bidding.bid_amount",
    "brief.bidding.bid_amount_note",
    "brief.budget_split.ad_sets[a].weekly_budget",
    "",
  ])("returns null for %j", (path) => {
    expect(fieldIdForPath(path)).toBeNull();
  });

  it("maps every path the real reviewIssues emits for a broken draft (except the name mismatch)", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "abc";
    f.brief.budget_split.ad_sets[1].audience.age_min = 60;
    f.brief.budget_split.ad_sets[1].audience.age_max = 70;
    f.creative.ad_sets[0].headlines[0].text = "";
    f.creative.ad_sets[0].descriptions = [];
    f.creative.ad_sets[0].concepts[0].title = "";
    const issues = reviewIssues(f);
    expect(issues.length).toBeGreaterThan(0);
    for (const i of issues) expect(fieldIdForPath(i.path), i.path).not.toBeNull();
  });
});

describe("against the real reviewIssues output", () => {
  it("finds the flagged ad set's budget error and nothing on its neighbours", () => {
    const f = clone();
    f.brief.budget_split.ad_sets[0].weekly_budget = "abc";
    const issues = reviewIssues(f);

    const first = firstErrorAt(issues, "brief.budget_split.ad_sets[0].weekly_budget");
    expect(first).not.toBeNull();
    // The message names the ad set rather than echoing the raw input back.
    expect(first).toContain("broad-local");
    expect(first).not.toContain('""');

    // The editor hard-codes this path for every row, so a clean neighbour must come back null -
    // this is what keeps a broken row's error off the rows around it.
    expect(firstErrorAt(issues, "brief.budget_split.ad_sets[1].weekly_budget")).toBeNull();
    expect(firstErrorAt(issues, "brief.budget_split.ad_sets[2].weekly_budget")).toBeNull();

    // The bid is untouched, so its inline slot stays empty too.
    expect(firstErrorAt(issues, "brief.bidding.bid_amount")).toBeNull();
  });

  it("finds the flagged bid error and leaves the budgets alone", () => {
    const f = clone();
    f.brief.bidding.value = "COST_CAP";
    f.brief.bidding.bid_amount = "abc";
    const issues = reviewIssues(f);

    expect(firstErrorAt(issues, "brief.bidding.bid_amount")).toContain("abc");
    expect(firstErrorAt(issues, "brief.budget_split.ad_sets[0].weekly_budget")).toBeNull();
    expect(firstErrorAt(issues, "brief.budget_split.ad_sets[1].weekly_budget")).toBeNull();
  });

  it("leaves every field clean for the engine's own draft", () => {
    const issues = reviewIssues(clone());
    expect(issues).toEqual([]);
    expect(firstErrorAt(issues, "brief.bidding.bid_amount")).toBeNull();
    for (let i = 0; i < 3; i += 1) {
      expect(firstErrorAt(issues, `brief.budget_split.ad_sets[${i}].weekly_budget`)).toBeNull();
    }
  });
});
