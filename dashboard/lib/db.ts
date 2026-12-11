import { neon } from "@neondatabase/serverless";
import { connection } from "next/server";

/** Returns a Neon tagged-template client, or null when DATABASE_URL is unset. Read at call time. */
export function getSql() {
  const url = process.env.DATABASE_URL;
  return url ? neon(url) : null;
}

export type Campaign = {
  id: string;
  name: string;
  status: string;
  objective: string;
  currency: string;
  dailyBudgetCents: number;
  spend: number;
  roas: number | null;
  cpa: number | null;
  syncedAt: string | null;
};

export type AuditResult = "PASS" | "FAIL" | "BLOCKED_KILL_SWITCH";

export type AuditEntry = {
  id: string;
  ts: string | null;
  accountId: string | null;
  campaignId: string | null;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  rule: string | null;
  result: AuditResult | string;
  reason: string | null;
  changeId: string | null;
};

export type KillSwitch = {
  engaged: boolean;
  /** ISO timestamp of the last toggle, or null if never toggled. */
  changedAt: string | null;
  /** Who last toggled it, or null. */
  changedBy: string | null;
};

type Row = Record<string, unknown>;

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Finds the value of the first column whose name ends with the given suffix. */
function bySuffix(row: Row, suffix: string): unknown {
  const key = Object.keys(row).find((k) => k.endsWith(suffix));
  return key === undefined ? null : row[key];
}

/** All campaigns, or null when the database is not configured. */
export async function getCampaigns(): Promise<Campaign[] | null> {
  await connection();
  const sql = getSql();
  if (!sql) return null;
  const rows = (await sql`SELECT * FROM campaigns ORDER BY name ASC, id ASC`) as Row[];
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    status: String(r.status),
    objective: String(r.objective ?? ""),
    currency: String(r.currency ?? "USD"),
    dailyBudgetCents: num(r.daily_budget_cents) ?? 0,
    spend: num(r.spend) ?? 0,
    roas: num(r.roas),
    cpa: num(r.cpa),
    syncedAt: str(r.synced_at),
  }));
}

/** Most recent audit entries, or null when the database is not configured. */
export async function getAuditLog(limit = 200): Promise<AuditEntry[] | null> {
  await connection();
  const sql = getSql();
  if (!sql) return null;
  const n = Math.max(1, Math.floor(limit));
  const rows = (await sql`SELECT * FROM audit_log ORDER BY ts DESC, id DESC LIMIT ${n}`) as Row[];
  return rows.map((r) => ({
    id: String(r.id),
    ts: str(r.ts),
    accountId: str(r.account_id),
    campaignId: str(r.campaign_id),
    field: str(r.field),
    oldValue: str(r.old_value),
    newValue: str(r.new_value),
    rule: str(r.rule),
    result: String(r.result),
    reason: str(r.reason),
    changeId: str(r.change_id),
  }));
}

/**
 * Kill switch state. Returns null when the database is not configured, and
 * { engaged: false, ... } with null metadata when the row is missing.
 * Metadata columns are located by their `_at` / `_by` suffixes.
 */
export async function getKillSwitch(): Promise<KillSwitch | null> {
  await connection();
  const sql = getSql();
  if (!sql) return null;
  const rows = (await sql`SELECT * FROM kill_switch WHERE id = 1`) as Row[];
  const row = rows[0];
  if (!row) return { engaged: false, changedAt: null, changedBy: null };
  return {
    engaged: row.engaged === true,
    changedAt: str(bySuffix(row, "_at")),
    changedBy: str(bySuffix(row, "_by")),
  };
}
