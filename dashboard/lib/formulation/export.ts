// Pure, client-safe export helpers for the formulation draft.
//
// `toMarkdown` is a line-for-line port of the engine's renderer so the dashboard's export and
// `python -m ads_pilot_engine.formulate --format markdown` cannot drift apart:
//   * `engine/src/ads_pilot_engine/formulate/render.py::format_markdown` (the creative half,
//     the merged warnings, `---` and FOOTER), which in turn embeds
//   * `engine/src/ads_pilot_engine/brief/__main__.py::format_markdown` (the brief half).
// The golden test `tests/formulation-export.test.ts` asserts byte parity against a fixture
// recorded from the real CLI.
//
// Deliberate parity details, all matching Python:
//   * Money prints as its JSON string ("250.00"); pydantic already serialised the Decimal, and
//     Python's f-string of a Decimal is that same string.
//   * List joins fall back to "(none)"/"(none)"/"(all)" when the list is empty.
//   * `(bid $X)` appears only when bid_amount is truthy - see `isTruthyDecimal`.
//   * Table cells are NOT pipe-escaped, because the Python renderer does not escape them either.
//     Escaping here would break byte parity.
//   * `toMarkdown` ends with exactly one "\n". The CLI writes one more when redirecting to a
//     file (`--output` does `write_text(text + "\n")`), which the golden test accounts for.
//
// No node imports: this module is imported by client components.

import type { CampaignFormulation, ReviewIssue } from "./types";

/** One line, so a reader cannot mistake the export for a claim that something was published. */
export const EXPORT_FOOTER =
  "This is a draft for manual entry into Ads Manager. Nothing was published and no ad account was touched.";

/** Matches the engine's `_LIMIT_WORDING`; these are recommended lengths, not hard caps. */
const LIMIT_WORDING = "recommended max length";

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/** `(attribute, field name, section label)` per copy list, in the engine's rendering order. */
const COPY_SECTIONS = [
  ["headlines", "headline", "Headlines"],
  ["primary_texts", "primary_text", "Primary texts"],
  ["descriptions", "description", "Descriptions"],
] as const;

/**
 * Python truthiness for a `Decimal | None`.
 *
 * `Decimal("0.00")` is falsy in Python but the string "0.00" is truthy in JS, so a plain `if`
 * would render a `(bid $0.00)` the engine never prints. Money is constrained to be > 0 by the
 * model, but an edited draft can hold anything, so this keeps parity regardless.
 */
function isTruthyDecimal(value: string | null): boolean {
  if (value === null || value === "") return false;
  const n = Number(value);
  return Number.isFinite(n) ? n !== 0 : true;
}

/**
 * Parse a 2dp money string to integer cents, or `null` when it is not valid money or not more
 * than zero.
 *
 * The `> 0` half matches `validate.ts::moneyToCents`, `form-checks.ts::moneyToCents` and
 * `derive.ts::normalizeMoney`, which all reject zero and negatives. Without it a weekly_budget of
 * "0" would count as valid money, `reviewIssues` would raise no error, and a $0 ad set would
 * export unblocked.
 */
function moneyToCents(value: string): number | null {
  if (!MONEY_RE.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isFinite(cents) && cents > 0 ? cents : null;
}

/** Render integer cents as a 2dp money string. */
function centsToMoney(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Divide cents by 7 with ROUND_HALF_UP, in integers.
 *
 * `Math.round(cents / 7)` would be wrong: it breaks ties toward +Infinity, while Python's
 * `ROUND_HALF_UP` on the Decimal quantize also rounds ties away from zero, and floating point
 * makes the tie itself unreliable. Integer quotient + remainder is exact.
 */
function weeklyToDaily(weeklyCents: number): string {
  const q = Math.floor(weeklyCents / 7);
  const r = weeklyCents - q * 7;
  return centsToMoney(2 * r >= 7 ? q + 1 : q);
}

/**
 * Refresh the derived money fields and the creative's mirrored objective.
 *
 * Returns a new object; the input is never mutated. In Kotlin terms this is a `copy()`, in the
 * engine a pydantic computed field: `daily_budget` and `daily_total` are display-only divisions
 * the engine derives from the weekly figures, and `creative.brief_objective` mirrors
 * `brief.objective.value`.
 *
 * Ad sets whose `weekly_budget` is not valid money (blank, non-numeric, more than 2 decimals, zero
 * or negative) keep their `weekly_budget` exactly as typed rather than coerced to 0.00 - silently
 * zeroing a typo would understate the campaign's spend - but their `daily_budget` is cleared to ""
 * so a stale daily figure from an earlier valid weekly amount is never shown. They are excluded
 * from `weekly_total` and `daily_total`; `reviewIssues` reports them instead.
 */
export function recomputeDerived(f: CampaignFormulation): CampaignFormulation {
  const adSets = f.brief.budget_split.ad_sets.map((adSet) => {
    const cents = moneyToCents(adSet.weekly_budget);
    if (cents === null) return { ...adSet, audience: { ...adSet.audience }, daily_budget: "" };
    return { ...adSet, daily_budget: weeklyToDaily(cents) };
  });

  let totalCents = 0;
  for (const adSet of adSets) {
    const cents = moneyToCents(adSet.weekly_budget);
    if (cents !== null) totalCents += cents;
  }

  return {
    ...f,
    brief: {
      ...f.brief,
      budget_split: {
        ...f.brief.budget_split,
        ad_sets: adSets,
        weekly_total: centsToMoney(totalCents),
        daily_total: weeklyToDaily(totalCents),
      },
    },
    creative: {
      ...f.creative,
      brief_objective: f.brief.objective.value,
    },
  };
}

/** `JSON.stringify` at 2-space indent plus a trailing newline, matching the CLI's JSON export. */
export function toJson(f: CampaignFormulation): string {
  return JSON.stringify(f, null, 2) + "\n";
}

function variantLine(index: number, variant: { text: string; truncated: boolean; original_length: number }): string {
  if (!variant.truncated) return `${index}. ${variant.text}`;
  return `${index}. ${variant.text} (truncated from ${variant.original_length} chars)`;
}

/** The three numbered copy lists for one ad set, each headed by its own limit. */
function copyLines(
  creative: CampaignFormulation["creative"]["ad_sets"][number],
  limits: Record<string, number>,
): string[] {
  const lines: string[] = [];
  for (const [attribute, field, label] of COPY_SECTIONS) {
    const variants = creative[attribute];
    lines.push(`**${label}** (${LIMIT_WORDING}: ${limits[field]} characters):`, "");
    variants.forEach((variant, i) => lines.push(variantLine(i + 1, variant)));
    lines.push("");
  }
  return lines;
}

/** The numbered concept descriptions: format, title, direction, composition, rationale. */
function conceptLines(concepts: CampaignFormulation["creative"]["ad_sets"][number]["concepts"]): string[] {
  const lines: string[] = [];
  concepts.forEach((concept, i) => {
    lines.push(`${i + 1}. \`${concept.format}\` — ${concept.title}`);
    lines.push(`   - Visual direction: ${concept.visual_direction}`);
    lines.push(`   - Composition: ${concept.composition}`);
    if (concept.on_screen_text) lines.push(`   - On-screen text: ${concept.on_screen_text}`);
    if (concept.duration_seconds !== null) {
      lines.push(`   - Duration: ${concept.duration_seconds} seconds`);
    }
    lines.push(`   - Rationale: ${concept.rationale}`);
  });
  return lines;
}

/** The `# Ad creative` half: every ad set's copy, concepts and the limits used. */
function creativeLines(creative: CampaignFormulation["creative"]): string[] {
  const limits: Record<string, number> = {
    primary_text: creative.limits.primary_text,
    headline: creative.limits.headline,
    description: creative.limits.description,
  };
  const lines: string[] = [
    "# Ad creative",
    "",
    `**Generated by**: ${creative.generated_by}`,
    `**Objective**: ${creative.brief_objective}`,
    `**Variants per field**: up to ${creative.limits.max_variants_per_field}`,
    "",
  ];
  for (const adSet of creative.ad_sets) {
    lines.push(
      `## ${adSet.ad_set_name}`,
      "",
      ...copyLines(adSet, limits),
      "**Concepts**:",
      "",
      ...conceptLines(adSet.concepts),
      "",
    );
  }
  return lines;
}

/** The brief half: a port of `brief/__main__.py::format_markdown`, minus its trailing newline. */
function briefLines(brief: CampaignFormulation["brief"]): string[] {
  const split = brief.budget_split;
  const lines: string[] = [
    "# Campaign brief",
    "",
    `**Offer**: ${brief.input.product_offer}`,
    `**Target customer**: ${brief.input.target_customer}`,
    `**Weekly cap**: $${split.weekly_cap}`,
    `**Generated by**: ${brief.generated_by}`,
    `**Platform**: ${brief.input.platform}`,
    "",
    "## Objective",
    "",
    `\`${brief.objective.value}\` — ${brief.objective.reasoning}`,
    "",
    "## Budget split",
    "",
    `Cap $${split.weekly_cap} | allocated $${split.weekly_total} | daily (derived) $${split.daily_total}`,
    "",
    "| ad set | weekly | daily (derived) | reasoning |",
    "| --- | --- | --- | --- |",
  ];
  for (const adSet of split.ad_sets) {
    lines.push(`| ${adSet.name} | $${adSet.weekly_budget} | $${adSet.daily_budget} | ${adSet.reasoning} |`);
  }
  lines.push("", split.reasoning, "", "## Audiences", "");
  for (const adSet of split.ad_sets) {
    const audience = adSet.audience;
    lines.push(
      `### ${adSet.name}`,
      "",
      `- Age ${audience.age_min}-${audience.age_max}`,
      `- Geo: ${audience.geo.radius} ${audience.geo.distance_unit}(s) around ${audience.geo.center_label}`,
      `- Interests: ${audience.interests.join(", ") || "(none)"}`,
      `- Placements: ${audience.placements.join(", ") || "(none)"}`,
      `- Genders: ${audience.genders.join(", ") || "(all)"}`,
      `- Why: ${audience.reasoning}`,
      "",
    );
  }
  lines.push(
    "## Bidding",
    "",
    `\`${brief.bidding.value}\`` +
      (isTruthyDecimal(brief.bidding.bid_amount) ? ` (bid $${brief.bidding.bid_amount})` : ""),
    "",
    brief.bidding.reasoning,
  );
  if (brief.warnings.length > 0) {
    lines.push("", "## Warnings", "", ...brief.warnings.map((w) => `- ${w}`));
  }
  return lines;
}

/**
 * Render the draft as Markdown, matching the engine's `--format markdown` export.
 *
 * The brief half carries its own `## Warnings` section because that is what the brief renderer
 * produces; the combined section at the end is richer, not a duplicate - it also carries the
 * creative's warnings.
 */
export function toMarkdown(f: CampaignFormulation): string {
  // rstrip("\n") on the brief half, exactly as `render.py` does before joining.
  const lines: string[] = [briefLines(f.brief).join("\n").replace(/\n+$/, ""), "", ...creativeLines(f.creative)];
  if (f.warnings.length > 0) {
    lines.push("## Warnings", "", ...f.warnings.map((w) => `- ${w}`), "");
  }
  lines.push("---", "", EXPORT_FOOTER);
  return lines.join("\n") + "\n";
}

/**
 * `campaign-formulation-YYYY-MM-DD.<ext>`, UTC (so the name does not shift with the server's
 * timezone, and two exports on the same UTC day collide in the browser's download folder
 * predictably rather than by accident).
 */
export function exportFilename(ext: "json" | "md", now: Date = new Date()): string {
  const iso = now.toISOString();
  return `campaign-formulation-${iso.slice(0, 10)}.${ext}`;
}

/** `(attribute, field name)` for each per-field variant list, in the engine's order. */
const COPY_FIELDS = [
  ["headlines", "headline"],
  ["primary_texts", "primary_text"],
  ["descriptions", "description"],
] as const;

/** Issue paths use brackets for list indexes, e.g. `creative.ad_sets[0].headlines[1]`. */
function issuesForCopy(f: CampaignFormulation): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const limits: Record<string, number> = {
    headline: f.creative.limits.headline,
    primary_text: f.creative.limits.primary_text,
    description: f.creative.limits.description,
  };

  f.creative.ad_sets.forEach((adSet, ai) => {
    for (const [attribute, field] of COPY_FIELDS) {
      const variants = adSet[attribute];
      const base = `creative.ad_sets[${ai}].${attribute}`;

      if (variants.length < 1) {
        issues.push({ severity: "error", path: base, message: `Add at least 1 ${field} variant.` });
      } else if (variants.length > f.creative.limits.max_variants_per_field) {
        issues.push({
          severity: "error",
          path: base,
          message: `At most ${f.creative.limits.max_variants_per_field} ${field} variants are allowed, found ${variants.length}.`,
        });
      }

      variants.forEach((variant, vi) => {
        const path = `${base}[${vi}]`;
        if (variant.text.trim() === "") {
          issues.push({ severity: "error", path, message: `${field} text is blank.` });
          return;
        }
        // Code-point length, matching Python's len() - see `creative/limits.py` on counting.
        const length = [...variant.text].length;
        const limit = limits[field];
        if (length > limit) {
          issues.push({
            severity: "warning",
            path,
            message: `${field} is ${length} chars, over the ${limit}-char recommended length (not a hard cap)`,
          });
        }
      });
    }

    adSet.concepts.forEach((concept, ci) => {
      const path = `creative.ad_sets[${ai}].concepts[${ci}]`;
      if (concept.title.trim() === "") {
        issues.push({ severity: "error", path: `${path}.title`, message: "Concept title is blank." });
      }
      if (concept.visual_direction.trim() === "") {
        issues.push({
          severity: "error",
          path: `${path}.visual_direction`,
          message: "Visual direction is blank.",
        });
      }
      if (concept.composition.trim() === "") {
        issues.push({ severity: "error", path: `${path}.composition`, message: "Composition is blank." });
      }
      if (concept.rationale.trim() === "") {
        issues.push({ severity: "error", path: `${path}.rationale`, message: "Rationale is blank." });
      }
    });
  });

  return issues;
}

/**
 * Report everything wrong with a draft.
 *
 * Severity "error" blocks export (the draft is unusable or misrepresents spend); "warning" does
 * not - over-length copy is only past Meta's *recommended* length, not a hard cap (see
 * `engine/src/ads_pilot_engine/creative/limits.py`).
 */
export function reviewIssues(f: CampaignFormulation): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const split = f.brief.budget_split;
  const briefAdSetNames = split.ad_sets.map((a) => a.name);

  // Over-cap total: the same invariant `BudgetSplit._check_within_cap` enforces in the engine.
  const capCents = moneyToCents(split.weekly_cap);
  let allocatedCents = 0;
  let anyInvalidBudget = false;
  split.ad_sets.forEach((adSet, i) => {
    const cents = moneyToCents(adSet.weekly_budget);
    if (cents === null) {
      anyInvalidBudget = true;
      issues.push({
        severity: "error",
        path: `brief.budget_split.ad_sets[${i}].weekly_budget`,
        message:
          adSet.weekly_budget.trim() === ""
            ? `Weekly budget for ${adSet.name} is required.`
            : `Weekly budget for ${adSet.name} must be an amount like 87.50 (more than 0).`,
      });
    } else {
      allocatedCents += cents;
    }
  });
  if (capCents !== null && !anyInvalidBudget && allocatedCents > capCents) {
    issues.push({
      severity: "error",
      path: "brief.budget_split",
      message: `Ad set budgets total $${centsToMoney(allocatedCents)}, over the $${split.weekly_cap} weekly cap.`,
    });
  }

  // Bid amount: required for the two capped strategies, invalid money is an error otherwise.
  const bid = f.brief.bidding.bid_amount;
  if (bid === null) {
    if (f.brief.bidding.value === "COST_CAP" || f.brief.bidding.value === "LOWEST_COST_WITH_BID_CAP") {
      issues.push({
        severity: "error",
        path: "brief.bidding.bid_amount",
        message: `A bid amount is required for ${f.brief.bidding.value}.`,
      });
    }
  } else if (moneyToCents(bid) === null) {
    issues.push({
      severity: "error",
      path: "brief.bidding.bid_amount",
      message: `Bid amount ${bid} must be an amount like 1.50 (more than 0).`,
    });
  }

  // Age range: Meta targets 13-65, and age_min must not exceed age_max.
  split.ad_sets.forEach((adSet, i) => {
    const { age_min: min, age_max: max } = adSet.audience;
    // A blank or non-numeric input arrives as NaN, which every comparison below would silently
    // pass; report it at the field itself and skip the range checks for this ad set.
    const minIsInt = Number.isInteger(min);
    const maxIsInt = Number.isInteger(max);
    if (!minIsInt) {
      issues.push({
        severity: "error",
        path: `brief.budget_split.ad_sets[${i}].audience.age_min`,
        message: `Minimum age for ${adSet.name} must be a whole number.`,
      });
    }
    if (!maxIsInt) {
      issues.push({
        severity: "error",
        path: `brief.budget_split.ad_sets[${i}].audience.age_max`,
        message: `Maximum age for ${adSet.name} must be a whole number.`,
      });
    }
    if (!minIsInt || !maxIsInt) return;
    if (min > max) {
      issues.push({
        severity: "error",
        path: `brief.budget_split.ad_sets[${i}].audience.age_min`,
        message: `Minimum age ${min} is above the maximum age ${max}.`,
      });
    }
    if (min < 13) {
      issues.push({
        severity: "error",
        path: `brief.budget_split.ad_sets[${i}].audience.age_min`,
        message: `Minimum age must be at least 13 (Meta's floor), got ${min}.`,
      });
    }
    if (max > 65) {
      issues.push({
        severity: "error",
        path: `brief.budget_split.ad_sets[${i}].audience.age_max`,
        message: `Maximum age must be at most 65 (Meta's ceiling), got ${max}.`,
      });
    }
  });

  // The creative is keyed by ad set name, so a mismatch means copy is attached to the wrong set.
  const creativeNames = f.creative.ad_sets.map((a) => a.ad_set_name);
  if (
    creativeNames.length !== briefAdSetNames.length ||
    creativeNames.some((name, i) => name !== briefAdSetNames[i])
  ) {
    issues.push({
      severity: "error",
      path: "creative.ad_sets",
      message: `Ad set names do not match the brief (${creativeNames.join(", ")} vs ${briefAdSetNames.join(", ")}).`,
    });
  }

  issues.push(...issuesForCopy(f));
  return issues;
}

/**
 * Whether a review's issues block export.
 *
 * Errors block: the draft is unusable or misrepresents spend. Warnings do not - over-length copy
 * is only past Meta's *recommended* length, not a hard cap (see `creative/limits.py`), so it is
 * still safe to export.
 */
export function hasBlockingIssues(issues: ReviewIssue[]): boolean {
  return issues.some((i) => i.severity === "error");
}
