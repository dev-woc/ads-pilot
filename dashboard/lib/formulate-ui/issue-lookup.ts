/**
 * Field-level lookups over `reviewIssues`' output, for the inline errors in the review editor.
 *
 * `reviewIssues` returns a flat list of `{ severity, path, message }`; the review editor renders
 * that list once, in the "Checks" section, but the user is looking at the *input* they just typed
 * into when an error appears. These helpers turn the list into something a single field can ask a
 * question of: "is there an error at exactly my path, and what does it say?"
 *
 * `issuesAt` / `firstErrorAt` match by **exact string equality**, never a raw prefix or a loose
 * parse (`issuesUnder` is the one prefix lookup, and it only matches at a `.`/`[` boundary). The paths are the
 * bracketed form the engine emits - `brief.budget_split.ad_sets[0].weekly_budget` - so a prefix
 * match on `ad_sets[1]` would also catch `ad_sets[10]`, and would attach a budget error to the
 * wrong ad set's row. `ad_sets[1].weekly_budget` is likewise a different path from
 * `ad_sets[1].audience.age_min`, so a budget error never leaks onto the age input.
 *
 * Client-safe: imports the issue type only, so nothing runtime is pulled into the browser bundle.
 */

import type { ReviewIssue } from "@/lib/formulation/types";

/**
 * Every issue recorded at exactly `path`, in the order `reviewIssues` produced them.
 *
 * An empty array means nothing was flagged there - which is the common case, and is why the
 * editor can render the field error unconditionally from `firstErrorAt`.
 */
export function issuesAt(issues: ReviewIssue[], path: string): ReviewIssue[] {
  return issues.filter((issue) => issue.path === path);
}

/**
 * The message of the first `severity: "error"` issue at exactly `path`, or `null` when there is
 * none.
 *
 * Warnings are deliberately invisible here: a copy variant over the recommended character count
 * is a warning and must not mark its field invalid, because warnings never disable export. The
 * first error wins when several sit at one path, matching the order the Checks list shows them.
 */
export function firstErrorAt(issues: ReviewIssue[], path: string): string | null {
  for (const issue of issues) {
    if (issue.path === path && issue.severity === "error") return issue.message;
  }
  return null;
}

/**
 * Every issue at `pathPrefix` or anywhere beneath it, in `reviewIssues` order.
 *
 * Matches `path === pathPrefix`, or a path continuing from it with `.` (a property) or `[` (a list
 * index). That boundary is what keeps `ad_sets[1]` from matching `ad_sets[10]`, and
 * `bid_amount` from matching `bid_amount_note`.
 */
export function issuesUnder(issues: ReviewIssue[], pathPrefix: string): ReviewIssue[] {
  return issues.filter(
    (issue) =>
      issue.path === pathPrefix ||
      issue.path.startsWith(`${pathPrefix}.`) ||
      issue.path.startsWith(`${pathPrefix}[`),
  );
}

const BUDGET_RE = /^brief\.budget_split\.ad_sets\[(\d+)\]\.weekly_budget$/;
const AGE_RE = /^brief\.budget_split\.ad_sets\[(\d+)\]\.audience\.age_(min|max)$/;
const VARIANT_RE = /^creative\.ad_sets\[(\d+)\]\.(headlines|primary_texts|descriptions)\[(\d+)\]$/;
const LIST_RE = /^creative\.ad_sets\[(\d+)\]\.(headlines|primary_texts|descriptions)$/;
const CONCEPT_RE =
  /^creative\.ad_sets\[(\d+)\]\.concepts\[(\d+)\]\.(title|visual_direction|composition|rationale)$/;
const CONCEPT_FIELD_IDS: Record<string, string> = {
  title: "title",
  visual_direction: "visual",
  composition: "composition",
  rationale: "rationale",
};

/**
 * The DOM id of the review-editor input an issue path refers to, or `null` when no single input
 * owns it (e.g. `creative.ad_sets`, the ad-set-name mismatch) or the path is unrecognised.
 *
 * The ids are the ones `review-editor.tsx` puts on its inputs; every pattern is anchored at both
 * ends so a longer or nested path never maps to a near-miss field.
 */
export function fieldIdForPath(path: string): string | null {
  // The over-cap total has no single row; the first budget input is where fixing it starts.
  if (path === "brief.budget_split") return "budget-0";
  if (path === "brief.bidding.bid_amount") return "bid-amount";

  let m = BUDGET_RE.exec(path);
  if (m) return `budget-${m[1]}`;
  m = AGE_RE.exec(path);
  if (m) return `adset-${m[1]}-age-${m[2]}`;
  m = VARIANT_RE.exec(path);
  if (m) return `adset-${m[1]}-${m[2]}-${m[3]}`;
  m = LIST_RE.exec(path);
  if (m) return `adset-${m[1]}-${m[2]}-add`;
  m = CONCEPT_RE.exec(path);
  if (m) return `adset-${m[1]}-c${m[2]}-${CONCEPT_FIELD_IDS[m[3]]}`;
  return null;
}
