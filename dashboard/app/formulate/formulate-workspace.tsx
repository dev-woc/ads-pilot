"use client";

import { useCallback, useMemo, useState } from "react";

import { DAYCARE_HUB_DEFAULTS } from "@/lib/formulation/defaults";
import { recomputeDerived } from "@/lib/formulation/engine";
import type { CampaignFormulation, FormulationFormValues } from "@/lib/formulation/types";
import { reviewIssues } from "@/lib/formulation/validate";
import { isEdited } from "@/lib/formulate-ui/edit";
import { type FormulateResult, formulateCampaign } from "./actions";
import {
  type FieldErrors,
  FormulationForm,
  VARIANTS_MAX,
  VARIANTS_MIN,
} from "./formulation-form";
import { ReviewEditor } from "./review-editor";

type Step = "form" | "review";

/** A fresh copy of the defaults, so edits never reach the shared constant. */
function defaultValues(): FormulationFormValues {
  return {
    ...DAYCARE_HUB_DEFAULTS,
    geo: { ...DAYCARE_HUB_DEFAULTS.geo },
  };
}

/**
 * Owns the whole `/formulate` flow: the form values, the generated draft, and which step is on
 * screen.
 *
 * `original` and `draft` are held separately so "revert all edits" is exact and so "back to
 * form" can tell whether the draft has unsaved edits before discarding them. The only network
 * call anywhere in this feature is the `formulateCampaign` server action.
 */
export function FormulateWorkspace() {
  const [step, setStep] = useState<Step>("form");
  const [values, setValues] = useState<FormulationFormValues>(defaultValues);
  const [adminSecret, setAdminSecret] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [original, setOriginal] = useState<CampaignFormulation | null>(null);
  const [draft, setDraft] = useState<CampaignFormulation | null>(null);

  const edited = isEdited(original, draft);

  const issues = useMemo(() => (draft ? reviewIssues(draft) : []), [draft]);

  const handleChange = useCallback(
    <K extends keyof FormulationFormValues>(key: K, value: FormulationFormValues[K]) => {
      setValues((current) => ({ ...current, [key]: value }));
    },
    [],
  );

  const handleGeoChange = useCallback(
    <K extends keyof FormulationFormValues["geo"]>(
      key: K,
      value: FormulationFormValues["geo"][K],
    ) => {
      setValues((current) => ({ ...current, geo: { ...current.geo, [key]: value } }));
    },
    [],
  );

  /** Client-side shape checks. The server re-validates everything; these are for fast feedback. */
  function clientFieldErrors(): FieldErrors {
    const errors: FieldErrors = {};
    if (values.product_offer.trim() === "") errors.product_offer = "Describe the product or offer.";
    if (values.target_customer.trim() === "") {
      errors.target_customer = "Describe the target customer.";
    }
    const budget = Number(values.weekly_budget);
    if (values.weekly_budget.trim() === "" || !Number.isFinite(budget) || budget <= 0) {
      errors.weekly_budget = "Enter a weekly budget greater than zero.";
    }
    if (values.geo.center_label.trim() === "") {
      errors["geo.center_label"] = "Enter the center of the target area.";
    }
    const radius = Number(values.geo.radius);
    const [low, high] =
      values.geo.distance_unit === "mile" ? [0.63, 50] : [1, 80];
    if (values.geo.radius.trim() === "" || !Number.isFinite(radius) || radius < low || radius > high) {
      errors["geo.radius"] = `Radius must be between ${low} and ${high} ${
        values.geo.distance_unit === "mile" ? "miles" : "kilometers"
      }.`;
    }
    if (values.min_weekly_leads.trim() !== "") {
      const leads = Number(values.min_weekly_leads);
      if (!Number.isInteger(leads) || leads < 1) {
        errors.min_weekly_leads = "Enter a whole number of leads, or leave blank.";
      }
    }
    if (
      !Number.isInteger(values.variants) ||
      values.variants < VARIANTS_MIN ||
      values.variants > VARIANTS_MAX
    ) {
      errors.variants = `Choose between ${VARIANTS_MIN} and ${VARIANTS_MAX} variants per field.`;
    }
    return errors;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const local = clientFieldErrors();
    if (Object.keys(local).length > 0) {
      setFieldErrors(local);
      setError("Some fields need attention before drafting.");
      return;
    }

    setPending(true);
    setError("");
    setFieldErrors({});
    try {
      const result: FormulateResult = await formulateCampaign(values, adminSecret);
      if (result.ok) {
        const formulation = recomputeDerived(result.formulation);
        setOriginal(formulation);
        setDraft(formulation);
        setStep("review");
      } else {
        setError(result.error);
        setFieldErrors((result.fieldErrors ?? {}) as FieldErrors);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `Drafting failed: ${cause.message}`
          : "Drafting failed for an unknown reason.",
      );
    } finally {
      setPending(false);
    }
  }

  function handleReset() {
    setValues(defaultValues());
    setFieldErrors({});
    setError("");
  }

  function handleRegenerate() {
    if (edited && !window.confirm("Discard your edits and generate a new draft?")) return;
    setStep("form");
  }

  function handleRevert() {
    if (original) setDraft(original);
  }

  if (step === "review" && draft && original) {
    return (
      <div className="review-step">
        <div className="step-bar">
          <button type="button" className="button" onClick={handleRegenerate}>
            Back to form
          </button>
          <span className="muted">
            {edited ? "Edited since generation." : "Unedited since generation."}
          </span>
        </div>
        <ReviewEditor
          original={original}
          draft={draft}
          issues={issues}
          onChange={setDraft}
          onRevert={handleRevert}
        />
      </div>
    );
  }

  return (
    <form className="form-step" onSubmit={handleSubmit} noValidate>
      {error ? (
        <div className="notice" role="alert">
          <strong>Could not draft the campaign.</strong> {error}
        </div>
      ) : null}
      <FormulationForm
        values={values}
        fieldErrors={fieldErrors}
        adminSecret={adminSecret}
        pending={pending}
        onChange={handleChange}
        onGeoChange={handleGeoChange}
        onAdminSecretChange={setAdminSecret}
        onReset={handleReset}
      />
    </form>
  );
}
