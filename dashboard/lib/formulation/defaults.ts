// Default form values for the /formulate page: daycare-hub's confirmed campaign inputs.
//
// These come from `engine/tests/brief/fixtures/daycare_hub.json`. The $250/week figure and the
// "minimize CPA on qualified leads" goal (never ROAS - a daycare has no per-click revenue to
// optimize against) are confirmed in `docs/PRD.md` section 2.
//
// Client-safe: no runtime imports beyond the types.

import type { FormulationFormValues } from "./types";

export const DAYCARE_HUB_DEFAULTS: FormulationFormValues = {
  productOffer: "Daycare enrollment for infants and preschoolers (ages 0-5)",
  targetCustomer: "Parents of children aged 0-5 living or working near the daycare",
  weeklyBudget: "250",
  goal: "minimize_cpa_leads",
  minWeeklyLeads: "5",
  geoCenterLabel: "Daycare Hub, Springfield",
  geoLat: "39.7817",
  geoLon: "-89.6501",
  geoRadius: "10",
  geoDistanceUnit: "mile",
  variants: "3",
  // Opt-in: an LLM run may spend paid Anthropic credit, so the user has to tick it themselves.
  useLlm: false,
};

// The engine only supports this one goal (`CampaignBriefInput.goal` is
// Literal["minimize_cpa_leads"] in `engine/src/ads_pilot_engine/brief/models.py`), so the select
// has a single option rather than offering choices the engine would reject.
export const GOAL_OPTIONS = [
  { value: "minimize_cpa_leads", label: "Minimize CPA on leads" },
] as const;
