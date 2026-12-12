/**
 * Pure, immutable edit helpers for the formulation review editor.
 *
 * Every function returns a **new** `CampaignFormulation` and never mutates its argument, so the
 * editor can hold `original` and `draft` side by side and diff them with `isEdited`. Cloning is
 * structural: only the objects on the path being changed are copied, so untouched ad sets and
 * variants keep their identity.
 *
 * Money is stored as the raw string the user typed. `setAdSetWeeklyBudget` deliberately does
 * **not** validate - a half-typed `"12."` has to stay editable - and instead re-derives the
 * display-only daily/total figures, leaving `reviewIssues` to flag values that are not usable.
 */

import { recomputeDerived } from "@/lib/formulation/export";
import type {
  AdSet,
  AdSetCreative,
  AudienceTargeting,
  CampaignFormulation,
  ConceptBrief,
  CopyField,
  CopyVariant,
} from "@/lib/formulation/types";

/** A path into the formulation, for `setPath`. */
export type Path = readonly (string | number)[];

export type CopyListName = "headlines" | "primary_texts" | "descriptions";

/** The three per-field copy lists, with the copy field each one holds and its UI label. */
export const COPY_LISTS: ReadonlyArray<{
  name: CopyListName;
  field: CopyField;
  label: string;
}> = [
  { name: "headlines", field: "headline", label: "Headlines" },
  { name: "primary_texts", field: "primary_text", label: "Primary texts" },
  { name: "descriptions", field: "description", label: "Descriptions" },
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Recursive half of `setPath`: copy each node on the path, leaving siblings shared. */
function setIn(node: unknown, path: Path, value: unknown): unknown {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  if (typeof head === "number") {
    const next = Array.isArray(node) ? node.slice() : [];
    next[head] = setIn(next[head], rest, value);
    return next;
  }
  const next = isPlainObject(node) ? { ...node } : {};
  next[head] = setIn(next[head], rest, value);
  return next;
}

/**
 * Deep immutable set at `path`, returning a new value. Numbers index arrays, strings index
 * objects; a missing link on the path is created as the next segment's shape requires.
 */
export function setPath<T>(formulation: T, path: Path, value: unknown): T {
  return setIn(formulation, path, value) as T;
}

/**
 * Copy `update` over the ad set at `adSetIdx`.
 *
 * When `update` hands back the very same ad set - the no-op case, such as adding a variant to a
 * list already at the per-ad maximum - the whole formulation is returned unchanged, so a no-op
 * stays a no-op instead of producing a structurally identical clone that would read as an edit.
 */
function updateAdSet(
  formulation: CampaignFormulation,
  adSetIdx: number,
  update: (adSet: AdSet) => AdSet,
): CampaignFormulation {
  const current = formulation.brief.budget_split.ad_sets[adSetIdx];
  const updated = update(current);
  if (updated === current) return formulation;
  const adSets = formulation.brief.budget_split.ad_sets.map((adSet, index) =>
    index === adSetIdx ? updated : adSet,
  );
  return {
    ...formulation,
    brief: {
      ...formulation.brief,
      budget_split: { ...formulation.brief.budget_split, ad_sets: adSets },
    },
  };
}

/** Copy `update` over the ad set creative at `adSetIdx`; a no-op returns `formulation` as-is. */
function updateCreative(
  formulation: CampaignFormulation,
  adSetIdx: number,
  update: (creative: AdSetCreative) => AdSetCreative,
): CampaignFormulation {
  const current = formulation.creative.ad_sets[adSetIdx];
  const updated = update(current);
  if (updated === current) return formulation;
  const adSets = formulation.creative.ad_sets.map((creative, index) =>
    index === adSetIdx ? updated : creative,
  );
  return { ...formulation, creative: { ...formulation.creative, ad_sets: adSets } };
}

/** Replace one copy variant's text, clearing the truncation record. */
export function setCopyText(
  formulation: CampaignFormulation,
  adSetIdx: number,
  list: CopyListName,
  variantIdx: number,
  text: string,
): CampaignFormulation {
  return updateCreative(formulation, adSetIdx, (creative) => ({
    ...creative,
    [list]: creative[list].map((variant, index) =>
      index === variantIdx
        ? { ...variant, text, truncated: false, original_length: text.length }
        : variant,
    ),
  }));
}

/**
 * Append an empty variant to one copy list. A no-op once the list already holds
 * `limits.max_variants_per_field` variants, so the UI cannot push past the per-ad budget.
 */
export function addCopyVariant(
  formulation: CampaignFormulation,
  adSetIdx: number,
  list: CopyListName,
): CampaignFormulation {
  const max = formulation.creative.limits.max_variants_per_field;
  return updateCreative(formulation, adSetIdx, (creative) => {
    const variants = creative[list];
    if (variants.length >= max) return creative;
    const field = COPY_LISTS.find((entry) => entry.name === list)?.field;
    if (!field) return creative;
    const added: CopyVariant = { field, text: "", truncated: false, original_length: 0 };
    return { ...creative, [list]: [...variants, added] };
  });
}

/** Drop one copy variant. A no-op when the list holds a single variant, so it can never empty. */
export function removeCopyVariant(
  formulation: CampaignFormulation,
  adSetIdx: number,
  list: CopyListName,
  variantIdx: number,
): CampaignFormulation {
  return updateCreative(formulation, adSetIdx, (creative) => {
    const variants = creative[list];
    if (variants.length <= 1) return creative;
    return { ...creative, [list]: variants.filter((_, index) => index !== variantIdx) };
  });
}

/**
 * Store an ad set's weekly budget as the raw string the user typed, re-deriving the display-only
 * daily and total figures. The value is not validated here.
 */
export function setAdSetWeeklyBudget(
  formulation: CampaignFormulation,
  adSetIdx: number,
  value: string,
): CampaignFormulation {
  return recomputeDerived(
    updateAdSet(formulation, adSetIdx, (adSet) => ({ ...adSet, weekly_budget: value })),
  );
}

/** Replace the objective's reasoning. */
export function setObjectiveReasoning(
  formulation: CampaignFormulation,
  text: string,
): CampaignFormulation {
  return recomputeDerived(
    setPath(formulation, ["brief", "objective", "reasoning"], text) as CampaignFormulation,
  );
}

/** Replace the budget split's reasoning. */
export function setBudgetSplitReasoning(
  formulation: CampaignFormulation,
  text: string,
): CampaignFormulation {
  return recomputeDerived(
    setPath(
      formulation,
      ["brief", "budget_split", "reasoning"],
      text,
    ) as CampaignFormulation,
  );
}

/** Replace one ad set's reasoning. */
export function setAdSetReasoning(
  formulation: CampaignFormulation,
  adSetIdx: number,
  text: string,
): CampaignFormulation {
  return updateAdSet(formulation, adSetIdx, (adSet) => ({ ...adSet, reasoning: text }));
}

/** Patch an ad set's audience: ages, comma-list fields (`interests` / `placements`) or reasoning. */
export function setAdSetAudience(
  formulation: CampaignFormulation,
  adSetIdx: number,
  patch: Partial<
    Pick<AudienceTargeting, "age_min" | "age_max" | "interests" | "placements" | "reasoning">
  >,
): CampaignFormulation {
  return updateAdSet(formulation, adSetIdx, (adSet) => ({
    ...adSet,
    audience: { ...adSet.audience, ...patch },
  }));
}

/** Replace the bidding strategy's reasoning. */
export function setBiddingReasoning(
  formulation: CampaignFormulation,
  text: string,
): CampaignFormulation {
  return setPath(formulation, ["brief", "bidding", "reasoning"], text) as CampaignFormulation;
}

/** Set the bid amount from a raw string; an empty or whitespace-only string means `null`. */
export function setBidAmount(
  formulation: CampaignFormulation,
  value: string,
): CampaignFormulation {
  const trimmed = value.trim();
  return recomputeDerived(
    setPath(
      formulation,
      ["brief", "bidding", "bid_amount"],
      trimmed === "" ? null : trimmed,
    ) as CampaignFormulation,
  );
}

/** Replace one text field of one concept. `on_screen_text` of "" becomes `null`, not "". */
export function setConceptField(
  formulation: CampaignFormulation,
  adSetIdx: number,
  conceptIdx: number,
  field: "title" | "visual_direction" | "composition" | "on_screen_text" | "rationale",
  value: string,
): CampaignFormulation {
  const next: string | null = field === "on_screen_text" && value.trim() === "" ? null : value;
  return updateCreative(formulation, adSetIdx, (creative) => ({
    ...creative,
    concepts: creative.concepts.map((concept: ConceptBrief, index) =>
      index === conceptIdx ? { ...concept, [field]: next } : concept,
    ),
  }));
}

/**
 * Split a comma-separated input into a list: each entry trimmed, blanks dropped. A trailing or
 * doubled comma therefore never produces an empty string in the audience lists.
 */
export function parseCommaList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** True when the draft differs from the original in any way (structural, key-order sensitive). */
export function isEdited(
  original: CampaignFormulation | null,
  draft: CampaignFormulation | null,
): boolean {
  if (original === null || draft === null) return false;
  return JSON.stringify(original) !== JSON.stringify(draft);
}
