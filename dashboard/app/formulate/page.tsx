import type { Metadata } from "next";
import Link from "next/link";

import { FormulateWorkspace } from "./formulate-workspace";

export const metadata: Metadata = {
  title: "Campaign formulation · ads-pilot",
  description:
    "Draft a campaign brief and its ad creative. Drafts only — nothing here publishes ads or touches an ad account.",
};

export default function FormulatePage() {
  return (
    <main>
      <p>
        <Link href="/">← Back to dashboard</Link>
      </p>
      <h1>Campaign formulation</h1>
      <p className="muted">
        Drafts only. Nothing here publishes ads or touches an ad account.
      </p>
      <FormulateWorkspace />
    </main>
  );
}
