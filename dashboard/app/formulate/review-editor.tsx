"use client";

import { Fragment, useEffect, useRef, useState, type ChangeEvent } from "react";

import type {
  AdSet,
  AdSetCreative,
  CampaignFormulation,
  CopyField,
  ReviewIssue,
} from "@/lib/formulation/types";
import {
  COPY_LISTS,
  type CopyListName,
  addCopyVariant,
  isEdited,
  parseCommaList,
  removeCopyVariant,
  setAdSetAudience,
  setAdSetReasoning,
  setAdSetWeeklyBudget,
  setBidAmount,
  setBiddingReasoning,
  setBudgetSplitReasoning,
  setConceptField,
  setCopyText,
  setObjectiveReasoning,
} from "@/lib/formulate-ui/edit";
import { fieldIdForPath, firstErrorAt } from "@/lib/formulate-ui/issue-lookup";
import { ExportPanel } from "./export-panel";

const LIMIT_WORDING = "recommended";

/**
 * The review step: the generated draft, editable, next to the export controls.
 *
 * What is read-only and why: the input summary (it is what the draft was generated *from*),
 * the objective value, `generated_by`, the warnings, the copy limits themselves, and the ad set
 * names — the creative is keyed by ad set name, so renaming one would orphan its headlines and
 * concepts.
 *
 * What is editable: the reasoning prose, per-ad-set money and audience targeting, bidding, and
 * every copy variant and concept field.
 */
export function ReviewEditor({
  original,
  draft,
  issues,
  onChange,
  onRevert,
}: {
  original: CampaignFormulation;
  draft: CampaignFormulation;
  issues: ReviewIssue[];
  onChange: (next: CampaignFormulation) => void;
  onRevert: () => void;
}) {
  const { brief, creative } = draft;
  const { limits } = creative;
  const edited = isEdited(original, draft);
  // `issues` is the same list the Checks section renders below; these two are the only paths it
  // records for an editable money field, so they are the only ones shown inline.
  const bidError = firstErrorAt(issues, "brief.bidding.bid_amount");
  const limitFor: Record<CopyField, number> = {
    headline: limits.headline,
    primary_text: limits.primary_text,
    description: limits.description,
  };

  return (
    <>
      <section aria-labelledby="warnings-h">
        <h2 id="warnings-h">Review these first</h2>
        <div className={brief.warnings.length || creative.warnings.length ? "notice" : "panel"}>
          {brief.warnings.length === 0 && creative.warnings.length === 0 ? (
            <p className="muted">No warnings from either generator.</p>
          ) : (
            <ul className="warning-list">
              {brief.warnings.map((warning) => (
                <li key={`brief-${warning}`}>
                  <span className="badge badge-blocked">brief</span> {warning}
                </li>
              ))}
              {creative.warnings.map((warning) => (
                <li key={`creative-${warning}`}>
                  <span className="badge badge-blocked">creative</span> {warning}
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            This is a draft. Nothing on this page publishes ads or touches an ad account.
          </p>
        </div>
      </section>

      <section aria-labelledby="summary-h">
        <h2 id="summary-h">Input summary</h2>
        <div className="panel">
          <dl className="summary-list">
            <div>
              <dt>Product / offer</dt>
              <dd>{brief.input.product_offer}</dd>
            </div>
            <div>
              <dt>Target customer</dt>
              <dd>{brief.input.target_customer}</dd>
            </div>
            <div>
              <dt>Weekly budget</dt>
              <dd className="mono">{brief.input.weekly_budget}</dd>
            </div>
            <div>
              <dt>Goal</dt>
              <dd className="mono">{brief.input.goal}</dd>
            </div>
            <div>
              <dt>Minimum leads per week</dt>
              <dd>{brief.input.min_weekly_leads ?? "—"}</dd>
            </div>
            <div>
              <dt>Geo</dt>
              <dd>
                {brief.input.geo.radius} {brief.input.geo.distance_unit}(s) around{" "}
                {brief.input.geo.center_label}
                {brief.input.geo.lat && brief.input.geo.lon
                  ? ` (${brief.input.geo.lat}, ${brief.input.geo.lon})`
                  : ""}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section aria-labelledby="objective-h">
        <h2 id="objective-h">Objective</h2>
        <div className="panel">
          <p>
            <span className="badge">{brief.objective.value}</span>
          </p>
          <label htmlFor="objective-reasoning">Reasoning</label>
          <textarea
            id="objective-reasoning"
            rows={4}
            value={brief.objective.reasoning}
            onChange={(e) =>
              onChange(setObjectiveReasoning(draft, e.target.value))
            }
          />
        </div>
      </section>

      <section aria-labelledby="budget-h">
        <h2 id="budget-h">Budget split</h2>
        <div className="panel">
          <div className="field">
            <label htmlFor="budget-reasoning">Split reasoning</label>
            <textarea
              id="budget-reasoning"
              rows={3}
              value={brief.budget_split.reasoning}
              onChange={(e) => onChange(setBudgetSplitReasoning(draft, e.target.value))}
            />
          </div>

          <div className="table-wrap">
            <table>
              <caption className="muted">
                Weekly budgets are editable; daily figures are derived (weekly ÷ 7) and shown
                for reference.
              </caption>
              <thead>
                <tr>
                  <th>Ad set</th>
                  <th className="num">Weekly budget</th>
                  <th className="num">Daily (derived)</th>
                </tr>
              </thead>
              <tbody>
                {brief.budget_split.ad_sets.map((adSet, index) => {
                  // The same path `reviewIssues` records for this row, so the error lands next to
                  // the input that caused it instead of only in the Checks list below.
                  const budgetError = firstErrorAt(
                    issues,
                    `brief.budget_split.ad_sets[${index}].weekly_budget`,
                  );
                  return (
                    <tr key={adSet.name}>
                      <td>{adSet.name}</td>
                      <td className="num">
                        <label className="visually-hidden" htmlFor={`budget-${index}`}>
                          Weekly budget for {adSet.name}
                        </label>
                        <input
                          id={`budget-${index}`}
                          className="input-compact num"
                          type="text"
                          inputMode="decimal"
                          value={adSet.weekly_budget}
                          aria-invalid={budgetError ? "true" : undefined}
                          aria-describedby={budgetError ? `budget-${index}-error` : undefined}
                          onChange={(e) =>
                            onChange(setAdSetWeeklyBudget(draft, index, e.target.value))
                          }
                        />
                        {budgetError ? (
                          <p id={`budget-${index}-error`} className="field-error">
                            {budgetError}
                          </p>
                        ) : null}
                      </td>
                      <td className="num mono">{adSet.daily_budget || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="money-line">
            Weekly total <strong className="mono">{brief.budget_split.weekly_total || "—"}</strong>{" "}
            of cap <strong className="mono">{brief.budget_split.weekly_cap}</strong> · daily total{" "}
            <strong className="mono">{brief.budget_split.daily_total || "—"}</strong>
          </p>
        </div>
      </section>

      {brief.budget_split.ad_sets.map((adSet, index) => (
        <AdSetEditor
          key={adSet.name}
          adSet={adSet}
          index={index}
          creative={creative.ad_sets[index]}
          limitFor={limitFor}
          maxVariants={limits.max_variants_per_field}
          issues={issues}
          onChange={onChange}
          draft={draft}
        />
      ))}

      <section aria-labelledby="bidding-h">
        <h2 id="bidding-h">Bidding</h2>
        <div className="panel">
          <p>
            <span className="badge">{brief.bidding.value}</span>
            {brief.bidding.bid_amount ? (
              <span className="mono"> · bid {brief.bidding.bid_amount}</span>
            ) : null}
          </p>
          <div className="field">
            <label htmlFor="bid-amount">Bid amount (optional)</label>
            <input
              id="bid-amount"
              className="input-compact"
              type="text"
              inputMode="decimal"
              value={brief.bidding.bid_amount ?? ""}
              aria-invalid={bidError ? "true" : undefined}
              aria-describedby={bidError ? "bid-amount-error" : undefined}
              onChange={(e) => onChange(setBidAmount(draft, e.target.value))}
            />
            {bidError ? (
              <p id="bid-amount-error" className="field-error">
                {bidError}
              </p>
            ) : null}
            <p className="field-hint muted">Leave blank for no bid cap.</p>
          </div>
          <div className="field">
            <label htmlFor="bidding-reasoning">Reasoning</label>
            <textarea
              id="bidding-reasoning"
              rows={3}
              value={brief.bidding.reasoning}
              onChange={(e) => onChange(setBiddingReasoning(draft, e.target.value))}
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="issues-h">
        <h2 id="issues-h">Checks</h2>
        <div className="panel">
          {issues.length === 0 ? (
            <p className="muted">No problems found in this draft.</p>
          ) : (
            <ul className="issue-list">
              {issues.map((issue, index) => (
                <li key={`${issue.severity}-${index}`} className={`issue issue-${issue.severity}`}>
                  <span className={`badge badge-${issue.severity === "error" ? "fail" : "blocked"}`}>
                    {issue.severity}
                  </span>{" "}
                  <IssueMessage issue={issue} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-labelledby="export-h">
        <h2 id="export-h">Export</h2>
        <ExportPanel draft={draft} issues={issues} />
      </section>

      <div className="review-footer">
        <button
          type="button"
          className="button"
          disabled={!edited}
          onClick={() => {
            if (window.confirm("Revert all edits back to the generated draft?")) onRevert();
          }}
        >
          Revert all edits
        </button>
        <span className="muted">
          {edited
            ? "Resets every field to the draft as generated."
            : "No edits yet — nothing to revert."}
        </span>
      </div>
    </>
  );
}

/**
 * A comma-separated input over a `string[]` field.
 *
 * The raw text is held in local state while typing and committed on each keystroke, because
 * re-deriving the text from the parsed array on every render would delete a trailing comma and
 * fight the caret. `onBlur` re-syncs from the array, so a discarded blank entry shows up as soon
 * as the user leaves the field.
 */
function CommaListField({
  id,
  label,
  hint,
  values,
  onCommit,
}: {
  id: string;
  label: string;
  hint: string;
  values: string[];
  onCommit: (next: string[]) => void;
}) {
  const [text, setText] = useState(() => values.join(", "));
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onCommit(parseCommaList(e.target.value));
        }}
        onBlur={() => setText(values.join(", "))}
      />
      <p className="field-hint muted">{hint}</p>
    </div>
  );
}

/**
 * The `aria-invalid` / `aria-describedby` pair for an input with an inline error, following the
 * budget and bid pattern: the error paragraph's id is always `<input id>-error`.
 */
function errorAria(id: string, error: string | null) {
  return {
    "aria-invalid": error ? ("true" as const) : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
}

/** The inline error paragraph under an input, or nothing. */
function FieldError({ id, error }: { id: string; error: string | null }) {
  return error ? (
    <p id={`${id}-error`} className="field-error">
      {error}
    </p>
  ) : null;
}

/**
 * One Checks entry's message. When the issue maps to a single input, the message is a button
 * that moves focus there (and scrolls it into view); otherwise it is plain text, as before.
 */
function IssueMessage({ issue }: { issue: ReviewIssue }) {
  const id = fieldIdForPath(issue.path);
  if (!id) return <>{issue.message}</>;
  return (
    <button
      type="button"
      className="issue-link"
      onClick={() => {
        const el = document.getElementById(id);
        if (!el) return;
        el.focus();
        el.scrollIntoView({ block: "center" });
      }}
    >
      {issue.message}
    </button>
  );
}

const AGE_RE = /^\d{1,3}$/;

/**
 * An age input over a committed `number`, modelled on `CommaListField`.
 *
 * The raw text lives in local state so the field can be blank (or half-typed) without the draft
 * becoming `0`: only a 1-3 digit whole number is committed. Out-of-range values (5, 70) *do*
 * commit, so `reviewIssues` flags them inline and in Checks. Anything else shows a local error and
 * leaves the draft at its last good value; blur re-syncs the text from that value. While the field
 * is not focused, an external change to the value (e.g. "Revert all edits") re-syncs it too.
 */
function AgeField({
  id,
  label,
  value,
  requiredMessage,
  issueError,
  forceInvalid,
  extraDescribedBy,
  onCommit,
}: {
  id: string;
  label: string;
  value: number;
  requiredMessage: string;
  issueError: string | null;
  /** Mark invalid even without an error of its own (the max side of an inverted range). */
  forceInvalid?: boolean;
  /** Another field's error that also describes this one. */
  extraDescribedBy?: string;
  onCommit: (next: number) => void;
}) {
  const [text, setText] = useState(() => String(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);

  const localError = AGE_RE.test(text)
    ? null
    : text.trim() === ""
      ? requiredMessage
      : "Enter a whole number.";
  const error = localError ?? issueError;
  const describedBy = [error ? `${id}-error` : null, extraDescribedBy ?? null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input-compact"
        type="text"
        inputMode="numeric"
        value={text}
        aria-invalid={error || forceInvalid ? "true" : undefined}
        aria-describedby={describedBy || undefined}
        onFocus={() => {
          focused.current = true;
        }}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (AGE_RE.test(next)) onCommit(parseInt(next, 10));
        }}
        onBlur={() => {
          focused.current = false;
          setText(String(value));
        }}
      />
      <FieldError id={id} error={error} />
    </div>
  );
}

function charClass(length: number, limit: number): string {
  return length > limit ? "char-counter char-counter-over" : "char-counter char-counter-ok";
}

/** The live length readout for one variant: a recommendation, never a hard cap. */
function CharCounter({
  text,
  limit,
  field,
  truncated,
  originalLength,
}: {
  text: string;
  limit: number;
  field: CopyField;
  truncated: boolean;
  originalLength: number;
}) {
  return (
    <p className={charClass(text.length, limit)}>
      {text.length} / {limit} {LIMIT_WORDING}
      {truncated ? ` · truncated from ${originalLength} chars` : ""}
      <span className="visually-hidden">
        {" "}
        characters for this {field.replace("_", " ")}
      </span>
    </p>
  );
}

function AdSetEditor({
  adSet,
  index,
  creative,
  limitFor,
  maxVariants,
  issues,
  draft,
  onChange,
}: {
  adSet: AdSet;
  index: number;
  creative: AdSetCreative;
  limitFor: Record<CopyField, number>;
  maxVariants: number;
  issues: ReviewIssue[];
  draft: CampaignFormulation;
  onChange: (next: CampaignFormulation) => void;
}) {
  const idPrefix = `adset-${index}`;
  const creativePath = `creative.ad_sets[${index}]`;
  const audiencePath = `brief.budget_split.ad_sets[${index}].audience`;
  const ageMinError = firstErrorAt(issues, `${audiencePath}.age_min`);
  const ageMaxError = firstErrorAt(issues, `${audiencePath}.age_max`);
  // `reviewIssues` records an inverted range only at age_min, but the max input is half of the
  // problem, so it is marked invalid too and described by the min input's error.
  const rangeInverted =
    ageMinError !== null && adSet.audience.age_min > adSet.audience.age_max;

  return (
    <section aria-labelledby={`${idPrefix}-h`}>
      <h2 id={`${idPrefix}-h`}>{adSet.name}</h2>
      <div className="panel">
        <p className="muted">
          Ad set names are read-only: the creative below is keyed by them, so renaming one would
          orphan its variants.
        </p>

        <div className="form-grid">
          <div className="field">
            <label htmlFor={`${idPrefix}-reasoning`}>Ad set reasoning</label>
            <textarea
              id={`${idPrefix}-reasoning`}
              rows={3}
              value={adSet.reasoning}
              onChange={(e) => onChange(setAdSetReasoning(draft, index, e.target.value))}
            />
          </div>

          <CommaListField
            id={`${idPrefix}-interests`}
            label="Interests"
            hint="Comma-separated. Blank entries are dropped."
            values={adSet.audience.interests}
            onCommit={(next) => onChange(setAdSetAudience(draft, index, { interests: next }))}
          />

          <CommaListField
            id={`${idPrefix}-placements`}
            label="Placements"
            hint="Comma-separated. Blank entries are dropped."
            values={adSet.audience.placements}
            onCommit={(next) => onChange(setAdSetAudience(draft, index, { placements: next }))}
          />

          <AgeField
            id={`${idPrefix}-age-min`}
            label="Minimum age"
            value={adSet.audience.age_min}
            requiredMessage="Minimum age is required."
            issueError={ageMinError}
            onCommit={(next) => onChange(setAdSetAudience(draft, index, { age_min: next }))}
          />

          <AgeField
            id={`${idPrefix}-age-max`}
            label="Maximum age"
            value={adSet.audience.age_max}
            requiredMessage="Maximum age is required."
            issueError={ageMaxError}
            forceInvalid={rangeInverted}
            extraDescribedBy={rangeInverted ? `${idPrefix}-age-min-error` : undefined}
            onCommit={(next) => onChange(setAdSetAudience(draft, index, { age_max: next }))}
          />
        </div>

        <div className="field">
          <label htmlFor={`${idPrefix}-audience-reasoning`}>Audience reasoning</label>
          <textarea
            id={`${idPrefix}-audience-reasoning`}
            rows={3}
            value={adSet.audience.reasoning}
            onChange={(e) =>
              onChange(setAdSetAudience(draft, index, { reasoning: e.target.value }))
            }
          />
        </div>

        {COPY_LISTS.map(({ name, field, label }) => {
          const variants = creative[name];
          const limit = limitFor[field];
          const atMax = variants.length >= maxVariants;
          const addId = `${idPrefix}-${name}-add`;
          // A count error ("add at least 1", "at most N") belongs to the list, so it sits by the
          // Add button rather than under any one variant.
          const listError = firstErrorAt(issues, `${creativePath}.${name}`);
          return (
            <Fragment key={name}>
              <h3>
                {label}{" "}
                <span className="muted">
                  ({variants.length}/{maxVariants} variants · {limit} characters{" "}
                  {LIMIT_WORDING})
                </span>
              </h3>
              <div className="variant-list">
                {variants.map((variant, variantIdx) => {
                  const variantId = `${idPrefix}-${name}-${variantIdx}`;
                  // Errors only: an over-length warning must not mark the textarea invalid.
                  const variantError = firstErrorAt(issues, `${creativePath}.${name}[${variantIdx}]`);
                  return (
                  <div className="variant-row" key={`${name}-${variantIdx}`}>
                    <label className="visually-hidden" htmlFor={variantId}>
                      {label} variant {variantIdx + 1}
                    </label>
                    <textarea
                      id={variantId}
                      rows={field === "primary_text" ? 4 : 2}
                      value={variant.text}
                      {...errorAria(variantId, variantError)}
                      onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                        onChange(setCopyText(draft, index, name as CopyListName, variantIdx, e.target.value))
                      }
                    />
                    <FieldError id={variantId} error={variantError} />
                    <div className="variant-meta">
                      <CharCounter
                        text={variant.text}
                        limit={limit}
                        field={field}
                        truncated={variant.truncated}
                        originalLength={variant.original_length}
                      />
                      <button
                        type="button"
                        className="button button-quiet"
                        disabled={variants.length <= 1}
                        onClick={() => onChange(removeCopyVariant(draft, index, name as CopyListName, variantIdx))}
                      >
                        Remove variant {variantIdx + 1}
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
              <div className="variant-add">
                {/* aria-disabled rather than disabled, so a Checks link can still focus this
                    button when the list is over the limit. */}
                <button
                  id={addId}
                  type="button"
                  className="button button-quiet"
                  aria-disabled={atMax ? "true" : undefined}
                  aria-describedby={listError ? `${addId}-error` : undefined}
                  onClick={() => {
                    if (!atMax) onChange(addCopyVariant(draft, index, name as CopyListName));
                  }}
                >
                  Add {field.replace("_", " ")} variant
                </button>
                {atMax ? (
                  <span className="muted">At the {maxVariants}-variant limit for this field.</span>
                ) : null}
                {listError ? (
                  <p id={`${addId}-error`} className="field-error">
                    {listError}
                  </p>
                ) : null}
              </div>
            </Fragment>
          );
        })}
      </div>

      <h3>Concepts</h3>
      {creative.concepts.map((concept, conceptIdx) => {
        const cid = `${idPrefix}-c${conceptIdx}`;
        const conceptPath = `${creativePath}.concepts[${conceptIdx}]`;
        const titleError = firstErrorAt(issues, `${conceptPath}.title`);
        const visualError = firstErrorAt(issues, `${conceptPath}.visual_direction`);
        const compositionError = firstErrorAt(issues, `${conceptPath}.composition`);
        const rationaleError = firstErrorAt(issues, `${conceptPath}.rationale`);
        return (
        <div className="panel concept-card" key={`${idPrefix}-concept-${conceptIdx}`}>
          <p>
            <span className="badge">{concept.format}</span>
            {concept.duration_seconds !== null ? (
              <span className="muted"> · {concept.duration_seconds}s</span>
            ) : null}
          </p>
          <div className="field">
            <label htmlFor={`${cid}-title`}>Title</label>
            <input
              id={`${cid}-title`}
              type="text"
              value={concept.title}
              {...errorAria(`${cid}-title`, titleError)}
              onChange={(e) =>
                onChange(setConceptField(draft, index, conceptIdx, "title", e.target.value))
              }
            />
            <FieldError id={`${cid}-title`} error={titleError} />
          </div>
          <div className="field">
            <label htmlFor={`${cid}-visual`}>Visual direction</label>
            <textarea
              id={`${cid}-visual`}
              rows={3}
              value={concept.visual_direction}
              {...errorAria(`${cid}-visual`, visualError)}
              onChange={(e) =>
                onChange(
                  setConceptField(draft, index, conceptIdx, "visual_direction", e.target.value),
                )
              }
            />
            <FieldError id={`${cid}-visual`} error={visualError} />
          </div>
          <div className="field">
            <label htmlFor={`${cid}-composition`}>Composition</label>
            <textarea
              id={`${cid}-composition`}
              rows={3}
              value={concept.composition}
              {...errorAria(`${cid}-composition`, compositionError)}
              onChange={(e) =>
                onChange(setConceptField(draft, index, conceptIdx, "composition", e.target.value))
              }
            />
            <FieldError id={`${cid}-composition`} error={compositionError} />
          </div>
          <div className="field">
            <label htmlFor={`${cid}-ost`}>On-screen text (optional)</label>
            <input
              id={`${cid}-ost`}
              type="text"
              value={concept.on_screen_text ?? ""}
              onChange={(e) =>
                onChange(setConceptField(draft, index, conceptIdx, "on_screen_text", e.target.value))
              }
            />
            <p className="field-hint muted">Leave blank for none.</p>
          </div>
          <div className="field">
            <label htmlFor={`${cid}-rationale`}>Rationale</label>
            <textarea
              id={`${cid}-rationale`}
              rows={3}
              value={concept.rationale}
              {...errorAria(`${cid}-rationale`, rationaleError)}
              onChange={(e) =>
                onChange(setConceptField(draft, index, conceptIdx, "rationale", e.target.value))
              }
            />
            <FieldError id={`${cid}-rationale`} error={rationaleError} />
          </div>
        </div>
        );
      })}
    </section>
  );
}
