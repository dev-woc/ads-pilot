// Compatibility module.
//
// The authoritative contract for this build places the pure, client-safe helpers in
// `lib/formulation/export.ts` (see its header). Some earlier drafts of the UI contract referred
// to a `lib/formulation/derive` module for the same helpers, so this file re-exports them from
// their real home and adds the two small utilities those drafts named.
//
// Nothing here has its own logic: it is a stable import path, not a second implementation.
// Prefer importing from `./export` in new code.

import type { CampaignFormulation, CopyVariant } from "./types";

export {
  EXPORT_FOOTER,
  exportFilename,
  recomputeDerived,
  reviewIssues,
  toJson,
  toMarkdown,
} from "./export";

/** Money exactly as the engine's `_coerce_money` accepts it: at most 2 decimal places. */
const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/**
 * Normalize a money string to 2 decimal places, or `null` when it is not usable money.
 *
 * `"250"` -> `"250.00"`, `"249.5"` -> `"249.50"`. Returns `null` for anything malformed, for a
 * value <= 0, and for a value that rounds to 0.00 - the same rejections the engine's
 * `_coerce_money` makes. Integer arithmetic only, so no float drift reaches the cents.
 */
export function normalizeMoney(s: string): string | null {
  const trimmed = s.trim();
  if (!MONEY_RE.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isFinite(cents) || cents <= 0) return null;
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/**
 * Replace a copy variant's text with the user's own edit.
 *
 * The result is never "truncated": the user typed it, so its length is its original length.
 * Counted in code points (`[...text].length`) to match Python's `len()`, which is what the
 * engine's copy limits are measured in.
 */
export function editCopyText(v: CopyVariant, text: string): CopyVariant {
  return { ...v, text, truncated: false, original_length: [...text].length };
}

/** Re-exported for callers that only need the type alongside these helpers. */
export type { CampaignFormulation };
