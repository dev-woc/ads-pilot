"use server";

import { revalidatePath } from "next/cache";
import { getSql } from "@/lib/db";

export async function setKillSwitch(engaged: boolean): Promise<void> {
  if (typeof engaged !== "boolean") {
    throw new Error("setKillSwitch: engaged must be a boolean");
  }
  const sql = getSql();
  if (!sql) {
    throw new Error("DATABASE_URL is not set; cannot change the kill switch");
  }
  await sql`UPDATE kill_switch SET engaged = ${engaged}, updated_at = now(), updated_by = 'dashboard' WHERE id = 1`;
  revalidatePath("/");
}
