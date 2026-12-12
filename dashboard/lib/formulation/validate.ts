// Server-side validation of the /formulate form, mirroring the engine's own pydantic rules so a
// bad value fails here with a useful field error instead of coming back as an exit-2 stderr line.
//
// Money/geo-string rules are copied from `engine/src/ads_pilot_engine/brief/models.py`:
//   * `_coerce_money` accepts at most 2 decimal places and rejects <= 0.
//   * `GeoInput._check_radius_range` enforces 0.63-50 miles / 1-80 km, citing Meta's
//     basic-targeting reference:
//     https://developers.facebook.com/docs/marketing-api/audiences/reference/basic-targeting
//   * `min_weekly_leads` is `int | None` with `ge=1`.
//   * `goal` is `Literal["minimize_cpa_leads"]` and `platform` is `Literal["meta"]`.
// The 1..5 variant cap is `max_variants_per_field` from `creative/limits.py`, sourced from
// https://lookatyouradcopy.com/meta-ad-character-limits/.
//
// Money, lat and lon are emitted as trimmed STRINGS (never floats) so no binary-float drift is
// introduced on the way into the engine; `min_weekly_leads` is the one numeric field.

import type { CampaignBriefInput, FieldErrors, FormulationFormValues } from "./types";

/** Money exactly as the engine's `_coerce_money` accepts it: at most 2 decimal places. */
const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/** A signed decimal, for lat/lon. The engine stores these as `Decimal | None`. */
const COORD_RE = /^-?\d+(\.\d+)?$/;

/** `max_variants_per_field` in `engine/src/ads_pilot_engine/creative/limits.py`. */
const MAX_VARIANTS = 5;

/**
 * Meta's basic-targeting radius limits, in integer hundredths of a unit.
 *
 * Kept as integers so the comparison is exact: `0.63` is not representable in binary floating
 * point, and `0.63 * 100` is `62.99999999999999`, which would wrongly fail a valid 0.63 radius.
 */
const RADIUS_RANGE = {
  mile: { min: 63, max: 5000, label: "0.63 and 50 miles" },
  kilometer: { min: 100, max: 8000, label: "1 and 80 kilometers" },
} as const;

export type ValidateOk = {
  ok: true;
  input: CampaignBriefInput;
  variants: number;
  useLlm: boolean;
};
export type ValidateFail = { ok: false; fieldErrors: FieldErrors };
export type ValidateResult = ValidateOk | ValidateFail;

/**
 * Convert a validated money string to integer hundredths. `null` when it is not valid money.
 *
 * Integer arithmetic only: `Number("250.00") * 100` is exact, and splitting on the decimal point
 * avoids ever multiplying a fractional value, so no float drift can creep into the cents.
 */
function moneyToCents(value: string): number | null {
  if (!MONEY_RE.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return cents > 0 ? cents : null;
}

/**
 * Validate the form values and build the engine's `CampaignBriefInput`.
 *
 * Returns either the input payload plus the two non-model options (`variants`, `useLlm`), or a
 * map of field name -> message for the form to render inline.
 */
export function validateFormValues(v: FormulationFormValues): ValidateResult {
  const fieldErrors: FieldErrors = {};

  const productOffer = v.productOffer.trim();
  if (!productOffer) fieldErrors.productOffer = "Enter the product or offer.";

  const targetCustomer = v.targetCustomer.trim();
  if (!targetCustomer) fieldErrors.targetCustomer = "Enter the target customer.";

  const geoCenterLabel = v.geoCenterLabel.trim();
  if (!geoCenterLabel) fieldErrors.geoCenterLabel = "Enter the centre of the target area.";

  const weeklyBudget = v.weeklyBudget.trim();
  if (!MONEY_RE.test(weeklyBudget)) {
    fieldErrors.weeklyBudget = "Enter an amount like 250 or 249.50 (max 2 decimal places).";
  } else if (moneyToCents(weeklyBudget) === null) {
    fieldErrors.weeklyBudget = "The weekly budget must be more than $0.";
  }

  let minWeeklyLeads: number | null = null;
  const minLeads = v.minWeeklyLeads.trim();
  if (minLeads !== "") {
    if (!/^\d+$/.test(minLeads) || Number(minLeads) < 1) {
      fieldErrors.minWeeklyLeads = "Use a whole number of 1 or more, or leave it blank.";
    } else {
      minWeeklyLeads = Number(minLeads);
    }
  }

  const geoRadius = v.geoRadius.trim();
  const radiusCents = moneyToCents(geoRadius);
  if (radiusCents === null) {
    fieldErrors.geoRadius = "Enter a radius like 10 or 7.5 (max 2 decimal places).";
  } else {
    // The range depends on the unit the user picked, so both are reported from one field.
    const range = RADIUS_RANGE[v.geoDistanceUnit];
    if (radiusCents < range.min || radiusCents > range.max) {
      fieldErrors.geoRadius = `Meta's targeting allows between ${range.label}.`;
    }
  }

  const geoLat = v.geoLat.trim();
  const geoLon = v.geoLon.trim();
  const hasLat = geoLat !== "";
  const hasLon = geoLon !== "";
  let lat: string | null = null;
  let lon: string | null = null;
  if (hasLat !== hasLon) {
    // A lone coordinate cannot be handed to the engine: `GeoInput` takes both or neither. Both
    // fields are flagged, because either one is what the user has to change to fix the pair.
    const message = "Set both latitude and longitude, or leave both blank.";
    fieldErrors.geoLat = message;
    fieldErrors.geoLon = message;
  } else if (hasLat) {
    let latOk = COORD_RE.test(geoLat);
    let lonOk = COORD_RE.test(geoLon);
    if (latOk && (Number(geoLat) < -90 || Number(geoLat) > 90)) {
      fieldErrors.geoLat = "Latitude must be between -90 and 90.";
      latOk = false;
    }
    if (lonOk && (Number(geoLon) < -180 || Number(geoLon) > 180)) {
      fieldErrors.geoLon = "Longitude must be between -180 and 180.";
      lonOk = false;
    }
    if (!latOk && !fieldErrors.geoLat) {
      fieldErrors.geoLat = "Enter a decimal latitude like 39.7817.";
    }
    if (!lonOk && !fieldErrors.geoLon) {
      fieldErrors.geoLon = "Enter a decimal longitude like -89.6501.";
    }
    if (latOk && lonOk) {
      lat = geoLat;
      lon = geoLon;
    }
  }

  const variantsText = v.variants.trim();
  let variants = 0;
  if (!/^\d+$/.test(variantsText) || Number(variantsText) < 1 || Number(variantsText) > MAX_VARIANTS) {
    fieldErrors.variants = `Use a whole number from 1 to ${MAX_VARIANTS}.`;
  } else {
    variants = Number(variantsText);
  }

  if (v.goal !== "minimize_cpa_leads") {
    fieldErrors.goal = "The engine only supports minimizing CPA on leads.";
  }

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  return {
    ok: true,
    variants,
    useLlm: v.useLlm,
    input: {
      product_offer: productOffer,
      target_customer: targetCustomer,
      weekly_budget: weeklyBudget,
      goal: "minimize_cpa_leads",
      min_weekly_leads: minWeeklyLeads,
      geo: {
        center_label: geoCenterLabel,
        lat,
        lon,
        radius: geoRadius,
        distance_unit: v.geoDistanceUnit,
      },
      platform: "meta",
    },
  };
}
