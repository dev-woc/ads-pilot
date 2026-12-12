import type { FieldErrors, FormulationFormValues } from "@/lib/formulation/types";

/** A key of the formulation form; each one is also the DOM id of its control. */
export type FormFieldKey = keyof FormulationFormValues;

/**
 * Every form field in the order it appears in the DOM of `app/formulate/formulation-form.tsx`.
 * Note `variants` precedes the "Local targeting" fieldset, and `useLlm` comes last.
 */
export const FORM_FIELD_ORDER: readonly FormFieldKey[] = [
  "productOffer",
  "targetCustomer",
  "weeklyBudget",
  "goal",
  "minWeeklyLeads",
  "variants",
  "geoCenterLabel",
  "geoLat",
  "geoLon",
  "geoRadius",
  "geoDistanceUnit",
  "useLlm",
] as const;

/** Human-readable label per field, used for the error-summary banner links. */
export const FIELD_LABELS: Readonly<Record<FormFieldKey, string>> = {
  productOffer: "Product / offer",
  targetCustomer: "Target customer",
  weeklyBudget: "Weekly budget",
  goal: "Goal",
  minWeeklyLeads: "Minimum leads per week",
  variants: "Variants per field",
  geoCenterLabel: "Center",
  geoLat: "Latitude",
  geoLon: "Longitude",
  geoRadius: "Radius",
  geoDistanceUnit: "Distance unit",
  useLlm: "Use LLM if configured",
};

/** The DOM id of a field's control (the key itself), e.g. for `href="#weeklyBudget"` or focus. */
export function fieldDomId(key: FormFieldKey): string {
  return key;
}

/**
 * Keys with a non-blank error message, in DOM (`FORM_FIELD_ORDER`) order. Undefined, empty or
 * whitespace-only messages and keys not in `FORM_FIELD_ORDER` are skipped.
 */
export function invalidFieldsInOrder(errors: FieldErrors): FormFieldKey[] {
  return FORM_FIELD_ORDER.filter((key) => {
    const message: unknown = errors[key];
    return typeof message === "string" && message.trim() !== "";
  });
}

/** The first field (in DOM order) with a non-blank error message, or null if there is none. */
export function firstInvalidField(errors: FieldErrors): FormFieldKey | null {
  return invalidFieldsInOrder(errors)[0] ?? null;
}

/**
 * Errors without `key`. Returns the same reference when `key` is absent; otherwise a shallow
 * copy with the key deleted. Never mutates the input.
 */
export function clearFieldError(errors: FieldErrors, key: FormFieldKey): FieldErrors {
  if (!(key in errors)) return errors;
  const next: FieldErrors = { ...errors };
  delete next[key];
  return next;
}
