"use client";

import { useCallback, useMemo, useState } from "react";

import { DAYCARE_HUB_DEFAULTS } from "@/lib/formulation/defaults";
import { recomputeDerived, reviewIssues } from "@/lib/formulation/export";
import type {
  CampaignFormulation,
  FieldErrors,
  FormulateResult,
  FormulationFormValues,
} from "@/lib/formulation/types";
import { ENGINE_UNAVAILABLE, preSubmitCheck } from "@/lib/formulate-ui/form-checks";
import { isEdited } from "@/lib/formulate-ui/edit";
import { formulateCampaign } from "./actions";
import { FormulationForm } from "./formulation-form";
import { ReviewEditor } from "./review-editor";

type Step = "form" | "review";

/** A fresh copy of the defaults, so edits never reach the shared constant. */
function defaultValues(): FormulationFormValues {
  return { ...DAYCARE_HUB_DEFAULTS };
}

/**
 * Owns the whole `/formulate` flow: the form values, the generated draft, and which step is on
 * screen.
 *
 * `original` and `draft` are held separately so "revert all edits" is exact and so "back to
 * form" can tell whether the draft has unsaved edits before discarding them. The only network
 * call anywhere in this feature is the `formulateCampaign` server action.
 *
 * `engineAvailable` is computed server-side by the page. When false (e.g. a deployment without
 * the Python engine), the form stays viewable and editable but drafting is disabled.
 */
export function FormulateWorkspace({ engineAvailable }: { engineAvailable: boolean }) {
  const [step, setStep] = useState<Step>("form");
  const [values, setValues] = useState<FormulationFormValues>(defaultValues);
  const [adminSecret, setAdminSecret] = useState("");
  const [adminSecretError, setAdminSecretError] = useState("");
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

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    // Defence in depth: the submit button is disabled without the engine, but Enter in a field
    // can still submit the form. The status notice above the form already explains why.
    if (!engineAvailable) return;

    // Fast-feedback pass only; the server re-validates everything and is the authority. Field
    // and secret checks both run so every problem shows at once, and a stale error clears.
    const check = preSubmitCheck(values, adminSecret, engineAvailable);
    if (!check.ok) {
      setFieldErrors(check.fieldErrors);
      setAdminSecretError(check.adminSecretError);
      setError(check.error);
      return;
    }

    setPending(true);
    setError("");
    setAdminSecretError("");
    setFieldErrors({});
    try {
      const result: FormulateResult = await formulateCampaign(values, adminSecret);
      if (result.ok) {
        const formulation = recomputeDerived(result.formulation);
        setOriginal(formulation);
        setDraft(formulation);
        setStep("review");
      } else if (result.error === "Not authorized") {
        // Which secret is wrong is not a field the form validates, so the server's message
        // belongs against the secret input, not in the form-level banner.
        setAdminSecretError(result.error);
      } else {
        setError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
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
    setAdminSecretError("");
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
      {engineAvailable ? null : (
        <div className="notice" role="status">
          {ENGINE_UNAVAILABLE}
        </div>
      )}
      {error ? (
        <div className="notice" role="alert">
          <strong>Could not draft the campaign.</strong> {error}
        </div>
      ) : null}
      <FormulationForm
        values={values}
        fieldErrors={fieldErrors}
        adminSecret={adminSecret}
        adminSecretError={adminSecretError}
        pending={pending}
        submitDisabled={!engineAvailable}
        onChange={handleChange}
        onAdminSecretChange={setAdminSecret}
        onReset={handleReset}
      />
    </form>
  );
}
