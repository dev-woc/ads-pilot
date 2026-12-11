import { isAdminSecretValid } from "./admin-auth";

export type ToggleResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "invalid" | "not_configured" };

export type SqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<unknown>;

/** Authorizes, validates, then flips the single kill_switch row. No next/* imports. */
export async function toggleKillSwitch(
  input: { engaged: unknown; secret: unknown },
  deps: { sql: SqlTag | null; env?: Record<string, string | undefined> },
): Promise<ToggleResult> {
  if (!isAdminSecretValid(input.secret, deps.env ?? process.env)) {
    return { ok: false, error: "unauthorized" };
  }
  const { engaged } = input;
  if (typeof engaged !== "boolean") return { ok: false, error: "invalid" };
  const { sql } = deps;
  if (!sql) return { ok: false, error: "not_configured" };
  await sql`UPDATE kill_switch SET engaged = ${engaged}, updated_at = now(), updated_by = 'dashboard-admin' WHERE id = 1`;
  return { ok: true };
}
