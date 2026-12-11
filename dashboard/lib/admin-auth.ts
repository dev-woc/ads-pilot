import { timingSafeEqual } from "node:crypto";

/**
 * True only when DASHBOARD_ADMIN_SECRET is set (non-empty) and `given` is a
 * string equal to it. Fails closed: an unset/empty secret rejects everything.
 */
export function isAdminSecretValid(
  given: unknown,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const expected = env.DASHBOARD_ADMIN_SECRET;
  if (!expected) return false;
  if (typeof given !== "string" || given.length === 0) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
