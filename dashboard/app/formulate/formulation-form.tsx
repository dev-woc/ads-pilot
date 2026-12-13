"use client";

import type { ChangeEvent, ReactNode } from "react";

import { DAYCARE_HUB_DEFAULTS, GOAL_OPTIONS } from "@/lib/formulation/defaults";
import type {
  DistanceUnit,
  FieldErrors,
  FormulationFormValues,
} from "@/lib/formulation/types";
import { VARIANTS_MAX, VARIANTS_MIN } from "@/lib/formulate-ui/form-checks";

// The error type and variant bounds now live in the frozen contract (`lib/formulation/types.ts`)
// and the shared client checks (`lib/formulate-ui/form-checks.ts`). They are re-exported from here
// so existing importers - `formulate-workspace.tsx` and any test - keep working unchanged.
export type { FieldErrors } from "@/lib/formulation/types";
export { VARIANTS_MAX, VARIANTS_MIN } from "@/lib/formulate-ui/form-checks";

/**
 * One labelled control, with its error wired through `aria-describedby` + `aria-invalid`.
 * `error` is either the message for this field or `undefined`.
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
  /** Server-only auth failure ("Not authorized"), kept apart from the typed field errors. */
  adminSecretError: string;
  pending: boolean;
  /**
   * Disables only the submit button (e.g. the Python engine is not installed here). Inputs, the
   * LLM checkbox and Reset stay usable so the form can still be viewed and edited.
   */
  submitDisabled: boolean;
  onChange: <K extends keyof FormulationFormValues>(
    key: K,
    value: FormulationFormValues[K],
  ) => void;
  onAdminSecretChange: (value: string) => void;
  onReset: () => void;
};

export function FormulationForm({
  values,
  fieldErrors,
  adminSecret,
  adminSecretError,
  pending,
  submitDisabled,
  onChange,
  onAdminSecretChange,
  onReset,
}: FormulationFormProps) {
  const disabled = pending;

  return (
    <div className="panel">
      <div className="form-grid">
        <Field
          id="productOffer"
          label="Product / offer"
          hint="What the ads are for."
          error={fieldErrors.productOffer}
        >
          {(aria) => (
            <textarea
              {...aria}
              name="productOffer"
              rows={3}
              value={values.productOffer}
              disabled={disabled}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange("productOffer", e.target.value)
              }
            />
          )}
        </Field>

        <Field
          id="targetCustomer"
          label="Target customer"
          hint="Who the ads are for."
          error={fieldErrors.targetCustomer}
        >
          {(aria) => (
            <textarea
              {...aria}
              name="targetCustomer"
              rows={3}
              value={values.targetCustomer}
              disabled={disabled}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange("targetCustomer", e.target.value)
              }
            />
          )}
        </Field>

        <Field
          id="weeklyBudget"
          label="Weekly budget"
          hint="USD, per week. This is the cap the ad set budgets are split inside."
          error={fieldErrors.weeklyBudget}
        >
          {(aria) => (
            <div className="input-prefix">
              <span className="prefix" aria-hidden="true">
                $
              </span>
              <input
                {...aria}
                name="weeklyBudget"
                type="text"
                inputMode="decimal"
                value={values.weeklyBudget}
                disabled={disabled}
                onChange={(e) => onChange("weeklyBudget", e.target.value)}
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
              onChange={(e) => onChange("goal", e.target.value as FormulationFormValues["goal"])}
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
          id="minWeeklyLeads"
          label="Minimum leads per week (optional)"
          hint="Leave blank for no floor."
          error={fieldErrors.minWeeklyLeads}
        >
          {(aria) => (
            <input
              {...aria}
              name="minWeeklyLeads"
              type="text"
              inputMode="numeric"
              value={values.minWeeklyLeads}
              disabled={disabled}
              onChange={(e) => onChange("minWeeklyLeads", e.target.value)}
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
              inputMode="numeric"
              min={VARIANTS_MIN}
              max={VARIANTS_MAX}
              step={1}
              value={values.variants}
              disabled={disabled}
              onChange={(e) => onChange("variants", e.target.value)}
            />
          )}
        </Field>
      </div>

      <fieldset className="field-group">
        <legend>Local targeting</legend>
        <div className="local-targeting-grid">
          <Field id="geoCenterLabel" label="Center" error={fieldErrors.geoCenterLabel}>
            {(aria) => (
              <input
                {...aria}
                name="geoCenterLabel"
                type="text"
                value={values.geoCenterLabel}
                disabled={disabled}
                onChange={(e) => onChange("geoCenterLabel", e.target.value)}
              />
            )}
          </Field>

          <Field id="geoLat" label="Latitude (optional)" error={fieldErrors.geoLat}>
            {(aria) => (
              <input
                {...aria}
                name="geoLat"
                type="text"
                inputMode="decimal"
                value={values.geoLat}
                disabled={disabled}
                onChange={(e) => onChange("geoLat", e.target.value)}
              />
            )}
          </Field>

          <Field id="geoLon" label="Longitude (optional)" error={fieldErrors.geoLon}>
            {(aria) => (
              <input
                {...aria}
                name="geoLon"
                type="text"
                inputMode="decimal"
                value={values.geoLon}
                disabled={disabled}
                onChange={(e) => onChange("geoLon", e.target.value)}
              />
            )}
          </Field>

          <Field
            id="geoRadius"
            label="Radius"
            hint="0.63–50 miles, or 1–80 kilometers."
            error={fieldErrors.geoRadius}
          >
            {(aria) => (
              <input
                {...aria}
                name="geoRadius"
                type="text"
                inputMode="decimal"
                value={values.geoRadius}
                disabled={disabled}
                onChange={(e) => onChange("geoRadius", e.target.value)}
              />
            )}
          </Field>

          <Field id="geoDistanceUnit" label="Distance unit" error={fieldErrors.geoDistanceUnit}>
            {(aria) => (
              <select
                {...aria}
                name="geoDistanceUnit"
                value={values.geoDistanceUnit}
                disabled={disabled}
                onChange={(e) => onChange("geoDistanceUnit", e.target.value as DistanceUnit)}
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
            id="useLlm"
            name="useLlm"
            type="checkbox"
            checked={values.useLlm}
            disabled={disabled}
            onChange={(e) => onChange("useLlm", e.target.checked)}
          />
          <span>Use LLM if configured (may spend paid Anthropic credit)</span>
        </label>
        <p className="field-hint muted">
          Off by default: the brief and creative are generated deterministically from rules and
          templates. Tick this to draft with an LLM instead; it only takes effect when a provider
          key is set.
        </p>
      </div>

      <div className="field" style={{ maxWidth: "24rem" }}>
        <label htmlFor="formulate-admin-secret">Admin secret</label>
        <input
          id="formulate-admin-secret"
          type="password"
          name="adminSecret"
          autoComplete="current-password"
          required
          value={adminSecret}
          disabled={disabled}
          aria-invalid={adminSecretError !== ""}
          aria-describedby={adminSecretError ? "adminSecret-error" : undefined}
          onChange={(e) => onAdminSecretChange(e.target.value)}
        />
        {adminSecretError ? (
          <p className="field-error" id="adminSecret-error" role="alert">
            {adminSecretError}
          </p>
        ) : null}
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="button button-primary"
          disabled={pending || submitDisabled}
        >
          {pending ? "Drafting…" : "Draft campaign"}
        </button>
        <button
          type="button"
          className="button"
          disabled={disabled}
          onClick={onReset}
        >
          Reset to defaults
        </button>
        <span className="muted" aria-hidden="true">
          Defaults: ${DAYCARE_HUB_DEFAULTS.weeklyBudget}/week ·{" "}
          {DAYCARE_HUB_DEFAULTS.geoCenterLabel}
        </span>
      </div>
    </div>
  );
}
