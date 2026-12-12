/**
 * Client-side shape checks for the /formulate input form.
 *
 * These are for fast feedback only: `formulateCampaign` re-validates every field server-side in
 * `lib/formulation/validate.ts`, and that copy is the authority. This module deliberately mirrors
 * its rules message-for-message, so a value that passes here never comes back as a surprise field
 * error, and a value rejected here is rejected for the same reason the server would give.
 *
 * Rules copied from `lib/formulation/validate.ts`, which in turn mirrors
 * `engine/src/ads_pilot_engine/brief/models.py`:
 *   * money accepts at most 2 decimal places and must be > 0;
 *   * radius is 0.63-50 miles / 1-80 km, from Meta's basic-targeting reference
 *     (https://developers.facebook.com/docs/marketing-api/audiences/reference/basic-targeting);
 *   * lat/lon are both-or-neither, lat in [-90, 90], lon in [-180, 180];
 *   * `minWeeklyLeads` is a whole number >= 1, or blank;
 *   * `variants` is a whole number from 1 to `max_variants_per_field`
 *     (https://lookatyouradcopy.com/meta-ad-character-limits/).
 *
 * Money and the radius are compared as integer hundredths, never as floats: 0.63 is not
 * representable in binary floating point and `0.63 * 100` is 62.99999999999999, which would
 * wrongly reject a radius Meta accepts.
 *
 * Client-safe: imports types only, so it can be pulled into a client component.
 */

import type { FieldErrors, FormulationFormValues } from "@/lib/formulation/types";

/** `max_variants_per_field` in `engine/src/ads_pilot_engine/creative/limits.py`. */
export const VARIANTS_MIN = 1;
export const VARIANTS_MAX = 5;

/** Money exactly as the engine's `_coerce_money` accepts it: at most 2 decimal places. */
const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/** A signed decimal, for lat/lon. */
const COORD_RE = /^-?\d+(\.\d+)?$/;

/**
 * Meta's basic-targeting radius limits, in integer hundredths of a unit. The label is the same
 * wording the server uses, so the two messages cannot drift apart.
 */
const RADIUS_RANGE = {
  mile: { min: 63, max: 5000, label: "0.63 and 50 miles" },
  kilometer: { min: 100, max: 8000, label: "1 and 80 kilometers" },
} as const;

/**
 * Convert a money-shaped string to integer hundredths. `null` when it is not valid money or is
 * not more than zero - the same two rejections the server's `moneyToCents` makes.
 *
 * Integer arithmetic only: splitting on the decimal point means no fractional value is ever
 * multiplied, so no float drift can reach the cents.
 */
function moneyToCents(value: string): number | null {
  if (!MONEY_RE.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return cents > 0 ? cents : null;
}

/**
 * Everything wrong with the form values, keyed by the field the message belongs under.
 *
 * An empty object means the form is ready to submit as far as the client can tell. The keys are
 * exactly the `FormulationFormValues` keys, which is also what the server's `FieldErrors` uses,
 * so a server response can be rendered by the same components without translation.
 */
export function clientFieldErrors(v: FormulationFormValues): FieldErrors {
  const errors: FieldErrors = {};

  if (v.productOffer.trim() === "") errors.productOffer = "Enter the product or offer.";
  if (v.targetCustomer.trim() === "") errors.targetCustomer = "Enter the target customer.";
  if (v.geoCenterLabel.trim() === "") {
    errors.geoCenterLabel = "Enter the centre of the target area.";
  }

  const weeklyBudget = v.weeklyBudget.trim();
  if (!MONEY_RE.test(weeklyBudget)) {
    errors.weeklyBudget = "Enter an amount like 250 or 249.50 (max 2 decimal places).";
  } else if (moneyToCents(weeklyBudget) === null) {
    errors.weeklyBudget = "The weekly budget must be more than $0.";
  }

  const minLeads = v.minWeeklyLeads.trim();
  if (minLeads !== "" && (!/^\d+$/.test(minLeads) || Number(minLeads) < 1)) {
    errors.minWeeklyLeads = "Use a whole number of 1 or more, or leave it blank.";
  }

  const geoRadius = v.geoRadius.trim();
  const radiusCents = moneyToCents(geoRadius);
  if (radiusCents === null) {
    errors.geoRadius = "Enter a radius like 10 or 7.5 (max 2 decimal places).";
  } else {
    // The permitted range depends on the unit the user picked, so both are reported from the one
    // radius field - the unit select itself can only hold "mile" or "kilometer".
    const range = RADIUS_RANGE[v.geoDistanceUnit];
    if (radiusCents < range.min || radiusCents > range.max) {
      errors.geoRadius = `Meta's targeting allows between ${range.label}.`;
    }
  }

  // A lone coordinate cannot be handed to the engine: `GeoInput` takes both or neither. Both
  // fields are flagged, because either one is what the user has to change to fix the pair.
  const geoLat = v.geoLat.trim();
  const geoLon = v.geoLon.trim();
  const hasLat = geoLat !== "";
  const hasLon = geoLon !== "";
  if (hasLat !== hasLon) {
    const message = "Set both latitude and longitude, or leave both blank.";
    errors.geoLat = message;
    errors.geoLon = message;
  } else if (hasLat) {
    let latOk = COORD_RE.test(geoLat);
    let lonOk = COORD_RE.test(geoLon);
    if (latOk && (Number(geoLat) < -90 || Number(geoLat) > 90)) {
      errors.geoLat = "Latitude must be between -90 and 90.";
      latOk = false;
    }
    if (lonOk && (Number(geoLon) < -180 || Number(geoLon) > 180)) {
      errors.geoLon = "Longitude must be between -180 and 180.";
      lonOk = false;
    }
    if (!latOk && !errors.geoLat) errors.geoLat = "Enter a decimal latitude like 39.7817.";
    if (!lonOk && !errors.geoLon) errors.geoLon = "Enter a decimal longitude like -89.6501.";
  }

  const variants = v.variants.trim();
  if (
    !/^\d+$/.test(variants) ||
    Number(variants) < VARIANTS_MIN ||
    Number(variants) > VARIANTS_MAX
  ) {
    errors.variants = `Use a whole number from ${VARIANTS_MIN} to ${VARIANTS_MAX}.`;
  }

  if (v.goal !== "minimize_cpa_leads") {
    errors.goal = "The engine only supports minimizing CPA on leads.";
  }

  return errors;
}

/** Shown under the admin-secret input when it is blank on submit. */
export const ADMIN_SECRET_REQUIRED = "Enter the admin secret.";

/** Form-level banner when field checks fail on the client. */
export const FIELDS_NEED_ATTENTION = "Some fields need attention before drafting.";

/** Form-level banner when submit is attempted on a deployment without the Python engine. */
export const ENGINE_UNAVAILABLE =
  "Drafting runs only where the Python engine is installed, e.g. a local checkout. See the dashboard README.";

/**
 * The admin-secret error to show before any network call, or `""` when the secret is non-blank.
 *
 * Only blankness is checked here: whether the secret is *right* is the server's call, and its
 * "Not authorized" reply is handled separately.
 */
export function adminSecretClientError(secret: string): string {
  return secret.trim() === "" ? ADMIN_SECRET_REQUIRED : "";
}

export type PreSubmitResult =
  | { ok: true }
  | { ok: false; fieldErrors: FieldErrors; adminSecretError: string; error: string };

/**
 * Everything the workspace checks before calling `formulateCampaign`. Pure, so the "no network
 * call unless this passes" gate is unit-testable without rendering React.
 *
 * Field and secret checks both run, so every problem is shown at once. `error` is the form-level
 * banner text, or `""` when only the secret is at fault (its message sits under its own input).
 */
export function preSubmitCheck(
  values: FormulationFormValues,
  adminSecret: string,
  engineAvailable: boolean,
): PreSubmitResult {
  if (!engineAvailable) {
    return { ok: false, fieldErrors: {}, adminSecretError: "", error: ENGINE_UNAVAILABLE };
  }
  const fieldErrors = clientFieldErrors(values);
  const adminSecretError = adminSecretClientError(adminSecret);
  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  if (!hasFieldErrors && adminSecretError === "") return { ok: true };
  return {
    ok: false,
    fieldErrors,
    adminSecretError,
    error: hasFieldErrors ? FIELDS_NEED_ATTENTION : "",
  };
}
