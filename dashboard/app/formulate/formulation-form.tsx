"use client";

import type { ChangeEvent, ReactNode } from "react";

import { DAYCARE_HUB_DEFAULTS, GOAL_OPTIONS } from "@/lib/formulation/defaults";
import type { DistanceUnit, FormulationFormValues, GoalValue } from "@/lib/formulation/types";

/** Field keys `fieldErrors` from the action may be keyed by. */
export type FormulationFieldKey =
  | "product_offer"
  | "target_customer"
  | "weekly_budget"
  | "goal"
  | "min_weekly_leads"
  | "geo.center_label"
  | "geo.lat"
  | "geo.lon"
  | "geo.radius"
  | "geo.distance_unit"
  | "variants"
  | "use_llm"
  | "adminSecret"
  | "form";

export type FieldErrors = Partial<Record<FormulationFieldKey, string>>;

/** Variants per copy field. The per-ad ceiling comes from `creative.limits`; 1 is the floor. */
export const VARIANTS_MIN = 1;
export const VARIANTS_MAX = 5;

/**
 * One labelled control, with its error wired through `aria-describedby` + `aria-invalid`.
 * `error` is either the action's message for this field or `undefined`.
 */
function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  children: (aria: {
    id: string;
    "aria-invalid": boolean;
    "aria-describedby": string | undefined;
  }) => ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        "aria-invalid": error !== undefined,
        "aria-describedby": describedBy,
      })}
      {hint ? (
        <p className="field-hint muted" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export type FormulationFormProps = {
  values: FormulationFormValues;
  fieldErrors: FieldErrors;
  adminSecret: string;
  pending: boolean;
  onChange: <K extends keyof FormulationFormValues>(
    key: K,
    value: FormulationFormValues[K],
  ) => void;
  onGeoChange: <K extends keyof FormulationFormValues["geo"]>(
    key: K,
    value: FormulationFormValues["geo"][K],
  ) => void;
  onAdminSecretChange: (value: string) => void;
  onReset: () => void;
};

export function FormulationForm({
  values,
  fieldErrors,
  adminSecret,
  pending,
  onChange,
  onGeoChange,
  onAdminSecretChange,
  onReset,
}: FormulationFormProps) {
  const disabled = pending;

  return (
    <div className="panel">
      <div className="form-grid">
        <Field
          id="product_offer"
          label="Product / offer"
          hint="What the ads are for."
          error={fieldErrors.product_offer}
        >
          {(aria) => (
            <textarea
              {...aria}
              name="product_offer"
              rows={3}
              value={values.product_offer}
              disabled={disabled}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange("product_offer", e.target.value)
              }
            />
          )}
        </Field>

        <Field
          id="target_customer"
          label="Target customer"
          hint="Who the ads are for."
          error={fieldErrors.target_customer}
        >
          {(aria) => (
            <textarea
              {...aria}
              name="target_customer"
              rows={3}
              value={values.target_customer}
              disabled={disabled}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange("target_customer", e.target.value)
              }
            />
          )}
        </Field>

        <Field
          id="weekly_budget"
          label="Weekly budget"
          hint="USD, per week. This is the cap the ad set budgets are split inside."
          error={fieldErrors.weekly_budget}
        >
          {(aria) => (
            <div className="input-prefix">
              <span className="prefix" aria-hidden="true">
                $
              </span>
              <input
                {...aria}
                name="weekly_budget"
                type="text"
                inputMode="decimal"
                value={values.weekly_budget}
                disabled={disabled}
                onChange={(e) => onChange("weekly_budget", e.target.value)}
              />
            </div>
          )}
        </Field>

        <Field id="goal" label="Goal" error={fieldErrors.goal}>
          {(aria) => (
            <select
              {...aria}
              name="goal"
              value={values.goal}
              disabled={disabled}
              onChange={(e) => onChange("goal", e.target.value as GoalValue)}
            >
              {GOAL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field
          id="min_weekly_leads"
          label="Minimum leads per week (optional)"
          hint="Leave blank for no floor."
          error={fieldErrors.min_weekly_leads}
        >
          {(aria) => (
            <input
              {...aria}
              name="min_weekly_leads"
              type="text"
              inputMode="numeric"
              value={values.min_weekly_leads}
              disabled={disabled}
              onChange={(e) => onChange("min_weekly_leads", e.target.value)}
            />
          )}
        </Field>

        <Field
          id="variants"
          label="Variants per field"
          hint={`How many headlines, primary texts and descriptions to draft per ad set (${VARIANTS_MIN}–${VARIANTS_MAX}).`}
          error={fieldErrors.variants}
        >
          {(aria) => (
            <input
              {...aria}
              name="variants"
              type="number"
              min={VARIANTS_MIN}
              max={VARIANTS_MAX}
              step={1}
              value={values.variants}
              disabled={disabled}
              onChange={(e) => onChange("variants", Number(e.target.value))}
            />
          )}
        </Field>
      </div>

      <fieldset className="field-group">
        <legend>Local targeting</legend>
        <div className="form-grid">
          <Field id="geo-center" label="Center" error={fieldErrors["geo.center_label"]}>
            {(aria) => (
              <input
                {...aria}
                name="geo.center_label"
                type="text"
                value={values.geo.center_label}
                disabled={disabled}
                onChange={(e) => onGeoChange("center_label", e.target.value)}
              />
            )}
          </Field>

          <Field
            id="geo-lat"
            label="Latitude (optional)"
            error={fieldErrors["geo.lat"]}
          >
            {(aria) => (
              <input
                {...aria}
                name="geo.lat"
                type="text"
                inputMode="decimal"
                value={values.geo.lat}
                disabled={disabled}
                onChange={(e) => onGeoChange("lat", e.target.value)}
              />
            )}
          </Field>

          <Field
            id="geo-lon"
            label="Longitude (optional)"
            error={fieldErrors["geo.lon"]}
          >
            {(aria) => (
              <input
                {...aria}
                name="geo.lon"
                type="text"
                inputMode="decimal"
                value={values.geo.lon}
                disabled={disabled}
                onChange={(e) => onGeoChange("lon", e.target.value)}
              />
            )}
          </Field>

          <Field
            id="geo-radius"
            label="Radius"
            hint="0.63–50 miles, or 1–80 kilometers."
            error={fieldErrors["geo.radius"]}
          >
            {(aria) => (
              <input
                {...aria}
                name="geo.radius"
                type="text"
                inputMode="decimal"
                value={values.geo.radius}
                disabled={disabled}
                onChange={(e) => onGeoChange("radius", e.target.value)}
              />
            )}
          </Field>

          <Field
            id="geo-unit"
            label="Distance unit"
            error={fieldErrors["geo.distance_unit"]}
          >
            {(aria) => (
              <select
                {...aria}
                name="geo.distance_unit"
                value={values.geo.distance_unit}
                disabled={disabled}
                onChange={(e) => onGeoChange("distance_unit", e.target.value as DistanceUnit)}
              >
                <option value="mile">Miles</option>
                <option value="kilometer">Kilometers</option>
              </select>
            )}
          </Field>
        </div>
      </fieldset>

      <div className="field">
        <label className="checkbox">
          <input
            name="use_llm"
            type="checkbox"
            checked={values.use_llm}
            disabled={disabled}
            onChange={(e) => onChange("use_llm", e.target.checked)}
          />
          <span>Use LLM if configured</span>
        </label>
        <p className="field-hint muted">
          When off — or when no provider key is set — the brief and creative are generated
          deterministically from rules and templates.
        </p>
      </div>

      <div className="field">
        <label htmlFor="formulate-admin-secret">Admin secret</label>
        <input
          id="formulate-admin-secret"
          type="password"
          name="adminSecret"
          autoComplete="current-password"
          required
          value={adminSecret}
          disabled={disabled}
          aria-invalid={fieldErrors.adminSecret !== undefined}
          aria-describedby={fieldErrors.adminSecret ? "adminSecret-error" : undefined}
          onChange={(e) => onAdminSecretChange(e.target.value)}
        />
        {fieldErrors.adminSecret ? (
          <p className="field-error" id="adminSecret-error" role="alert">
            {fieldErrors.adminSecret}
          </p>
        ) : null}
      </div>

      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={disabled}>
          {pending ? "Drafting…" : "Draft campaign"}
        </button>
        <button
          type="button"
          className="button"
          disabled={disabled}
          onClick={onReset}
        >
          Reset to daycare-hub defaults
        </button>
        <span className="muted" aria-hidden="true">
          Defaults: {DAYCARE_HUB_DEFAULTS.weekly_budget}/week ·{" "}
          {DAYCARE_HUB_DEFAULTS.geo.center_label}
        </span>
      </div>
    </div>
  );
}
