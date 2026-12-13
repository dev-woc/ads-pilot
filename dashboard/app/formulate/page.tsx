import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { isEngineAvailable } from "@/lib/formulation/engine-availability";

import { FormulateWorkspace } from "./formulate-workspace";

export const metadata: Metadata = {
  title: "Campaign formulation · ads-pilot",
  description:
    "Draft a campaign brief and its ad creative. Drafts only — nothing here publishes ads or touches an ad account.",
};

export default async function FormulatePage() {
  // Per-request, so the engine check reflects the serving runtime, not the `next build` host.
  await connection();
  const engineAvailable = isEngineAvailable();

  return (
    <main>
      <p>
        <Link href="/">← Back to dashboard</Link>
      </p>
      <h1>Campaign formulation</h1>
      <p className="muted">
        Drafts only. Nothing here publishes ads or touches an ad account.
      </p>
      <FormulateWorkspace engineAvailable={engineAvailable} />
    </main>
  );
}
