// The testable core of the formulation server action.
//
// `app/formulate/actions.ts` is a thin "use server" wrapper around this, the same split as
// `lib/kill-switch.ts` behind `app/actions.ts`. Keeping the logic here lets the tests inject
// `env` and `execFile` and assert the ordering that matters for security: the admin secret is
// checked BEFORE any validation and before any process is spawned.

import { isAdminSecretValid } from "@/lib/admin-auth";

import { runFormulateEngine, type EngineDeps } from "./engine";
import type { FormulateResult, FormulationFormValues } from "./types";
import { validateFormValues } from "./validate";

export type FormulateDeps = EngineDeps;

/**
 * Authorize, validate, then generate a draft.
 *
 * The auth check comes first and returns before anything else: generation spawns a Python
 * process and, with `useLlm`, can spend paid Anthropic credit, and the dashboard may be
 * reachable publicly. WAY-112 was the earlier incident of an unauthenticated control on this
 * dashboard, so the guard is deliberately the first statement rather than a later gate.
 */
export async function formulateWithDeps(
  values: FormulationFormValues,
  adminSecret: string,
  deps: FormulateDeps = {},
): Promise<FormulateResult> {
  const env = deps.env ?? process.env;

  if (!isAdminSecretValid(adminSecret, env)) {
    return { ok: false, error: "Not authorized" };
  }

  const validated = validateFormValues(values);
  if (!validated.ok) {
    return { ok: false, error: "Invalid input", fieldErrors: validated.fieldErrors };
  }

  return runFormulateEngine(
    validated.input,
    { useLlm: validated.useLlm, variants: validated.variants },
    deps,
  );
}
