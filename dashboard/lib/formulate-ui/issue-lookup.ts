/**
 * Field-level lookups over `reviewIssues`' output, for the inline errors in the review editor.
 *
 * `reviewIssues` returns a flat list of `{ severity, path, message }`; the review editor renders
 * that list once, in the "Checks" section, but the user is looking at the *input* they just typed
 * into when an error appears. These helpers turn the list into something a single field can ask a
 * question of: "is there an error at exactly my path, and what does it say?"
 *
 * Matching is **exact string equality**, never a prefix or a loose parse. The paths are the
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
