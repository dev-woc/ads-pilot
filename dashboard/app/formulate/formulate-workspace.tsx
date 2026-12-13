"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
import {
  FIELD_LABELS,
  clearFieldError,
  fieldDomId,
  firstInvalidField,
  invalidFieldsInOrder,
  type FormFieldKey,
} from "@/lib/formulate-ui/field-focus";
import { formulateCampaign } from "./actions";
import { FormulationForm } from "./formulation-form";
import { ReviewEditor } from "./review-editor";

type Step = "form" | "review";

/** Where focus should go once the form re-renders with its controls enabled again. */
type FocusTarget = { kind: "field"; key: FormFieldKey } | { kind: "banner" } | { kind: "secret" };

const ADMIN_SECRET_ID = "formulate-admin-secret";

/** Focus `el` and bring it to the middle of the viewport. */
function focusAndReveal(el: HTMLElement | null) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "center" });
}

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

  // A token rather than a direct focus() call: controls are `disabled` while `pending`, and a
  // disabled element cannot take focus. `n` increments so a repeated identical failure still
  // re-runs the effect.
  const [focusRequest, setFocusRequest] = useState<{ target: FocusTarget; n: number } | null>(
    null,
  );
  const handledFocusRef = useRef(0);
  const noticeRef = useRef<HTMLDivElement>(null);
  const formHeadingRef = useRef<HTMLHeadingElement>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const prevStepRef = useRef<Step>(step);

  const edited = isEdited(original, draft);

  function requestFocus(target: FocusTarget) {
    setFocusRequest((current) => ({ target, n: (current?.n ?? 0) + 1 }));
  }

  /** Focus the first invalid field if there is one, else the banner. */
  function requestFocusForErrors(errors: FieldErrors) {
    const first = firstInvalidField(errors);
    requestFocus(first == null ? { kind: "banner" } : { kind: "field", key: first });
  }

  /**
   * Focus after a failed pre-submit check, in DOM order: the first invalid field, else the admin
   * secret input (it sits after every field), else the banner.
   */
  function requestFocusForPreSubmit(errors: FieldErrors, secretError: string) {
    if (firstInvalidField(errors) == null && secretError !== "") {
      requestFocus({ kind: "secret" });
      return;
    }
    requestFocusForErrors(errors);
  }

  useEffect(() => {
    if (!focusRequest || pending || focusRequest.n === handledFocusRef.current) return;
    handledFocusRef.current = focusRequest.n;
    const { target } = focusRequest;
    if (target.kind === "field") {
      focusAndReveal(document.getElementById(fieldDomId(target.key)));
    } else if (target.kind === "secret") {
      focusAndReveal(document.getElementById(ADMIN_SECRET_ID));
    } else {
      focusAndReveal(noticeRef.current);
    }
  }, [focusRequest, pending]);

  // On a step change (never on first mount; comparing against the previous step also keeps this
  // a no-op under StrictMode's double effect run), start the new step at the top and move focus
  // to its heading so keyboard and screen-reader users land on the new content.
  useEffect(() => {
    if (prevStepRef.current === step) return;
    prevStepRef.current = step;
    window.scrollTo(0, 0);
    const heading = step === "review" ? reviewHeadingRef.current : formHeadingRef.current;
    heading?.focus({ preventScroll: true });
  }, [step]);

  const issues = useMemo(() => (draft ? reviewIssues(draft) : []), [draft]);

  const handleChange = useCallback(
    <K extends keyof FormulationFormValues>(key: K, value: FormulationFormValues[K]) => {
      setValues((current) => ({ ...current, [key]: value }));
      // Editing a field clears its error. Computed from the `fieldErrors` in scope (not inside a
      // setState updater) so the form-level `error` can be cleared alongside, but only when this
      // edit removed the last field error; a server error with no field errors stays put.
      if (fieldErrors[key] === undefined) return;
      const next = clearFieldError(fieldErrors, key);
      setFieldErrors(next);
      if (Object.keys(next).length === 0) setError("");
    },
    [fieldErrors],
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
      // Same invalid-submit feedback as server errors: move focus to (and reveal) the first
      // problem, including the admin secret input when it is the only thing wrong.
      requestFocusForPreSubmit(check.fieldErrors, check.adminSecretError);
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
        requestFocus({ kind: "secret" });
      } else {
        const serverErrors = result.fieldErrors ?? {};
        setError(result.error);
        setFieldErrors(serverErrors);
        requestFocusForErrors(serverErrors);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `Drafting failed: ${cause.message}`
          : "Drafting failed for an unknown reason.",
      );
      requestFocus({ kind: "banner" });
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
          <h2 ref={reviewHeadingRef} tabIndex={-1} id="review-step-h" className="step-heading">
            Review draft
          </h2>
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

  const invalidKeys = invalidFieldsInOrder(fieldErrors);

  return (
    <form className="form-step" onSubmit={handleSubmit} noValidate>
      <h2 ref={formHeadingRef} tabIndex={-1} id="form-step-h" className="step-heading">
        Campaign inputs
      </h2>
      {engineAvailable ? null : (
        <div className="notice" role="status">
          {ENGINE_UNAVAILABLE}
        </div>
      )}
      {error ? (
        <div className="notice" role="alert" tabIndex={-1} ref={noticeRef}>
          <strong>Could not draft the campaign.</strong> {error}
          {invalidKeys.length > 0 ? (
            <ul>
              {invalidKeys.map((k) => (
                <li key={k}>
                  <a
                    href={`#${fieldDomId(k)}`}
                    onClick={(event) => {
                      // In-page jump that leaves the URL hash alone.
                      event.preventDefault();
                      focusAndReveal(document.getElementById(fieldDomId(k)));
                    }}
                  >
                    {FIELD_LABELS[k]}: {fieldErrors[k]}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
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
