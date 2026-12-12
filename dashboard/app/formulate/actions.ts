"use server";

// Server action for the /formulate page: authorize, validate, then run the Python formulation
// engine locally.
//
// This action writes nothing to the database, calls no ads API and publishes nothing. It only
// spawns the engine process and returns a draft for a human to review, edit and export by hand.
// The admin secret is required because generation can spend paid LLM credit, and the dashboard
// may be reachable publicly (the WAY-112 precedent for the kill switch).

import { formulateWithDeps } from "@/lib/formulation/formulate";
import type { FormulateResult, FormulationFormValues } from "@/lib/formulation/types";

/**
 * Generate a campaign draft from the form values.
 *
 * Called directly from the client component (not bound as a `<form action>`), so the arguments
 * are a plain object and a string rather than FormData. `adminSecret` is checked first inside
 * `formulateWithDeps`; it is never echoed back in the result.
 */
export async function formulateCampaign(
  values: FormulationFormValues,
  adminSecret: string,
): Promise<FormulateResult> {
  return formulateWithDeps(values, adminSecret, { env: process.env });
}
