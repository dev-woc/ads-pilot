import Link from "next/link";

import { getAuditLog, getCampaigns, getKillSwitch } from "@/lib/db";
import type { AuditEntry, Campaign } from "@/lib/db";
import { KillSwitchToggle } from "./kill-switch-toggle";

function formatMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function formatUtc(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

function resultLabel(result: string): { label: string; cls: string } {
  if (result === "PASS") return { label: "PASS", cls: "badge badge-pass" };
  if (result === "FAIL") return { label: "FAIL", cls: "badge badge-fail" };
  if (result === "BLOCKED_KILL_SWITCH") return { label: "BLOCKED", cls: "badge badge-blocked" };
  return { label: result, cls: "badge" };
}

function CampaignsTable({ rows }: { rows: Campaign[] }) {
  if (rows.length === 0) return <p className="muted">No campaigns yet.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>ID</th>
            <th>Status</th>
            <th className="num">Daily budget</th>
            <th className="num">Spend</th>
            <th className="num">ROAS</th>
            <th className="num">CPA</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td>
              <td className="mono">{c.id}</td>
              <td>{c.status}</td>
              <td className="num">{formatMoney(c.dailyBudgetCents / 100, c.currency)}</td>
              <td className="num">{formatMoney(c.spend, c.currency)}</td>
              <td className="num">{c.roas === null ? "—" : c.roas.toFixed(2)}</td>
              <td className="num">{c.cpa === null ? "—" : formatMoney(c.cpa, c.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuditTable({ rows }: { rows: AuditEntry[] }) {
  if (rows.length === 0) return <p className="muted">No audit entries yet.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Campaign</th>
            <th>Field</th>
            <th>Change</th>
            <th>Rule</th>
            <th>Result</th>
            <th>Reason</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const r = resultLabel(e.result);
            return (
              <tr key={e.id}>
                <td className="mono nowrap">{formatUtc(e.ts)}</td>
                <td className="mono">{e.campaignId ?? "—"}</td>
                <td>{e.field ?? "—"}</td>
                <td className="mono">
                  {e.oldValue ?? "—"} → {e.newValue ?? "—"}
                </td>
                <td>{e.rule ?? "—"}</td>
                <td>
                  <span className={r.cls}>{r.label}</span>
                </td>
                <td>{e.reason ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default async function Home() {
  const [killSwitch, campaigns, audit] = await Promise.all([
    getKillSwitch(),
    getCampaigns(),
    getAuditLog(),
  ]);

  const configured = killSwitch !== null && campaigns !== null && audit !== null;

  return (
    <main>
      <h1>ads-pilot dashboard</h1>
      <p>
        <Link href="/formulate">Campaign formulation</Link>
      </p>

      {!configured ? (
        <div className="notice" role="alert">
          <p><strong>No data source connected.</strong></p>
          <p className="muted">Set the DATABASE_URL environment variable to connect a Neon database.</p>
        </div>
      ) : (
        <>
          <section aria-labelledby="ks-h">
            <h2 id="ks-h">Kill switch</h2>
            <div className="panel">
              <p>
                Status:{" "}
                <span className={killSwitch.engaged ? "badge badge-fail" : "badge badge-pass"}>
                  {killSwitch.engaged ? "ENGAGED" : "OFF"}
                </span>
              </p>
              <p className="muted">
                Last changed: {formatUtc(killSwitch.changedAt)}
                {killSwitch.changedBy ? ` by ${killSwitch.changedBy}` : ""}
              </p>
              <KillSwitchToggle engaged={killSwitch.engaged} />
            </div>
          </section>

          <section aria-labelledby="camp-h">
            <h2 id="camp-h">Campaigns</h2>
            <CampaignsTable rows={campaigns} />
          </section>

          <section aria-labelledby="audit-h">
            <h2 id="audit-h">Audit log</h2>
            <AuditTable rows={audit} />
          </section>
        </>
      )}
    </main>
  );
}
