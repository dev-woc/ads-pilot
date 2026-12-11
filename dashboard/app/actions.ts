"use server";

import { revalidatePath } from "next/cache";
import { getSql } from "@/lib/db";
import { toggleKillSwitch } from "@/lib/kill-switch";

export type KillSwitchState = { error?: string };

const MESSAGES = {
  unauthorized: "Not authorized",
  invalid: "Invalid request",
  not_configured: "Database not configured",
} as const;

export async function setKillSwitch(
  engaged: boolean,
  _prev: unknown,
  formData: FormData,
): Promise<KillSwitchState> {
  const result = await toggleKillSwitch(
    { engaged, secret: formData.get("adminSecret") },
    { sql: getSql(), env: process.env },
  );
  if (!result.ok) return { error: MESSAGES[result.error] };
  revalidatePath("/");
  return {};
}
